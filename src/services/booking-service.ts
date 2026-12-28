/**
 * BookingService — the DB-backed application path for bookings.
 *
 * The proven domain (src/domain/booking.ts) operates on an in-memory Booking
 * + Ledger. This service:
 *   1. loads a booking's state from SQLite into the domain shape,
 *   2. runs the domain op (which posts to the durable ledger via postSink),
 *   3. writes the booking state (status / function.done / audit) back to SQLite
 *      in one transaction.
 *
 * Money is already journaled durably during step 2, so a crash can't lose it.
 * This is the single authoritative money path the UI calls — one
 * implementation, shared by every screen.
 */

import { db } from "@/db";
import { getFinanceStore } from "@/services/finance-store";
import {
  Booking,
  BookingFunction,
  BookingOps,
  CostItem,
  PaymentAllocation,
  bookingOps,
  bookingView,
  agreedTotal,
} from "@/domain/booking";
import { pkr, toPkr } from "@/domain/money";
import { randomUUID } from "node:crypto";

type AnyRow = Record<string, unknown>;

/* ---------------- load state into domain shape ---------------- */

function loadBooking(bookingId: string): { booking: Booking; ops: BookingOps } {
  const store = getFinanceStore();
  const d = db();
  const row = d.prepare("SELECT * FROM bookings WHERE id = ?").get(bookingId) as AnyRow | undefined;
  if (!row) throw new Error(`booking not found: ${bookingId}`);
  const fns = (d.prepare("SELECT * FROM booking_functions WHERE booking_id = ?").all(bookingId) as AnyRow[]).map(
    (f) => ({
      id: f.id as string,
      name: f.name as string,
      agreedPaise: Number(f.agreed_paise),
      date: (f.scheduled_date as string) ?? undefined,
      done: Boolean(f.done),
      fulfilledOn: (f.fulfilled_on as string) ?? undefined,
    }),
  );
  const audit = (d.prepare("SELECT at, who, change, reason FROM booking_audit WHERE booking_id = ?").all(bookingId) as AnyRow[]).map(
    (a) => ({ at: a.at as string, who: a.who as string, change: a.change as string, reason: a.reason as string }),
  );
  const booking: Booking = {
    id: row.id as string,
    studioId: row.studio_id as string,
    // The bookings table stores no client_name; the client's name is the
    // linked contact's name (a contract fact kept on the relationship, so
    // it survives and stays consistent across a client's bookings).
    clientName: row.contact_id ? contactName(row.contact_id as string) : "Client",
    payerName: (row.payer_name as string) ?? undefined,
    status: row.status as Booking["status"],
    functions: fns,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
    notes: (row.notes as string) ?? undefined,
    audit,
  };
  const ops: BookingOps = { ledger: store.ledgerView, booking };
  return { booking, ops };
}

function contactName(contactId: string): string {
  const row = db().prepare("SELECT name FROM contacts WHERE id = ?").get(contactId) as { name: string } | undefined;
  return row?.name ?? "Client";
}

/* ---------------- persist state back ---------------- */

