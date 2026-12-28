/**
 * Seed script — loads FICTIONAL demo data only.
 * Run with: npm run seed
 *
 * It is idempotent by key (journal dedupes) and safe to re-run. Real
 * business settings (prices, banks, signature assets) are NOT in here;
 * they belong to the owner's setup flow, not the demo.
 */
import { db, initDb, closeDb } from "../src/db/index";
import { getFinanceStore } from "../src/services/finance-store";
import { createStudio } from "../src/services/studio-service";
import { bookingService } from "../src/services/booking-service";
import { documentService } from "../src/services/document-service";
import { pkr } from "../src/domain/money";
import { recordAndAllocateOverhead } from "../src/domain/overhead";

function upsertStudio(id: string, name: string, color: string, isMine: boolean, profile: Record<string, unknown>) {
  createStudio({ id, name, color, isMine, profile });
}

function insertCrew(studioId: string | null, name: string, role: string, phone?: string, feePaise?: number) {
  db().prepare(
    `INSERT INTO crew_members (id, studio_id, name, role, phone, agreed_fee_paise)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET role = excluded.role, phone = excluded.phone`,
  ).run(`crew-${name.toLowerCase().replace(/\s+/g, "")}`, studioId, name, role, phone ?? null, feePaise ?? null);
}

function insertKit(studioId: string, name: string, items: string[]) {
  db().prepare(
    `INSERT INTO equipment_kits (id, studio_id, name, items)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO NOTHING`,
  ).run(`kit-${name.toLowerCase().replace(/\s+/g, "")}`, studioId, name, JSON.stringify(items));
}

function insertVenue(studioId: string, name: string, address: string, connectivity?: string) {
  db().prepare(
    `INSERT INTO venues (id, studio_id, name, address, connectivity, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO NOTHING`,
  ).run(`ven-${name.toLowerCase().replace(/\s+/g, "")}`, studioId, name, address, connectivity ?? null, new Date().toISOString());
}

function insertContact(name: string, phones: string[], emails: string[]) {
  const now = new Date().toISOString();
  const existing = db().prepare("SELECT id FROM contacts WHERE name = ?").get(name) as { id: string } | undefined;
  if (existing) return existing.id;
  const id = `ct-${name.toLowerCase().replace(/\s+/g, "-")}`;
  db().prepare("INSERT INTO contacts (id, studio_id, name, phones, emails, created_at) VALUES (?, NULL, ?, ?, ?, ?)")
    .run(id, name, JSON.stringify(phones), JSON.stringify(emails), now);
  return id;
}

