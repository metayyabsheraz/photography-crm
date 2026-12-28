/**
 * The brief's "Prove the difficult cases" table, turned into executable
 * invariants. PKR throughout; no taxes or other transactions unless a
 * scenario says otherwise. Each test asserts the exact expected outcome.
 */

import { describe, it, expect } from "vitest";
import { Ledger } from "@/domain/ledger";
import {
  Booking,
  BookingOps,
  bookingOps,
  bookingView,
  agreedTotal,
} from "@/domain/booking";
import { studioContribution, studioNetAfterOverhead, recordAndAllocateOverhead } from "@/domain/overhead";
import { createSubcontractedBooking, fulfilSubcontracted, settleSubcontracted } from "@/domain/partner";
import { pkr, toPkr } from "@/domain/money";

function studio(scope: string, name: string): Ledger {
  const l = new Ledger();
  l.addStandardChart(scope, name);
  return l;
}

function mkBooking(scope: string, client: string, functions: Array<{ id: string; name: string; agreed: string }>): {
  ops: BookingOps;
  ledger: Ledger;
  booking: Booking;
} {
  const ledger = studio(scope, "Studio");
  const booking: Booking = {
    id: `bk-${scope}-1`,
    studioId: scope,
    clientName: client,
    status: "draft",
    functions: functions.map((f) => ({
      id: f.id,
      name: f.name,
      agreedPaise: pkr(f.agreed),
      done: false,
    })),
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    audit: [],
  };
  const ops: BookingOps = { ledger, booking };
  bookingOps.confirm(ops, "2026-01-01T00:00:00Z");
  return { ops, ledger, booking };
}

function pl(ledger: Ledger, scope: string) {
  return ledger.profitAndLoss(scope, null);
}

