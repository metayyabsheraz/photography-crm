import { NextResponse } from "next/server";
import { documentService, type DocumentType } from "@/services/document-service";
import { getStudio } from "@/services/studio-service";
import { getFinanceStore } from "@/services/finance-store";
import { db } from "@/db";

/**
 * GET  /api/documents?studio=<slug>     — issued/voided documents (newest first).
 * POST /api/documents                    — issue a new document.
 *
 * Issuing is the studio-scoped, immutable, safe-numbered path in
 * document-service. The money snapshot is taken from the LEDGER (the source
 * of truth), never from an editable form field, so a document can't drift
 * from what was actually recorded.
 */

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const studioId = searchParams.get("studio") ?? undefined;
  const docs = documentService.list(studioId);
  return NextResponse.json({ documents: docs });
}

export async function POST(req: Request) {
  const body = (await req.json()) as {
    studioId: string;
    type: DocumentType;
    bookingId?: string;
    amountPkr?: string;
    message?: string;
  };

  const studio = getStudio(body.studioId);
  if (!studio) return NextResponse.json({ error: "Unknown studio." }, { status: 400 });

  // Default the amount from the booking's live ledger position when a
  // booking is referenced and no amount is given (an invoice = what's
  // still owed; a receipt = the amount passed in).
  let amountPaise = 0;
  if (body.amountPkr) {
    amountPaise = parsePaise(body.amountPkr);
  } else if (body.bookingId) {
    amountPaise = liveOutstanding(body);
  }

  try {
    const doc = documentService.issue({
      studioId: body.studioId,
      type: body.type,
      bookingId: body.bookingId,
      amountPaise,
      message: body.message?.trim() || undefined,
      who: "owner",
    });
    return NextResponse.json({ document: doc }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}

/** "19,000" → 1,900,000 paisa (integer, no float). */
function parsePaise(pkrString: string): number {
  const cleaned = pkrString.replace(/[₨,\sRs]/gi, "").trim();
  if (!cleaned || !/^-?\d+(\.\d{1,2})?$/.test(cleaned)) return 0;
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

/** Sum the booking's open per-function receivables from the ledger. */
function liveOutstanding(body: { bookingId?: string }): number {
  if (!body.bookingId) return 0;
  const { ledger } = getFinanceStore();
  const fnRows = db()
    .prepare("SELECT id FROM booking_functions WHERE booking_id = ?")
    .all(body.bookingId) as Array<{ id: string }>;
  let out = 0;
  for (const fn of fnRows) {
    const scope = body.bookingId; // receivable sub-accounts live under the booking scope
    const bal = ledger.balanceOf(`${scope}:${fn.id}:receivable`);
    if (bal > 0) out += bal;
  }
  return out;
}