function main() {
  initDb();
  const store = getFinanceStore();
  store.replayFromDisk();

  console.log("Seeding studios…");
  upsertStudio(
    "aleyab",
    "Aleyab Studio",
    "#1f5fbf",
    true,
    {
      email: "aleyabstudio@example.com",
      website: "example.com/aleyab",
      instagram: "@aleyab.example",
      phone: "+92 300 0000000",
      tagline: "Vintage photo booths & photography, Lahore",
      signatory: "Tayyab Sheraz & Aleena Murad",
      bankDetails: "Fictional — owner to supply",
      terms: "Balance due on site before the session ends.",
      // The owner's signature asset, Aleyab-only (brief: never applied to
      // another brand by default). The file is NOT uploaded in the demo,
      // so issuing Aleyab documents must FLAG the missing signature —
      // never invent one.
      signatureAsset: "Tayyab Sheraz Signature.png",
    },
  );
  upsertStudio(
    "mhshoots",
    "MH Shoots",
    "#b04a1f",
    true,
    {
      email: "mhshoots@example.com",
      instagram: "@mirhamid.example",
      owner: "Mian Hamid",
      signatory: "Mian Hamid",
    },
  );

  console.log("Seeding venues / crew / kits…");
  insertVenue("aleyab", "Shalimar Garden", "DHA Phase 1, Lahore", "unreliable");
  insertVenue("aleyab", "The Grand Regency", "Gulberg III, Lahore");
  insertVenue("mhshoots", "Mehran Palace", "Gulberg, Lahore");

  insertCrew("aleyab", "Ali the Operator", "operator", "+92 300 1111111", pkr("4,000"));
  insertCrew("aleyab", "Daniyal the Editor", "editor");
  insertCrew("aleyab", "Sana the Designer", "designer");
  insertCrew("mhshoots", "Hamid's Assistant", "assistant");

  insertKit("aleyab", "Booth Kit A", ["Instant printer", "Transparent envelopes", "Camera + lens", "Backdrop + lights"]);
  insertKit("aleyab", "Booth Kit B", ["Instant printer", "Envelope stock", "Second camera"]);
  insertKit("mhshoots", "Camera Rig 1", ["Camera", "Prime lens", "Lighting kit"]);

  console.log("Seeding bookings…");
  // Aleyab: two-function wedding, one payment split across both.
  const wedding = bookingService.create(
    {
      studioId: "aleyab",
      clientName: "Ayesha & Bilal (fictional)",
      payerName: "Bilal's father",
      functions: [
        { name: "Mehndi", agreed: "18,000", date: "2026-01-18" },
        { name: "Walima", agreed: "12,000", date: "2026-02-02" },
      ],
      notes: "Combined payment; prints show the couple.",
    },
    "demo-seed",
  );
  bookingService.pay(wedding.bookingId, "15,000", {
    allocation: [
      { functionId: wedding.functionIds[0], paise: pkr("9,000") },
      { functionId: wedding.functionIds[1], paise: pkr("6,000") },
    ],
    source: "seed:advance",
    method: "cash",
    at: "2026-12-20T10:00:00Z",
  });
  bookingService.recordCosts(
    wedding.bookingId,
    [
      { category: "operator", totalPaise: pkr("4,000"), paidNowPaise: pkr("1,000"), payableTo: "operator" },
      { category: "transport", totalPaise: pkr("1,500"), paidNowPaise: pkr("1,500") },
      { category: "prints", totalPaise: pkr("1,000"), paidNowPaise: pkr("1,000") },
    ],
    "Mehndi + Walima event costs",
    "demo-seed",
    "2026-12-20T10:05:00Z",
  );

  // Aleyab: single reception, fully collected on site by the operator.
  const reception = bookingService.create(
    {
      studioId: "aleyab",
      clientName: "Hassan's reception (fictional)",
      functions: [{ name: "Reception booth", agreed: "19,000", date: "2027-01-10" }],
    },
    "demo-seed",
  );
  bookingService.pay(reception.bookingId, "10,000", { source: "seed:advance", at: "2026-12-22T10:00:00Z" });
  bookingService.operatorCollected(reception.bookingId, "9,000", reception.functionIds[0], "seed-operator");
  bookingService.operatorHandover(reception.bookingId, "9,000", "seed-operator");

  // MH Shoots: partner-subsidised job.
  const partnerBooking = bookingService.create(
    {
      studioId: "mhshoots",
      clientName: "Corporate client via partner (fictional)",
      functions: [{ name: "Corporate shoot", agreed: "16,000", date: "2027-01-20" }],
      notes: "Partner retail 30,000 is reference only; my fee is 16,000.",
    },
    "demo-seed",
  );
  bookingService.pay(partnerBooking.bookingId, "16,000", { source: "seed:partner-fee", at: "2026-12-25T10:00:00Z" });

  // Aleyab: a PAST, fully-paid and fulfilled event → real earned P&L for Nov.
  // This is the "verify one booking through payment, cost, document,
  // reconciled reporting" anchor the brief asks to prove first.
  const past = bookingService.create(
    {
      studioId: "aleyab",
      clientName: "Mehndi event (fictional, past)",
      functions: [{ name: "Mehndi booth", agreed: "19,000", date: "2026-11-14" }],
    },
    "demo-seed",
  );
  bookingService.pay(past.bookingId, "10,000", { source: "seed:advance", at: "2026-11-01T10:00:00Z" });
  bookingService.pay(past.bookingId, "9,000", { source: "seed:balance", at: "2026-11-14T18:00:00Z" });
  bookingService.recordCosts(
    past.bookingId,
    [
      { category: "operator", totalPaise: pkr("4,000"), paidNowPaise: pkr("4,000"), payableTo: "operator" },
      { category: "prints", totalPaise: pkr("1,000"), paidNowPaise: pkr("1,000") },
    ],
    "past event costs",
    "demo-seed",
    "2026-11-14T19:00:00Z",
  );
  bookingService.fulfil(past.bookingId, past.functionIds[0], "2026-11-14", "demo-seed");

  // Calendar: a CROSS-STUDIO equipment conflict inside the default 3-week
  // view (Dec 21 – Jan 9). "Camera Rig 1" is a SHARED kit (studio_id NULL),
  // so it can be double-booked across Aleyab and MH Shoots. Both studios
  // schedule a session on 2027-01-05 and assign that same rig → the
  // calendar must name the exact resource ("Camera Rig 1 (equipment)"),
  // not just "there is a conflict". Rescheduling is a pure contract change
  // (no money moves, advances preserved) — the "recheck on reschedule" path.
  db().prepare("UPDATE equipment_kits SET studio_id = NULL WHERE id = ?").run("kit-camerarig1");
  // Reception (aleyab) moved into the view; partner shoot rescheduled to
  // the same day (its 16,000 advance is preserved — reschedule posts no
  // money).
  bookingService.reschedule(reception.bookingId, reception.functionIds[0], "2027-01-05", "venue confirmed earlier", "demo-seed");
  bookingService.reschedule(partnerBooking.bookingId, partnerBooking.functionIds[0], "2027-01-05", "partner moved up the shoot", "demo-seed");
  db()
    .prepare("INSERT OR IGNORE INTO kit_assignments (id, function_id, kit_id) VALUES (?, ?, ?)")
    .run("ka-rig-reception", reception.functionIds[0], "kit-camerarig1");
  db()
    .prepare("INSERT OR IGNORE INTO kit_assignments (id, function_id, kit_id) VALUES (?, ?, ?)")
    .run("ka-rig-partner", partnerBooking.functionIds[0], "kit-camerarig1");
  // The operator is on the reception too, so a crew overlap can surface
  // alongside the equipment one (same day, one shared resource set).
  db()
    .prepare("INSERT OR IGNORE INTO crew_assignments (id, function_id, crew_id) VALUES (?, ?, ?)")
    .run("ca-reception-operator", reception.functionIds[0], "crew-alitheoperator");
  // Soft hold that expries soon (drives the dashboard's "needs attention").
  db()
    .prepare(
      "INSERT INTO holds (id, studio_id, contact_id, from_iso, to_iso, expires_at, kind, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?, 'soft_hold', 'client is deciding', ?)",
    )
    .run(
      "hold-1",
      "aleyab",
      new Date().toISOString(),
      new Date(Date.now() + 3 * 86_400_000).toISOString(),
      new Date(Date.now() + 40 * 3_600_000).toISOString(), // ~16h from now
      new Date().toISOString(),
    );

  console.log("Seeding documents…");
  // A clean, fully-asseted invoice (Aleyab has bank details + signatory).
  documentService.issue({
    studioId: "aleyab",
    type: "invoice",
    bookingId: past.bookingId,
    amountPaise: pkr("19,000"),
    message: "Jazyaib! Invoice for your Mehndi booth is ready — full payment received.",
    who: "demo-seed",
  });
  // A confirmation for the partner studio where the signature asset is NOT
  // uploaded yet: this must FLAG the missing signature, never invent one.
  documentService.issue({
    studioId: "mhshoots",
    type: "confirmation",
    bookingId: partnerBooking.bookingId,
    amountPaise: pkr("16,000"),
    who: "demo-seed",
  });

  console.log("Allocating shared overhead…");
  recordAndAllocateOverhead(
    store.ledgerView,
    pkr("5,000"),
    [
      { studioId: "aleyab", bps: 6000 },
      { studioId: "mhshoots", bps: 4000 },
    ],
    { at: "2026-12-31T00:00:00Z", reason: "shared rent + utilities (fictional)" },
  );

  console.log("Seeding contacts…");
  insertContact("Ayesha & Bilal", ["+92 300 2222222"], ["ayesha@example.com"]);
  insertContact("Hassan's family", ["+92 300 3333333"], []);

  const problems = store.ledgerView.reconcile();
  console.log(`\nSeed complete. Ledger reconcile: ${problems.length === 0 ? "CLEAN" : problems.join("; ")}`);
  closeDb();
}

main();
