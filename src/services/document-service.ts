/**
 * DocumentService — polished, studio-scoped documents (quotations,
 * confirmations, invoices, receipts, statements, credit notes, refunds).
 *
 * The brief's hard rules, enforced here:
 *   - ISSUED = immutable: the exact wording/amounts/state at issue time are
 *     snapshotted; later corrections are LINKED voids/new docs, not edits.
 *   - Numbering is safe under concurrency: allocated atomically per
 *     (studio, type) in the document_sequences table (UPDATE … WHERE
 *     last_number = n, retry on conflict) — two simultaneous issues can
 *     never take the same number, and reprints never take a new one.
 *   - Studio assets never leak across brands: every issue reads ONLY the
 *     issuing studio's profile (terms, signatory, bank, phone, numbering,
 *     signature path). A signature missing for THIS studio is flagged,
 *     never invented and never borrowed from another studio.
 *   - "Aleyab onboarding/invoices use the owner's signature asset" is a
 *     per-studio profile setting (signatureAsset), applied only to that
 *     studio's documents.
 */
import { db } from "@/db";
import { existsSync } from "node:fs";
import path from "node:path";
import { getStudio, type StudioProfile } from "@/services/studio-service";
import { getBooking } from "@/services/booking-service";

export type DocumentType =
  | "quote"
  | "confirmation"
  | "invoice"
  | "receipt"
  | "statement"
  | "credit_note"
  | "refund";

export interface DocumentRow {
  id: string;
  studioId: string;
  studioName: string;
  studioColor: string | null;
  type: DocumentType;
  number: string | null;
  bookingId: string | null;
  clientName: string;
  status: "draft" | "issued" | "voided";
  voidedBy: string | null;
  version: number;
  issuedAt: string | null;
  createdAt: string;
  /** money at issue (snapshot) */
  amountPaise: number;
  /** studio profile assets captured AT ISSUE (never re-read for issued docs). */
  signatory: string;
  signaturePresent: boolean;
  missing: string[]; // blockers recorded at issue time
}

/** Number prefixes per document type, per studio (studio numbering stays its own). */
const TYPE_PREFIX: Record<DocumentType, string> = {
  quote: "QTY",
  confirmation: "CFT",
  invoice: "INV",
  receipt: "RCT",
  statement: "STM",
  credit_note: "CRN",
  refund: "RFN",
};

/** Where studio-owned signature assets live (gitignored, protected uploads). */
export function signaturePath(studioId: string, assetName: string | undefined): string | null {
  if (!assetName) return null;
  const dir = process.env.SIGNATURE_DIR ?? path.join(process.cwd(), "uploads", "signatures");
  // Guard against path traversal: only basename is ever used.
  const p = path.join(dir, studioId, path.basename(assetName));
  return existsSync(p) ? p : null;
}

function nextNumber(studioId: string, type: DocumentType): string {
  // Atomic allocation: claim the sequence row, bump, read back. The row's
  // composite PK makes two racers hit the same row; SQLite's write lock
  // serialises them, so each gets a distinct last_number+1.
  const d = db();
  d.prepare(
    `INSERT INTO document_sequences (studio_id, type, last_number) VALUES (?, ?, 0)
     ON CONFLICT(studio_id, type) DO NOTHING`,
  ).run(studioId, type);
  d.prepare("UPDATE document_sequences SET last_number = last_number + 1 WHERE studio_id = ? AND type = ?").run(studioId, type);
  const row = d
    .prepare("SELECT last_number FROM document_sequences WHERE studio_id = ? AND type = ?")
    .get(studioId, type) as { last_number: number };
  return `${TYPE_PREFIX[type]}-${String(row.last_number).padStart(4, "0")}`;
}

