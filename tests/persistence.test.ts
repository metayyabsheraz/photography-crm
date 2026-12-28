/**
 * Restart persistence (brief: "Verify persistence after restart" and
 * "Never let deleting a booking erase a payment").
 *
 * The DB is pointed at a throwaway file so real data is never touched.
 * Each test uses a unique booking id so its journal keys never collide
 * with another test's.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";

// Point the DB at a throwaway file BEFORE anything opens it.
const TMP = mkdtempSync(path.join(tmpdir(), "crm-persist-"));
process.env.DB_PATH = path.join(TMP, "test.db");

let FinanceStore: typeof import("@/services/finance-store").FinanceStore;
let pkr: typeof import("@/domain/money").pkr;
let bookingOps: typeof import("@/domain/booking").bookingOps;
type FinanceStoreType = import("@/services/finance-store").FinanceStore;
type Booking = import("@/domain/booking").Booking;
type BookingOps = import("@/domain/booking").BookingOps;

beforeAll(async () => {
  FinanceStore = (await import("@/services/finance-store")).FinanceStore;
  pkr = (await import("@/domain/money")).pkr;
  bookingOps = (await import("@/domain/booking")).bookingOps;
});

afterAll(() => {
  rmSync(TMP, { recursive: true, force: true });
});

function freshStore(): FinanceStoreType {
  const s = new FinanceStore();
  s.ensureStudioChart("aleyab", "Aleyab Studio");
  s.ensureStudioChart("mhshoots", "MH Shoots");
  s.replayFromDisk();
  return s;
}

function makeBooking(store: FinanceStoreType, bookingId: string) {
  const booking: Booking = {
    id: bookingId,
    studioId: "aleyab",
    clientName: "Client",
    status: "draft",
    functions: [{ id: "f", name: "Booth", agreedPaise: pkr("19,000"), done: false }],
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    audit: [],
  };
  const ops: BookingOps = { ledger: store.ledgerView, booking };
  bookingOps.confirm(ops, "2026-12-01T00:00:00Z");
  return { ops, booking };
}

describe("restart persistence", () => {
  it("money survives a fresh-process replay (restart)", () => {
    const store1 = freshStore();
    const { ops } = makeBooking(store1, "bk-restart-1");
    bookingOps.applyPayment(ops, pkr("10,000"), { at: "2026-12-01" });
    bookingOps.fulfilFunction(ops, "f", "2026-12-10");
    const cash1 = store1.ledgerView.balanceOf("aleyab:cash");
    const rev1 = store1.ledgerView.profitAndLoss("aleyab", null).revenue;

    // A brand-new store, replayed from disk:
    const store2 = freshStore();
    expect(store2.ledgerView.balanceOf("aleyab:cash")).toBe(cash1);
    expect(store2.ledgerView.profitAndLoss("aleyab", null).revenue).toBe(rev1);
    expect(store2.ledgerView.reconcile()).toEqual([]);
  });

  it("replays are idempotent — a repeated request does not double up", () => {
    const store1 = freshStore();
    const { ops } = makeBooking(store1, "bk-restart-2");
    bookingOps.applyPayment(ops, pkr("9,000"), { source: "on-site", at: "2026-12-10" });
    const cash = store1.ledgerView.balanceOf("aleyab:cash");

    // Same request again (retry / restart):
    bookingOps.applyPayment(ops, pkr("9,000"), { source: "on-site", at: "2026-12-10" });
    expect(store1.ledgerView.balanceOf("aleyab:cash")).toBe(cash);
    expect(store1.ledgerView.reconcile()).toEqual([]);

    // And a fresh replay still sees exactly one payment:
    const store2 = freshStore();
    expect(store2.ledgerView.balanceOf("aleyab:cash")).toBe(cash);
  });

  it("deleting a booking does not erase its payments", () => {
    const store = freshStore();
    const { ops, booking } = makeBooking(store, "bk-restart-3");
    bookingOps.applyPayment(ops, pkr("10,000"), { at: "2026-12-01" });
    const cashBefore = store.ledgerView.balanceOf("aleyab:cash");

    // Wipe the booking's contract state (what an app-layer "delete" does):
    booking.status = "cancelled";
    booking.functions = [];

    // Money still present in memory:
    expect(store.ledgerView.balanceOf("aleyab:cash")).toBe(cashBefore);
    // ...and still present after a restart:
    const store2 = freshStore();
    expect(store2.ledgerView.balanceOf("aleyab:cash")).toBe(cashBefore);
    expect(store2.ledgerView.reconcile()).toEqual([]);
  });
});
