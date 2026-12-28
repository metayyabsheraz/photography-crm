import { NextResponse } from "next/server";
import { db } from "@/db";
import { getFinanceStore } from "@/services/finance-store";

/**
 * GET /api/clients?query=…
 *
 * The relationships screen. Per client: their booking history, and their
 * LIVE money position — remaining receivable read from the ledger (the
 * source of truth), so a deleted/edited booking row can't make the number
 * lie.
 *
 * Duplicates: contacts that share a phone number are flagged for human
 * REVIEW only. The brief is explicit: a shared family phone number alone
 * must never merge two people — this route only surfaces the hint, a
 * merge is a deliberate, audited human act.
 */
type Row = Record<string, unknown>;

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("query") ?? "").trim().toLowerCase();
  const d = db();

  const rows = (d.prepare(`
    SELECT c.id, c.name, c.name_urdu, c.phones, c.emails, c.studio_id, c.notes,
           (SELECT COUNT(*) FROM bookings b WHERE b.contact_id = c.id) AS booking_count
      FROM contacts c
     ORDER BY c.name COLLATE NOCASE`).all() as Row[]).map((c) => ({
    id: c.id as string,
    name: c.name as string,
    nameUrdu: (c.name_urdu as string) ?? null,
    phones: JSON.parse((c.phones as string) || "[]") as string[],
    emails: JSON.parse((c.emails as string) || "[]") as string[],
    studioId: (c.studio_id as string) ?? null,
    notes: (c.notes as string) ?? null,
    bookingCount: Number(c.booking_count),
  }));

  const filtered = q ? rows.filter((c) =>
    c.name.toLowerCase().includes(q) ||
    c.phones.some((p) => p.toLowerCase().includes(q)) ||
    c.emails.some((e) => e.toLowerCase().includes(q)),
  ) : rows;

  // Per-client live money: agreed = the contract total (DB mirror, which
  // is the booking's contract fact), remaining = what the LEDGER says is
  // still owed — the source of truth, so a deleted booking row can't
  // make the money lie.
  const { ledger } = getFinanceStore();
  const clientMoney = new Map<string, { agreed: number; remaining: number }>();
  for (const c of filtered) {
    let agreed = 0;
    let remaining = 0;
    for (const b of d.prepare("SELECT id FROM bookings WHERE contact_id = ?").all(c.id) as Array<{ id: string }>) {
      const fnRows = d.prepare("SELECT id, agreed_paise FROM booking_functions WHERE booking_id = ?").all(b.id) as Array<{ id: string; agreed_paise: number }>;
      for (const fn of fnRows) {
        agreed += fn.agreed_paise;
        const bal = ledger.balanceOf(`${b.id}:${fn.id}:receivable`);
        if (bal > 0) remaining += bal;
      }
    }
    if (agreed > 0 || remaining > 0) clientMoney.set(c.id, { agreed, remaining });
  }

  // Duplicate hint: same phone number on more than one contact.
  const byPhone = new Map<string, string[]>();
  for (const c of rows) {
    for (const p of c.phones) {
      const key = p.replace(/[^\d+]/g, "");
      if (key.length < 7) continue;
      byPhone.set(key, [...(byPhone.get(key) ?? []), c.id]);
    }
  }
  const duplicates = [...byPhone.entries()]
    .filter(([, ids]) => new Set(ids).size > 1)
    .map(([phone, ids]) => ({
      phone,
      names: ids.map((id) => rows.find((c) => c.id === id)?.name ?? id),
    }));

  return NextResponse.json({
    clients: filtered.map((c) => ({ ...c, money: clientMoney.get(c.id) ?? null })),
    duplicates,
  });
}
