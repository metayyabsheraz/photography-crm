/**
 * Booking domain — the single authoritative implementation of booking money.
 *
 * Money lives ONLY in the Ledger (ledger.ts). This module stores contract
 * facts and emits balanced postings; it never holds an independently
 * editable total, so two figures cannot drift apart (brief: "Avoid storing
 * independently editable totals that can drift apart").
 *
 * Sub-accounts are PER FUNCTION so one booking can carry several sessions,
 * each with its own charge, receivable and unearned position (brief:
 * "one booking with multiple functions … each with its own venue, date,
 * service, charges …", and spec scenario 4's per-function allocation):
 *   `${bookingId}:${functionId}:receivable`  asset
 *   `${bookingId}:${functionId}:unearned`    liability
 *
 * Sign convention (money.ts / ledger.ts): a posting's `paise` is positive
 * for a debit, negative for a credit.
 *
 * Reporting note: the ledger books the FULL contracted amount as unearned at
 * confirmation. The dashboard surfaces "advances received" as
 * `agreed - remainingReceivable`, which is the cash-received-against-
 * unfulfilled-work figure the spec's scenario 1 checks (10,000, not the full
 * 19,000 liability).
 */

import { Ledger, LedgerError } from "./ledger";
import { pkr, addPkr, subPkr, toPkr, apportion } from "./money";

/* ------------------------------------------------------------------ */
/* Contract model — no money fields, by design                          */
/* ------------------------------------------------------------------ */

export type BookingStatus =
  | "draft"
  | "confirmed"
  | "fulfilled"
  | "cancelled";

export interface BookingFunction {
  id: string;
  name: string;
  /** Contracted charge. Immutable once the booking is confirmed. */
  agreedPaise: number;
  /** Scheduled local day ("YYYY-MM-DD"). */
  date?: string;
  done: boolean;
  fulfilledOn?: string;
}

export interface BookingAudit {
  at: string;
  who: string;
  change: string;
  reason: string;
}

export interface Booking {
  id: string;
  studioId: string;
  clientName: string;
  payerName?: string;
  status: BookingStatus;
  functions: BookingFunction[];
  createdAt: string;
  updatedAt: string;
  audit: BookingAudit[];
  notes?: string;
}

export interface BookingOps {
  ledger: Ledger;
  booking: Booking;
}

export type PayableTo = "operator" | "supplier";

export interface CostItem {
  category:
    | "operator" | "transport" | "tolls" | "prints" | "envelopes"
    | "design" | "rental" | "commission" | "other";
  totalPaise: number;
  /** Cash leaving the till right now (0 if on account / payable). */
  paidNowPaise: number;
  /** Portion settled from a pre-paid vendor advance (clears advances_paid). */
  advanceAppliedPaise?: number;
  payableTo?: PayableTo;
}

export interface PaymentAllocation {
  functionId: string;
  paise: number;
}

/* ------------------------------------------------------------------ */
/* Per-function sub-accounts                                            */
/* ------------------------------------------------------------------ */

export function funcAccounts(bookingId: string, studioId: string, functionId: string) {
  return {
    receivable: `${bookingId}:${functionId}:receivable`,
    unearned: `${bookingId}:${functionId}:unearned`,
  };
}

function ensureFunctionAccounts(o: BookingOps): void {
  const { booking } = o;
  for (const fn of booking.functions) {
    const a = funcAccounts(booking.id, booking.studioId, fn.id);
    o.ledger.addAccount({
      id: a.receivable,
      scope: booking.studioId,
      name: `Receivable — ${fn.name} (${booking.id})`,
      nature: "asset",
    });
    o.ledger.addAccount({
      id: a.unearned,
      scope: booking.studioId,
      name: `Unearned — ${fn.name} (${booking.id})`,
      nature: "liability",
    });
  }
}

export function agreedTotal(b: Booking): number {
  return b.functions.reduce((sum, f) => addPkr(sum, f.agreedPaise), 0);
}

export function agreedByFunction(b: Booking, functionId: string): number {
  return b.functions.find((f) => f.id === functionId)?.agreedPaise ?? 0;
}