describe("financial scenarios (PKR)", () => {
  it("Scenario 1 — November advance, December completion", () => {
    const { ops, ledger } = mkBooking("aleyab", "Ayesha", [
      { id: "mehndi", name: "Mehndi", agreed: "19,000" },
    ]);
    // November: collect 10,000 advance.
    bookingOps.applyPayment(ops, pkr("10,000"), { source: "advance", at: "2026-11-15T10:00:00Z" });
    // December: fulfil the session and collect the remaining 9,000.
    bookingOps.fulfilFunction(ops, "mehndi", "2026-12-10");
    bookingOps.applyPayment(ops, pkr("9,000"), { source: "on-site", at: "2026-12-10T18:00:00Z" });

    // November (by transaction month / as-of): 10,000 cash in, and 10,000
    // unearned-on-hand as a view as of end-November.
    expect(ledger.cashInflow("aleyab", "2026-11")).toBe(pkr("10,000"));
    expect(bookingView.advancesReceived(ops, "2026-11-30T23:59:59Z")).toBe(pkr("10,000"));
    // Today (after everything): the full 19,000 was collected.
    expect(bookingView.advancesReceived(ops)).toBe(pkr("19,000"));
    expect(pl(ledger, "aleyab").revenue).toBe(pkr("19,000")); // earned in Dec
    expect(pl(ledger, "aleyab").byAccount["aleyab:earned_revenue"]).toBe(-pkr("19,000"));

    // December (by transaction month): 9,000 cash in; running cash 19,000.
    expect(ledger.cashInflow("aleyab", "2026-12")).toBe(pkr("9,000"));
    expect(ledger.balanceOf("aleyab:cash")).toBe(pkr("19,000"));
    // By *earning* month: nothing earned in November; 19,000 earned in December.
    expect(ledger.profitAndLoss("aleyab", "2026-11").revenue).toBe(0);
    expect(ledger.profitAndLoss("aleyab", "2026-12").revenue).toBe(pkr("19,000"));
    expect(bookingView.remaining(ops)).toBe(0);
    expect(ledger.reconcile()).toEqual([]);
  });

  it("Scenario 2 — direct costs, contribution, partial operator payment", () => {
    const { ops, ledger } = mkBooking("aleyab", "Bilal", [
      { id: "walima", name: "Walima", agreed: "19,000" },
    ]);
    bookingOps.applyPayment(ops, pkr("10,000"), { at: "2026-12-01" });
    bookingOps.fulfilFunction(ops, "walima", "2026-12-15");
    bookingOps.applyPayment(ops, pkr("9,000"), { at: "2026-12-15" });

    // Costs: 4,000 operator (only 1,000 paid), 1,500 travel, 1,000 consumables.
    bookingOps.recordCosts(
      ops,
      [
        { category: "operator", totalPaise: pkr("4,000"), paidNowPaise: pkr("1,000"), payableTo: "operator" },
        { category: "transport", totalPaise: pkr("1,500"), paidNowPaise: pkr("1,500") },
        { category: "prints", totalPaise: pkr("1,000"), paidNowPaise: pkr("1,000") },
      ],
      "event costs",
      "2026-12-15",
    );

    // Direct costs = 6,500. Contribution = 19,000 − 6,500 = 12,500.
    expect(pl(ledger, "aleyab").byAccount["aleyab:expense_event"]).toBe(pkr("6,500"));
    expect(studioContribution(ledger, "aleyab")).toBe(pkr("12,500"));
    // Operator payable still owes 3,000.
    expect(ledger.balanceOf("aleyab:operator_payable")).toBe(-pkr("3,000"));

    // Settle the 3,000: cash down, payable cleared, profit unchanged.
    const profitBefore = pl(ledger, "aleyab").net;
    bookingOps.settlePayable(ops, pkr("3,000"), "operator", "balance", "2026-12-20");
    expect(pl(ledger, "aleyab").net).toBe(profitBefore); // settling a payable is not a cost
    expect(ledger.balanceOf("aleyab:operator_payable")).toBe(0);
  });

  it("Scenario 3 — shared overhead 60/40, two reconcilable views", () => {
    const ledger = studio("aleyab", "Aleyab");
    ledger.addStandardChart("mhshoots", "MH Shoots");

    // A contributes 12,500; B contributes 8,000.
    const a = { studioId: "aleyab" } as const;
    const b = { studioId: "mhshoots" } as const;
    // A: earn 12,500 (revenue only, no direct cost) → contribution 12,500.
    bookingOpsFulfillOnly(ledger, "aleyab", pkr("12,500"));
    bookingOpsFulfillOnly(ledger, "mhshoots", pkr("8,000"));
    expect(studioContribution(ledger, "aleyab")).toBe(pkr("12,500"));
    expect(studioContribution(ledger, "mhshoots")).toBe(pkr("8,000"));

    // 5,000 overhead split 60/40.
    recordAndAllocateOverhead(
      ledger,
      pkr("5,000"),
      [
        { studioId: "aleyab", bps: 6000 },
        { studioId: "mhshoots", bps: 4000 },
      ],
      { at: "2026-12-31" },
    );

    // A retains 12,500 − 3,000 = 9,500; B retains 8,000 − 2,000 = 6,000.
    expect(studioNetAfterOverhead(ledger, "aleyab")).toBe(pkr("9,500"));
    expect(studioNetAfterOverhead(ledger, "mhshoots")).toBe(pkr("6,000"));
    // Combined = 15,500 (the unallocated view: 20,500 contribution − 5,000 pool).
    const combined = studioNetAfterOverhead(ledger, "aleyab") + studioNetAfterOverhead(ledger, "mhshoots");
    expect(combined).toBe(pkr("15,500"));
    expect(ledger.reconcile()).toEqual([]);
  });

  it("Scenario 4 — one payment split across two functions; reschedule preserves advance", () => {
    const { ops, ledger } = mkBooking("aleyab", "Sameera", [
      { id: "f1", name: "Mehndi", agreed: "18,000" },
      { id: "f2", name: "Walima", agreed: "12,000" },
    ]);
    // 15,000 allocated 9,000 → f1 and 6,000 → f2.
    bookingOps.applyPayment(ops, pkr("15,000"), {
      allocation: [
        { functionId: "f1", paise: pkr("9,000") },
        { functionId: "f2", paise: pkr("6,000") },
      ],
      at: "2026-11-20",
    });
    // Remaining: 9,000 (f1) and 6,000 (f2).
    const rem = bookingView.remainingByFunction(ops);
    expect(rem.f1).toBe(pkr("9,000"));
    expect(rem.f2).toBe(pkr("6,000"));

    // Completing the first earns only 18,000 (its own agreed price).
    bookingOps.fulfilFunction(ops, "f1", "2026-12-05");
    expect(pl(ledger, "aleyab").revenue).toBe(pkr("18,000"));

    // Moving the second date preserves its advance — no money moves.
    const cashBefore = ledger.balanceOf("aleyab:cash");
    bookingOps.reschedule(ops, "f2", "2026-12-20", "venue unavailable");
    expect(ledger.balanceOf("aleyab:cash")).toBe(cashBefore);
    expect(bookingView.advancesReceived(ops)).toBe(pkr("15,000")); // still held
    expect(ledger.reconcile()).toEqual([]);
  });

  it("Scenario 5 — full refund + forfeited deposit; job loses 3,000, no phantom collection", () => {
    const { ops, ledger } = mkBooking("aleyab", "Hassan", [
      { id: "x", name: "Reception", agreed: "10,000" },
    ]);
    // 10,000 advance paid, then the crew deposit (3,000) was paid up-front.
    bookingOps.applyPayment(ops, pkr("10,000"), { at: "2026-11-01" });
    // Simulate the 3,000 advance paid to the crew as an asset (advances_paid).
    ledger.post("aleyab", "Paid 3,000 crew deposit (advance)", [
      { account: "aleyab:advances_paid", paise: pkr("3,000") },
      { account: "aleyab:cash", paise: -pkr("3,000") },
    ]);

    // Cancel: full refund of 10,000 + forfeit the 3,000 deposit.
    bookingOps.cancel(ops, {
      refundClientPaise: pkr("10,000"),
      forfeitDepositPaise: pkr("3,000"),
      reason: "client cancelled",
      at: "2026-11-20",
    });

    // Net client cash in = 10,000 − 10,000 = 0. Earned revenue = 0.
    expect(pl(ledger, "aleyab").byAccount["aleyab:earned_revenue"] ?? 0).toBe(0);
    expect(bookingView.remaining(ops)).toBe(0); // no phantom collection left
    // The job lost exactly the 3,000 forfeited deposit.
    expect(ledger.balanceOf("aleyab:cost_forfeited")).toBe(pkr("3,000"));
    expect(ledger.reconcile()).toEqual([]);
  });

  it("Scenario 6 — operator collects once; retry is idempotent; handover moves funds once", () => {
    const { ops, ledger } = mkBooking("mhshoots", "Zara", [
      { id: "r", name: "Reception", agreed: "9,000" },
    ]);
    // Operator collects 9,000.
    bookingOps.operatorCollected(ops, pkr("9,000"), "r", { at: "2026-12-01" });
    // Network retry repeats the identical request — must NOT double up.
    bookingOps.operatorCollected(ops, pkr("9,000"), "r", { at: "2026-12-01" });
    expect(ledger.balanceOf("mhshoots:cash_in_transit")).toBe(pkr("9,000")); // one receipt
    // Hand over: in-transit → till. Net total funds up by exactly 9,000 once.
    bookingOps.operatorHandover(ops, pkr("9,000"), "2026-12-02");
    expect(ledger.balanceOf("mhshoots:cash_in_transit")).toBe(0);
    expect(ledger.balanceOf("mhshoots:cash")).toBe(pkr("9,000"));
    expect(bookingView.remaining(ops)).toBe(0);
    expect(ledger.reconcile()).toEqual([]);
  });

  it("Scenario 7 — overpayment returns the excess; earned revenue unchanged", () => {
    const { ops, ledger } = mkBooking("aleyab", "Fatima", [
      { id: "p", name: "Portrait", agreed: "19,000" },
    ]);
    // Client pays 21,000 against 19,000 → 2,000 held as credit.
    bookingOps.applyPayment(ops, pkr("21,000"), { at: "2026-12-01" });
    expect(ledger.balanceOf("aleyab:client_credit")).toBe(-pkr("2,000"));
    expect(bookingView.remaining(ops)).toBe(0);

    // Return the 2,000 excess.
    bookingOps.refundExcess(ops, pkr("2,000"), { at: "2026-12-02" });
    expect(ledger.balanceOf("aleyab:client_credit")).toBe(0);

    // Fulfil: earned revenue is exactly 19,000, not 21,000.
    bookingOps.fulfilFunction(ops, "p", "2026-12-10");
    expect(pl(ledger, "aleyab").revenue).toBe(pkr("19,000"));
  });

  it("Scenario 8 — partner retail is reference only; my fee is the booked amount", () => {
    const ledger = studio("aleyab", "Aleyab");
    const job = createSubcontractedBooking(
      ledger,
      { studioId: "aleyab", partnerName: "MH Shoots", retailPaise: pkr("30,000"), feePaise: pkr("16,000") },
      "2026-12-01",
    );
    const ops: BookingOps = { ledger, booking: job };
    // Settle my fee.
    settleSubcontracted(ops, pkr("16,000"), "2026-12-01");
    // Complete → earn exactly my 16,000, not the partner's 30,000 retail.
    fulfilSubcontracted(ops, "2026-12-15");
    expect(pl(ledger, "aleyab").revenue).toBe(pkr("16,000"));
    // No 30,000 anywhere in the ledger.
    expect(toPkr(pl(ledger, "aleyab").revenue)).not.toContain("30");
    expect(ledger.reconcile()).toEqual([]);
  });
});

/** Helper for scenario 3: a studio that only earns revenue (no direct cost). */
function bookingOpsFulfillOnly(ledger: Ledger, scope: string, amount: number): void {
  const booking: Booking = {
    id: `only-${scope}`,
    studioId: scope,
    clientName: "Client",
    status: "draft",
    functions: [{ id: "f", name: "Job", agreedPaise: amount, done: false }],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    audit: [],
  };
  const ops: BookingOps = { ledger, booking };
  bookingOps.confirm(ops, "2026-01-01");
  bookingOps.applyPayment(ops, amount, { at: "2026-01-02" });
  bookingOps.fulfilFunction(ops, "f", "2026-01-03");
}