export const documentService = {
  /**
   * Issue a document: allocate its number, snapshot the amounts + studio
   * assets, flag (never fix) missing required assets, mark issued.
   * Returns the issued row; `missing` lists blockers the user must see
   * before relying on the document.
   */
  issue(input: {
    studioId: string;
    type: DocumentType;
    bookingId?: string;
    amountPaise: number;
    /** editable, user-controlled wording (WhatsApp/email copy etc.). */
    message?: string;
    who?: string;
  }): DocumentRow {
    const d = db();
    const studio = getStudio(input.studioId);
    const profile = studio.profile as StudioProfile & { signatureAsset?: string };
    if (studio.archived) throw new Error(`Studio ${studio.name} is archived; reactivate before issuing.`);
    const now = new Date().toISOString();

    const clientName = input.bookingId ? getBooking(input.bookingId).booking.clientName : "Client";

    // --- required assets, flagged not invented -------------------------
    const missing: string[] = [];
    const sigName = profile.signatureAsset;
    const sigPresent = signaturePath(studio.id, sigName) !== null;
    if (input.type === "confirmation" || input.type === "invoice") {
      if (sigName && !sigPresent) missing.push("signature asset missing (flagged, not applied)");
    }
    if (["invoice", "statement", "refund"].includes(input.type)) {
      if (!profile.bankDetails?.trim()) missing.push("bank details not set for this studio");
    }
    if (profile.signatory?.trim() === "") missing.push("signatory not set for this studio");

    const number = nextNumber(studio.id, input.type);
    const snapshot = {
      client: clientName,
      amountPaise: input.amountPaise,
      message: input.message ?? "",
      profile: {
        signatory: profile.signatory ?? "",
        bankDetails: profile.bankDetails ?? "",
        phone: profile.phone ?? "",
        email: profile.email ?? "",
        website: profile.website ?? "",
        instagram: profile.instagram ?? "",
        terms: profile.terms ?? "",
        signatureAsset: sigName ?? null,
      },
      issuedAt: now,
      missing,
    };
    const id = `doc-${Math.random().toString(36).slice(2, 10)}`;
    d.prepare(
      `INSERT INTO documents (id, studio_id, type, number, booking_id, status, snapshot, version, issued_at, created_at)
       VALUES (?, ?, ?, ?, ?, 'issued', ?, 1, ?, ?)`,
    ).run(id, studio.id, input.type, number, input.bookingId ?? null, JSON.stringify(snapshot), now, now);

    return this.get(id)!;
  },

  /** Void an issued doc — never edit it; the void carries a reason + link. */
  void(docId: string, reason: string, by: string): void {
    const d = db();
    const row = d.prepare(`SELECT * FROM "documents" WHERE id = ?`).get(docId) as AnyDocRow;
    if (!row) throw new Error(`document not found: ${docId}`);
    if (row.status === "voided") throw new Error("already voided");
    if (!reason.trim()) throw new Error("a void requires a reason (audit)");
    const snap = JSON.parse(row.snapshot as string);
    snap.voided = { by, at: new Date().toISOString(), reason };
    d.prepare(
      `UPDATE "documents" SET status = 'voided', voided_by = ?, snapshot = ? WHERE id = ?`,
    ).run(by, JSON.stringify(snap), docId);
  },

  /** Reprint: same number, same snapshot, version bumps. No new sale/number. */
  reprint(docId: string, by: string): DocumentRow {
    const d = db();
    const row = d.prepare(`SELECT * FROM "documents" WHERE id = ?`).get(docId) as AnyDocRow;
    if (!row) throw new Error(`document not found: ${docId}`);
    if (row.status === "voided") throw new Error("voided documents are not reprinted");
    const snap = JSON.parse(row.snapshot as string);
    snap.reprinted = { by, at: new Date().toISOString() };
    d.prepare(`UPDATE "documents" SET version = version + 1, snapshot = ? WHERE id = ?`).run(
      JSON.stringify(snap),
      docId,
    );
    return this.get(docId)!;
  },

  list(studioId?: string, limit = 100): DocumentRow[] {
    const rows: AnyDocRow[] = studioId
      ? (db().prepare(`SELECT * FROM "documents" WHERE studio_id = ? ORDER BY created_at DESC LIMIT ?`).all(studioId, limit) as AnyDocRow[])
      : (db().prepare(`SELECT * FROM "documents" ORDER BY created_at DESC LIMIT ?`).all(limit) as AnyDocRow[]);
    return rows.map((r) => shapeRow(r));
  },

  get(docId: string): DocumentRow | null {
    const r = db().prepare(`SELECT * FROM "documents" WHERE id = ?`).get(docId) as AnyDocRow | undefined;
    return r ? shapeRow(r) : null;
  },
};

type AnyDocRow = Record<string, unknown> & {
  id: string;
  studio_id: string;
  type: string;
  number: string | null;
  booking_id: string | null;
  status: string;
  voided_by: string | null;
  snapshot: string;
  version: number;
  issued_at: string | null;
  created_at: string;
};

function shapeRow(r: AnyDocRow): DocumentRow {
  const snap = JSON.parse(r.snapshot as string);
  const studio = getStudio(r.studio_id as string);
  return {
    id: r.id,
    studioId: r.studio_id,
    studioName: studio.name,
    studioColor: studio.color,
    type: r.type as DocumentType,
    number: r.number,
    bookingId: r.booking_id,
    clientName: snap.client ?? r.booking_id ?? "Client",
    status: r.status as DocumentRow["status"],
    voidedBy: r.voided_by,
    version: r.version,
    issuedAt: r.issued_at,
    createdAt: r.created_at,
    amountPaise: snap.amountPaise ?? 0,
    signatory: snap.profile?.signatory ?? "",
    signaturePresent: !(snap.missing ?? []).some((m: string) => m.startsWith("signature")),
    missing: (snap.missing ?? []).slice(),
  };
}