/* ------------------------------------------------------------------ */
/* Money operations                                                   */
/* ------------------------------------------------------------------ */

export const bookingOps = {
  /**
   * Book the contract: each function's agreed amount becomes a receivable
   * (client owes us) offset by an equal unearned position (we owe the work).
   * No cash has moved yet.
   */
  confirm(o: BookingOps, at?: string): void {
    const { ledger, booking } = o;
    ensureFunctionAccounts(o);
    booking.status = "confirmed";
    booking.updatedAt = at ?? booking.updatedAt;
    for (const fn of booking.functions) {
      const a = funcAccounts(booking.id, booking.studioId, fn.id);
      if (fn.agreedPaise <= 0) continue;
      ledger.post(
        booking.studioId,
        `Confirmed ${booking.id}/${fn.name} — ${toPkr(fn.agreedPaise)} contracted`,
        [
          { account: a.receivable, paise: fn.agreedPaise },
          { account: a.unearned, paise: -fn.agreedPaise },
        ],
        { key: `confirm:${booking.id}:${fn.id}`, postedAt: at },
      );
    }
  },

  /**
   * Record a client payment, optionally split across functions (brief:
   * "one payment across functions", scenario 4). The cash enters the till
   * once; the credit side clears each function's receivable up to its
   * contracted amount, and any excess is held as a client credit — it never
   * touches revenue.
   *
   * Idempotent: the key encodes booking + total + allocation, so a network
   * retry re-posting the same request returns the original entry, not a
   * second receipt (brief scenario 7).
   */
  applyPayment(o: BookingOps, totalPaise: number, opts?: {
    allocation?: PaymentAllocation[];
    source?: string;
    at?: string;
  }): void {
    const { ledger, booking } = o;
    if (totalPaise <= 0) throw new LedgerError("payment must be positive");
    ensureFunctionAccounts(o);
    const studio = booking.studioId;

    // Resolve the allocation. Explicit wins; otherwise flow the total
    // across functions' remaining receivables in order.
    let allocation = opts?.allocation;
    if (!allocation) {
      allocation = [];
      let remaining = totalPaise;
      for (const fn of booking.functions) {
        if (remaining <= 0) break;
        const a = funcAccounts(booking.id, studio, fn.id);
        const space = Math.max(0, ledger.balanceOf(a.receivable));
        const alloc = Math.min(space, remaining);
        if (alloc > 0) allocation.push({ functionId: fn.id, paise: alloc });
        remaining -= alloc;
      }
    }

    const postings: { account: string; paise: number }[] = [
      { account: `${studio}:cash`, paise: totalPaise },
    ];
    let allocated = 0;
    let excess = 0;
    for (const { functionId, paise: allocPaise } of allocation) {
      const a = funcAccounts(booking.id, studio, functionId);
      const space = Math.max(0, ledger.balanceOf(a.receivable));
      const clear = Math.min(allocPaise, space);
      const over = subPkr(allocPaise, clear);
      if (clear > 0) postings.push({ account: a.receivable, paise: -clear });
      if (over > 0) {
        excess += over;
        allocated += clear;
      } else {
        allocated += allocPaise;
      }
    }
    // Any amount not absorbed by a function's receivable is client credit.
    const unallocated = subPkr(totalPaise, allocated);
    if (unallocated > 0) excess += unallocated;
    if (excess > 0) postings.push({ account: `${studio}:client_credit`, paise: -excess });

    const allocStr = allocation
      .map((x) => `${x.functionId}:${toPkr(x.paise)}`)
      .join(",");
    ledger.post(
      studio,
      `Payment ${booking.id}: ${toPkr(totalPaise)} [${allocStr}]${excess > 0 ? ` (${toPkr(excess)} → credit)` : ""}`,
      postings,
      {
        key: `pay:${booking.id}:${totalPaise}:${allocStr}:${opts?.source ?? "direct"}`,
        sourceRef: opts?.source,
        postedAt: opts?.at,
      },
    );
  },

  /**
   * Refund a client over-payment: the credit clears, cash leaves, revenue is
   * untouched (brief: "A client pays 21,000 against 19,000. Return the
   * excess." → "A 2,000 client credit clears on repayment. Earned revenue
   * stays 19,000 after fulfilment.").
   */
  refundExcess(o: BookingOps, amountPaise: number, opts?: { at?: string; reason?: string }): void {
    const { ledger, booking } = o;
    const studio = booking.studioId;
    const creditOnHand = -ledger.balanceOf(`${studio}:client_credit`);
    if (creditOnHand < amountPaise) {
      throw new LedgerError(
        `refund of ${toPkr(amountPaise)} exceeds client credit on hand ${toPkr(creditOnHand)}`,
      );
    }
    ledger.post(
      studio,
      `Refund ${booking.id}: ${toPkr(amountPaise)} (client credit cleared)${opts?.reason ? ` — ${opts.reason}` : ""}`,
      [
        { account: `${studio}:client_credit`, paise: amountPaise },
        { account: `${studio}:cash`, paise: -amountPaise },
      ],
      { key: `refund:${booking.id}:${amountPaise}`, postedAt: opts?.at },
    );
  },

  /**
   * Fulfil a function: extinguish that function's unearned liability and
   * recognise its full agreed amount as earned revenue. Cash is untouched —
   * a booking can be fully fulfilled with money still outstanding, and paid
   * in full with work still outstanding (brief: "A paid booking can still
   * require work. A delivered booking can still owe money.").
   */
  fulfilFunction(o: BookingOps, functionId: string, onDate: string): void {
    const { ledger, booking } = o;
    ensureFunctionAccounts(o);
    const fn = booking.functions.find((f) => f.id === functionId);
    if (!fn) throw new LedgerError(`unknown function ${functionId}`);
    if (fn.done) return; // idempotent
    fn.done = true;
    fn.fulfilledOn = onDate;
    booking.updatedAt = onDate;
    if (fn.agreedPaise > 0) {
      const a = funcAccounts(booking.id, booking.studioId, functionId);
      ledger.post(
        booking.studioId,
        `Fulfilled ${booking.id}/${fn.name} on ${onDate} — ${toPkr(fn.agreedPaise)} earned`,
        [
          { account: a.unearned, paise: fn.agreedPaise },
          { account: `${booking.studioId}:earned_revenue`, paise: -fn.agreedPaise },
        ],
        { key: `fulfil:${booking.id}:${functionId}`, postedAt: onDate ? `${onDate}T00:00:00Z` : undefined },
      );
    }
    if (booking.functions.every((f) => f.done)) booking.status = "fulfilled";
  },

  /**
   * Record direct event costs. Each item recognises the FULL cost now
   * (expense up), funded by whatever of {cash, vendor advance, payable}
   * applies. Settling the payable later moves only cash — it never reduces
   * profit a second time (brief scenario 2).
   */
  recordCosts(o: BookingOps, items: CostItem[], reason?: string, at?: string): void {
    const { ledger, booking } = o;
    const studio = booking.studioId;
    if (items.length === 0) return;
    const postings: { account: string; paise: number }[] = [];
    for (const it of items) {
      if (it.totalPaise <= 0) continue;
      postings.push({ account: `${studio}:expense_event`, paise: it.totalPaise });
      if (it.paidNowPaise > 0) postings.push({ account: `${studio}:cash`, paise: -it.paidNowPaise });
      const advance = it.advanceAppliedPaise ?? 0;
      if (advance > 0) postings.push({ account: `${studio}:advances_paid`, paise: -advance });
      const payable = subPkr(subPkr(it.totalPaise, it.paidNowPaise), advance);
      if (payable > 0) {
        const acct = it.payableTo === "supplier"
          ? `${studio}:supplier_payable`
          : `${studio}:operator_payable`;
        postings.push({ account: acct, paise: -payable });
      }
    }
    ledger.post(
      studio,
      `Costs ${booking.id} (${items.length} item${items.length === 1 ? "" : "s"})${reason ? ` — ${reason}` : ""}`,
      postings,
      { key: `cost:${booking.id}:${items.map((i) => i.totalPaise).join(",")}`, postedAt: at },
    );
  },

  /**
   * Settle a crew/supplier payable: cash out, liability down, profit
   * untouched (the cost was already recognised in recordCosts).
   */
  settlePayable(o: BookingOps, amountPaise: number, payableTo: PayableTo, reason: string, at?: string): void {
    const { ledger, booking } = o;
    const studio = booking.studioId;
    const acct = payableTo === "supplier" ? `${studio}:supplier_payable` : `${studio}:operator_payable`;
    ledger.post(
      studio,
      `Settled ${payableTo} payable ${booking.id}: ${toPkr(amountPaise)} — ${reason}`,
      [
        { account: acct, paise: amountPaise },
        { account: `${studio}:cash`, paise: -amountPaise },
      ],
      { key: `settle:${booking.id}:${payableTo}:${amountPaise}`, postedAt: at },
    );
  },

  /**
   * An operator collects cash on our behalf at the venue. It is OUR money,
   * held in transit. Idempotent so a retry can't create a second receipt.
   */
  operatorCollected(o: BookingOps, amountPaise: number, functionId: string, opts?: { source?: string; at?: string }): void {
    const { ledger, booking } = o;
    ensureFunctionAccounts(o);
    const studio = booking.studioId;
    const a = funcAccounts(booking.id, studio, functionId);
    const remaining = Math.max(0, ledger.balanceOf(a.receivable));
    const clearReceivable = Math.min(amountPaise, remaining);
    const excess = subPkr(amountPaise, clearReceivable);
    const postings: { account: string; paise: number }[] = [
      { account: `${studio}:cash_in_transit`, paise: amountPaise },
      { account: a.receivable, paise: -clearReceivable },
    ];
    if (excess > 0) postings.push({ account: `${studio}:client_credit`, paise: -excess });
    ledger.post(
      studio,
      `Operator collected ${toPkr(amountPaise)} for ${booking.id}/${functionId}`,
      postings,
      {
        key: `op-collect:${booking.id}:${functionId}:${amountPaise}:${opts?.source ?? "op"}`,
        sourceRef: opts?.source,
        postedAt: opts?.at,
      },
    );
  },

  /**
   * The operator hands the collected cash over to the studio. In-transit
   * clears, the till goes up. Net: total studio funds up by exactly the
   * amount once — not again; zero left with the operator after handover
   * (brief scenario 7).
   */
  operatorHandover(o: BookingOps, amountPaise: number, at?: string): void {
    const { ledger, booking } = o;
    const studio = booking.studioId;
    ledger.post(
      studio,
      `Operator handed over ${toPkr(amountPaise)} for ${booking.id}`,
      [
        { account: `${studio}:cash`, paise: amountPaise },
        { account: `${studio}:cash_in_transit`, paise: -amountPaise },
      ],
      { key: `op-handover:${booking.id}:${amountPaise}`, postedAt: at },
    );
  },

  /**
   * Cancel a booked job. Each effect is its own balanced entry, read
   * against live ledger balances so the call works from any point in the
   * lifecycle without double-counting (brief scenario 5).
   *
   *   refundClient        cash out; extinguishes the matching owed work
   *   retainClient        keep part of the client's money → converts the
   *                       unearned obligation into a small earned fee
   *   forfeitDeposit      an advance paid to the crew is NOT recoverable →
   *                       write off the asset (advances_paid) into a P&L loss
   *   unrecoverableCost   other sunk cost we absorb
   *
   * Scenario 5 check (advance 10,000 refunded, 3,000 crew deposit forfeit):
   *   net client cash = +10,000 (advance) − 10,000 (refund) = 0
   *   earned revenue  = 0 (nothing was fulfilled)
   *   job loss        = 3,000 (the forfeited deposit) ✓
   */
  cancel(o: BookingOps, opts: {
    refundClientPaise?: number;
    retainClientPaise?: number;
    forfeitDepositPaise?: number;
    unrecoverableCostPaise?: number;
    reason: string;
    at?: string;
  }): void {
    const { ledger, booking } = o;
    ensureFunctionAccounts(o);
    const studio = booking.studioId;
    const at = opts.at;

    // Per-function live positions. At confirm, each function's receivable and
    // unearned were both = agreed. After payments, unearned stays full until
    // fulfilment while receivable falls, so `held = unearned - receivable` is
    // exactly the cash we held for that function.
    const refundPool = opts.refundClientPaise ?? 0;
    const retainPool = opts.retainClientPaise ?? 0;
    let refundLeft = refundPool;
    let retainLeft = retainPool;

    for (const fn of booking.functions) {
      const a = funcAccounts(booking.id, studio, fn.id);
      const r = Math.max(0, ledger.balanceOf(a.receivable));
      const u = Math.max(0, -ledger.balanceOf(a.unearned));
      if (r === 0 && u === 0) continue;

      const held = subPkr(u, r); // cash held for this function (>= 0)

      // 1) Clean offset: the portion we no longer collect and no longer do.
      if (r > 0) {
        ledger.post(
          studio, `Cancel ${booking.id}/${fn.name}: offset ${toPkr(r)} (no more work, nothing due)`,
          [
            { account: a.receivable, paise: -r },
            { account: a.unearned, paise: r },
          ],
          { key: `cancel:offset:${booking.id}:${fn.id}:${r}`, postedAt: at },
        );
      }

      // 2) The held cash: refund it, retain it as a fee, or let it lapse to
      //    equity (we escaped the obligation without paying it out).
      let ref = 0;
      let ret = 0;
      let lapse = 0;
      if (held > 0) {
        ref = Math.min(refundLeft, held);
        refundLeft -= ref;
        const afterRefund = subPkr(held, ref);
        ret = Math.min(retainLeft, afterRefund);
        retainLeft -= ret;
        lapse = subPkr(afterRefund, ret);
      }
      if (ref > 0) {
        ledger.post(
          studio, `Cancel ${booking.id}/${fn.name}: refund ${toPkr(ref)} to client`,
          [
            { account: a.unearned, paise: ref },
            { account: `${studio}:cash`, paise: -ref },
          ],
          { key: `cancel:refund:${booking.id}:${fn.id}:${ref}`, postedAt: at },
        );
      }
      if (ret > 0) {
        ledger.post(
          studio, `Cancel ${booking.id}/${fn.name}: retain ${toPkr(ret)} cancellation fee`,
          [
            { account: a.unearned, paise: ret },
            { account: `${studio}:earned_revenue`, paise: -ret },
          ],
          { key: `cancel:retain:${booking.id}:${fn.id}:${ret}`, postedAt: at },
        );
      }
      if (lapse > 0) {
        ledger.post(
          studio, `Cancel ${booking.id}/${fn.name}: release ${toPkr(lapse)} unfulfilled balance to equity`,
          [
            { account: a.unearned, paise: lapse },
            { account: `${studio}:retained_earnings`, paise: -lapse },
          ],
          { key: `cancel:lapse:${booking.id}:${fn.id}:${lapse}`, postedAt: at },
        );
      }
    }

    // 3) Forfeit the non-recoverable crew deposit: the advance we paid is gone.
    const forfeit = opts.forfeitDepositPaise ?? 0;
    if (forfeit > 0) {
      ledger.post(
        studio, `Cancel ${booking.id}: forfeit ${toPkr(forfeit)} crew deposit`,
        [
          { account: `${studio}:cost_forfeited`, paise: forfeit },
          { account: `${studio}:advances_paid`, paise: -forfeit },
        ],
        { key: `cancel:forfeit:${booking.id}:${forfeit}`, postedAt: at },
      );
    }
    // 4) Absorb any other unrecoverable cost (sunk design spend, etc.).
    const sunk = opts.unrecoverableCostPaise ?? 0;
    if (sunk > 0) {
      ledger.post(
        studio, `Cancel ${booking.id}: write off ${toPkr(sunk)} sunk cost`,
        [
          { account: `${studio}:cost_forfeited`, paise: sunk },
          { account: `${studio}:advances_paid`, paise: -sunk },
        ],
        { key: `cancel:sunk:${booking.id}:${sunk}`, postedAt: at },
      );
    }

    booking.status = "cancelled";
    booking.audit.push({
      at: at ?? new Date().toISOString(),
      who: "system",
      change: `cancelled — ${opts.reason}`,
      reason: opts.reason,
    });
  },

  /**
   * Reschedule: a pure contract change. The receivable/unearned positions
   * are untouched, so "moving the date preserves its advance" (brief
   * scenario 4). Only the function's date and the audit log change.
   */
  reschedule(o: BookingOps, functionId: string, newDate: string, reason: string, at?: string): void {
    const { booking } = o;
    const fn = booking.functions.find((f) => f.id === functionId);
    if (!fn) throw new LedgerError(`unknown function ${functionId}`);
    if (fn.done) throw new LedgerError("cannot reschedule an already-fulfilled function");
    const oldDate = fn.date;
    fn.date = newDate;
    booking.updatedAt = at ?? new Date().toISOString();
    booking.audit.push({
      at: at ?? new Date().toISOString(),
      who: "system",
      change: `rescheduled ${fn.name}: ${oldDate ?? "unscheduled"} → ${newDate}`,
      reason,
    });
    if (booking.status === "fulfilled") booking.status = "confirmed";
  },
};

