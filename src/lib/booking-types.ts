/**
 * Shared shapes between the UI and the /api routes. Kept tiny — the
 * domain types live in src/domain, these are the wire format.
 */

export interface NewBookingInput {
  studioId: string;
  clientName: string;
  payerName?: string;
  functions: Array<{ name: string; agreed: string; date?: string }>;
  notes?: string;
  /** Optional advance to record against the booking at creation. */
  advance?: string;
}

export interface BookingListData {
  bookings: Array<{
    id: string;
    studioId: string;
    clientName: string;
    status: string;
    agreed: number;
    remaining: number;
    functions: number;
  }>;
}
