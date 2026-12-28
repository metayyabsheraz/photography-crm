import { NextResponse } from "next/server";
import { pkr, subPkr } from "@/domain/money";
import { bookingService, listBookings } from "@/services/booking-service";
import { getStudio } from "@/services/studio-service";
import type { BookingListData, NewBookingInput } from "@/lib/booking-types";

/**
 * The bookings wire.
 *
 * GET /api/bookings?studio=<slug> — the booking list with LIVE money.
 * "remaining" comes straight out of listBookings(), which reads each
 * booking's position from the ledger (the source of truth) — a row can be
 * edited or deleted but the money view it produces can't drift.
 *
 * POST /api/bookings — create a booking (+ optional advance), then 201.
 * The client treats 2xx as "recorded"; anything else it reports as not
 * saved — the UI never claims success before this route commits.
 */

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const studioId = searchParams.get("studio") ?? undefined;
  const rows = listBookings(studioId);
  const data: BookingListData = {
    bookings: rows.map((r) => ({
      id: r.id,
      studioId: r.studioId,
      clientName: r.clientName,
      status: r.status,
      agreed: r.agreed,
      remaining: r.remaining,
      functions: r.functions,
    })),
  };
  return NextResponse.json(data);
}

export async function POST(req: Request) {
  const body = (await req.json()) as NewBookingInput;
  let studio;
  try {
    studio = getStudio(body.studioId);
  } catch {
    return NextResponse.json({ error: "Unknown studio." }, { status: 400 });
  }
  if (studio.archived) {
    return NextResponse.json(
      { error: `Studio ${studio.name} is archived; reactivate it before booking.` },
      { status: 409 },
    );
  }
  const functions = (body.functions ?? [])
    .filter((f) => f.name.trim() || (f.agreed || "").trim())
    .map((f) => ({
      name: f.name.trim() || "Session",
      agreed: f.agreed,
      date: f.date || undefined,
    }));
  if (functions.length === 0) {
    return NextResponse.json({ error: "Add at least one function." }, { status: 400 });
  }

  const created = bookingService.create(
    {
      studioId: studio.id,
      clientName: body.clientName.trim() || "Walk-in",
      payerName: body.payerName?.trim() || undefined,
      functions,
      notes: body.notes?.trim() || undefined,
    },
    "owner",
  );

  // Optional advance at creation — one payment, one receipt, idempotent in
  // the domain (key = booking + amount + source + time), so a retried
  // request can't double-collect.
  let advancePkr = 0;
  if (body.advance && pkr(body.advance) > 0) {
    advancePkr = pkr(body.advance);
    bookingService.pay(created.bookingId, body.advance, {
      source: "advance-at-creation",
      method: "cash",
      who: "owner",
    });
  }

  return NextResponse.json(
    {
      bookingId: created.bookingId,
      agreed: created.agreed,
      remaining: subPkr(created.agreed, advancePkr),
      advance: advancePkr,
      recorded: true,
    },
    { status: 201 },
  );
}