/* ------------------------------------------------------------------ */
/* Read-side helpers — derive money from the ledger, never from state   */
/* ------------------------------------------------------------------ */

function sumFunctionReceivable(o: BookingOps, asOf?: string): number {
  return o.booking.functions.reduce((sum, fn) => {
    const a = funcAccounts(o.booking.id, o.booking.studioId, fn.id);
    return addPkr(sum, Math.max(0, o.ledger.balanceOf(a.receivable, asOf)));
  }, 0);
}

function sumFunctionUnearned(o: BookingOps, asOf?: string): number {
  return o.booking.functions.reduce((sum, fn) => {
    const a = funcAccounts(o.booking.id, o.booking.studioId, fn.id);
    return addPkr(sum, Math.max(0, -o.ledger.balanceOf(a.unearned, asOf)));
  }, 0);
}

export const bookingView = {
  /** What this client still owes us, across all its functions. */
  remaining(o: BookingOps, asOf?: string): number {
    return sumFunctionReceivable(o, asOf);
  },

  /**
   * Advances received = agreed − remaining. Point-in-time when given `asOf`,
   * i.e. the cash held against work still owed as of that date (the brief's
   * "November had 10,000" is such a figure).
   */
  advancesReceived(o: BookingOps, asOf?: string): number {
    return subPkr(agreedTotal(o.booking), sumFunctionReceivable(o, asOf));
  },

  /** Work we still owe this client (unearned liability on hand). */
  unearnedOnHand(o: BookingOps, asOf?: string): number {
    return sumFunctionUnearned(o, asOf);
  },

  remainingByFunction(o: BookingOps): Record<string, number> {
    const out: Record<string, number> = {};
    for (const fn of o.booking.functions) {
      const a = funcAccounts(o.booking.id, o.booking.studioId, fn.id);
      out[fn.id] = Math.max(0, o.ledger.balanceOf(a.receivable));
    }
    return out;
  },

  /** Studio-wide aggregates across every booking's per-function accounts. */
  studioReceivable(ledger: Ledger, studioId: string): number {
    let total = 0;
    for (const [accId, bal] of Object.entries(ledger.trialBalance(studioId))) {
      if (accId.endsWith(":receivable")) total += bal;
    }
    return total;
  },

  studioUnearned(ledger: Ledger, studioId: string): number {
    let total = 0;
    for (const [accId, bal] of Object.entries(ledger.trialBalance(studioId))) {
      if (accId.endsWith(":unearned")) total += -bal; // liability: credit is negative
    }
    return total;
  },
};

export { pkr, apportion, toPkr };