function saveBookingState(booking: Booking, who: string, change: string, reason: string, at?: string): void {
  const d = db();
  const now = at ?? new Date().toISOString();
  booking.updatedAt = now;
  d.exec("BEGIN");
  try {
    d.prepare("UPDATE bookings SET status = ?, updated_at = ? WHERE id = ?").run(booking.status, now, booking.id);
    // upsert functions
    const upFn = d.prepare(
      `INSERT INTO booking_functions (id, booking_id, name, agreed_paise, scheduled_date, done, fulfilled_on)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET scheduled_date = excluded.scheduled_date, done = excluded.done, fulfilled_on = excluded.fulfilled_on`,
    );
    for (const f of booking.functions) {
      upFn.run(f.id, booking.id, f.name, f.agreedPaise, f.date ?? null, f.done ? 1 : 0, f.fulfilledOn ?? null);
    }
    d.prepare("INSERT INTO booking_audit (booking_id, at, who, change, reason) VALUES (?, ?, ?, ?, ?)")
      .run(booking.id, now, who, change, reason);
    d.exec("COMMIT");
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
}

function pushAudit(booking: Booking, who: string, change: string, reason: string, at?: string): void {
  const now = at ?? new Date().toISOString();
  booking.audit.push({ at: now, who, change, reason });
}

/* ---------------- public API ---------------- */

export const bookingService = {
  /** Create a booking + its functions, book the contract, persist state. */
  create(input: {
    studioId: string;
    clientName: string;
    payerName?: string;
    functions: Array<{ name: string; agreed: string; date?: string }>;
    notes?: string;
  }, who = "owner"): {
    bookingId: string;
    functionIds: string[];
    agreed: number;
  } {
    const d = db();
    const now = new Date().toISOString();
    const bookingId = `bk-${randomUUID().slice(0, 8)}`;
    const fns: BookingFunction[] = input.functions.map((f) => ({
      id: `fn-${randomUUID().slice(0, 8)}`,
      name: f.name,
      agreedPaise: pkr(f.agreed),
      date: f.date,
      done: false,
    }));
    d.exec("BEGIN");
    try {
      d.prepare(
        "INSERT INTO bookings (id, studio_id, payer_name, status, notes, created_at, updated_at) VALUES (?, ?, ?, 'draft', ?, ?, ?)",
      ).run(bookingId, input.studioId, input.payerName ?? null, input.notes ?? null, now, now);
      // Ensure the client contact exists (shared across studios).
      let contact = d.prepare("SELECT id FROM contacts WHERE name = ?").get(input.clientName) as { id: string } | undefined;
      if (!contact) {
        const cid = `ct-${randomUUID().slice(0, 8)}`;
        d.prepare("INSERT INTO contacts (id, studio_id, name, phones, emails, created_at) VALUES (?, ?, ?, '[]', '[]', ?)")
          .run(cid, null, input.clientName, now);
        d.prepare("UPDATE bookings SET contact_id = ? WHERE id = ?").run(cid, bookingId);
      } else {
        d.prepare("UPDATE bookings SET contact_id = ? WHERE id = ?").run(contact.id, bookingId);
      }
      // Persist the functions FIRST so a subsequent load sees them — money
      // confirmation must book every function, not a zero-function booking.
      for (const f of fns) {
        d.prepare(
          "INSERT INTO booking_functions (id, booking_id, name, agreed_paise, scheduled_date, done, fulfilled_on) VALUES (?, ?, ?, ?, ?, 0, NULL)",
        ).run(f.id, bookingId, f.name, f.agreedPaise, f.date ?? null);
      }
      d.exec("COMMIT");
    } catch (e) {
      d.exec("ROLLBACK");
      throw e;
    }

    const { ops } = loadBooking(bookingId);
    bookingOps.confirm(ops, now); // books receivable + unearned (journaled)
    saveBookingState(ops.booking, who, "booking created and confirmed", "initial", now);
    return {
      bookingId,
      functionIds: fns.map((f) => f.id),
      agreed: agreedTotal(ops.booking),
    };
  },

  /** Record a payment (optionally split across functions). Journaled + state saved. */
  pay(bookingId: string, amount: string, opts?: { allocation?: PaymentAllocation[]; source?: string; method?: string; at?: string; who?: string }): number {
    const { ops } = loadBooking(bookingId);
    bookingOps.applyPayment(ops, pkr(amount), {
      allocation: opts?.allocation,
      source: opts?.source ?? "direct",
      at: opts?.at,
    });
    pushAudit(ops.booking, opts?.who ?? "owner", `recorded payment of ${toPkr(pkr(amount))}`, opts?.method ?? "cash");
    saveBookingState(ops.booking, opts?.who ?? "owner", `payment ${toPkr(pkr(amount))}`, opts?.method ?? "cash");
    return pkr(amount);
  },

  /** Record direct event costs. */
  recordCosts(bookingId: string, items: CostItem[], reason = "event costs", who = "owner", at?: string): void {
    const { ops } = loadBooking(bookingId);
    bookingOps.recordCosts(ops, items, reason, at);
    saveBookingState(ops.booking, who, `recorded ${items.length} cost item(s)`, reason, at);
  },

  /** Settle a crew/supplier payable. */
  settle(bookingId: string, amount: string, payableTo: "operator" | "supplier", reason: string, who = "owner"): void {
    const { ops } = loadBooking(bookingId);
    bookingOps.settlePayable(ops, pkr(amount), payableTo, reason);
    saveBookingState(ops.booking, who, `settled ${payableTo} payable ${toPkr(pkr(amount))}`, reason);
  },

  /** Fulfil a function (recognise its revenue). */
  fulfil(bookingId: string, functionId: string, onDate: string, who = "owner"): void {
    const { ops } = loadBooking(bookingId);
    bookingOps.fulfilFunction(ops, functionId, onDate);
    saveBookingState(ops.booking, who, `fulfilled ${functionId} on ${onDate}`, "service delivered");
  },

  /** Cancel with refund/retain/forfeit effects. */
  cancel(bookingId: string, opts: {
    refund?: string;
    retain?: string;
    forfeitDeposit?: string;
    unrecoverableCost?: string;
    reason: string;
    who?: string;
    at?: string;
  }): void {
    const { ops } = loadBooking(bookingId);
    bookingOps.cancel(ops, {
      refundClientPaise: opts.refund ? pkr(opts.refund) : undefined,
      retainClientPaise: opts.retain ? pkr(opts.retain) : undefined,
      forfeitDepositPaise: opts.forfeitDeposit ? pkr(opts.forfeitDeposit) : undefined,
      unrecoverableCostPaise: opts.unrecoverableCost ? pkr(opts.unrecoverableCost) : undefined,
      reason: opts.reason,
      at: opts.at,
    });
    saveBookingState(ops.booking, opts.who ?? "owner", "booking cancelled", opts.reason, opts.at);
  },

  /** Operator collected cash (in transit). */
  operatorCollected(bookingId: string, amount: string, functionId: string, who = "owner"): void {
    const { ops } = loadBooking(bookingId);
    bookingOps.operatorCollected(ops, pkr(amount), functionId, { at: new Date().toISOString() });
    saveBookingState(ops.booking, who, `operator collected ${toPkr(pkr(amount))}`, "cash in transit");
  },

  /** Operator handed cash over to the studio. */
  operatorHandover(bookingId: string, amount: string, who = "owner"): void {
    const { ops } = loadBooking(bookingId);
    bookingOps.operatorHandover(ops, pkr(amount));
    saveBookingState(ops.booking, who, `operator handed over ${toPkr(pkr(amount))}`, "funds in till");
  },

  /** Reschedule a function (preserves its advance). */
  reschedule(bookingId: string, functionId: string, newDate: string, reason: string, who = "owner"): void {
    const { ops } = loadBooking(bookingId);
    bookingOps.reschedule(ops, functionId, newDate, reason);
    saveBookingState(ops.booking, who, `rescheduled ${functionId} → ${newDate}`, reason);
  },
};

/* ---------------- read-side views ---------------- */

export function getBooking(bookingId: string): { booking: Booking; ops: BookingOps } {
  return loadBooking(bookingId);
}

export function listBookings(studioId?: string): Array<{
  id: string;
  studioId: string;
  clientName: string;
  status: string;
  agreed: number;
  remaining: number;
  functions: number;
}> {
  const d = db();
  const rows = (studioId
    ? d.prepare("SELECT * FROM bookings WHERE studio_id = ?").all(studioId)
    : d.prepare("SELECT * FROM bookings").all()
  ) as AnyRow[];
  return rows.map((r) => {
    const { ops } = loadBooking(r.id as string);
    const booking = ops.booking;
    return {
      id: booking.id,
      studioId: booking.studioId,
      clientName: booking.clientName,
      status: booking.status,
      agreed: agreedTotal(booking),
      remaining: bookingView.remaining(ops),
      functions: booking.functions.length,
    };
  });
}
