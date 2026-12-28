/**
 * Subcontracted jobs (brief scenario 8).
 *
 * "A partner sells a package for 30,000 and owes my studio 16,000 for
 * fulfilment. My earned amount on completion is 16,000. No double counting
 * of retail value or internal settlements."
 *
 * Rule: ONLY my agreed fee/commission is a booked amount. The partner's
 * retail price is stored as reference context (notes, UI) and never enters
 * the ledger, so "count only my entitlement in my own results" holds by
 * construction.
 */

import { Ledger } from "./ledger";
import { toPkr } from "./money";
import { Booking, BookingOps, bookingOps } from "./booking";
import { randomUUID } from "node:crypto";

export interface SubcontractedJob {
  studioId: string;
  partnerName: string;
  /** Partner's retail price — reference only, never posted. */
  retailPaise: number;
  /** My agreed fee/commission — the ONLY entitlement we book. */
  feePaise: number;
}

/**
 * Build + confirm a subcontracted booking whose single function is worth
 * exactly our fee. The partner's retail price is kept in `notes` for
 * display, not money.
 */
export function createSubcontractedBooking(
  ledger: Ledger,
  job: SubcontractedJob,
  at?: string,
): Booking {
  const now = at ?? new Date().toISOString();
  const booking: Booking = {
    id: `sub-${job.partnerName.toLowerCase().replace(/\s+/g, "-")}-${randomUUID().slice(0, 8)}`,
    studioId: job.studioId,
    clientName: job.partnerName,
    functions: [
      {
        id: "fulfilment",
        name: "Subcontracted fulfilment",
        agreedPaise: job.feePaise,
        done: false,
      },
    ],
    status: "draft",
    createdAt: now,
    updatedAt: now,
    audit: [],
    notes: `Partner retail ${toPkr(job.retailPaise)} (reference only — my entitlement ${toPkr(job.feePaise)} is the booked amount)`,
  };
  const ops: BookingOps = { ledger, booking };
  bookingOps.confirm(ops, at);
  return booking;
}

export function fulfilSubcontracted(ops: BookingOps, onDate: string): void {
  bookingOps.fulfilFunction(ops, "fulfilment", onDate);
}

export function settleSubcontracted(
  ops: BookingOps,
  feePaise: number,
  at?: string,
): void {
  bookingOps.applyPayment(ops, feePaise, { source: "partner", at });
}
