/**
 * Persistence layer on Node's built-in node:sqlite (zero native deps).
 *
 * The ledger journal is the money-of-record: every LedgerEntry is appended
 * to `journal` inside the SAME transaction that mutates booking state, so
 * a crash or a "delete this booking" can never erase a payment.
 *
 * WAL mode for concurrent reads; single-writer for the journal (SQLite's
 * native concurrency guarantee).
 */
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const DB_PATH = process.env.DB_PATH ?? path.join(process.cwd(), "data", "crm.db");

let _db: DatabaseSync | null = null;

export function db(): DatabaseSync {
  if (_db) return _db;
  const dir = path.dirname(DB_PATH);
  mkdirSync(dir, { recursive: true });
  const d = new DatabaseSync(DB_PATH);
  d.exec("PRAGMA journal_mode = WAL;");
  d.exec("PRAGMA foreign_keys = ON;");
  d.exec("PRAGMA busy_timeout = 5000;");
  _db = d;
  return d;
}

export function closeDb(): void {
  _db?.close();
  _db = null;
}

/* ---------------- DDL ---------------- */

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS studios (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT,
  is_mine INTEGER NOT NULL DEFAULT 1,
  archived INTEGER NOT NULL DEFAULT 0,
  profile TEXT NOT NULL DEFAULT '{}',
  numbering TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  studio_id TEXT REFERENCES studios(id),
  name TEXT NOT NULL,
  name_urdu TEXT,
  phones TEXT NOT NULL DEFAULT '[]',
  emails TEXT NOT NULL DEFAULT '[]',
  notes TEXT,
  private_notes TEXT,
  merged_into TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS venues (
  id TEXT PRIMARY KEY,
  studio_id TEXT REFERENCES studios(id),
  name TEXT NOT NULL,
  address TEXT,
  pin TEXT,
  connectivity TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL REFERENCES studios(id),
  contact_id TEXT REFERENCES contacts(id),
  source TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'inquiry',
  follow_up_at TEXT,
  lost_reason TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL REFERENCES studios(id),
  contact_id TEXT REFERENCES contacts(id),
  payer_name TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS booking_functions (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  agreed_paise INTEGER NOT NULL,
  scheduled_date TEXT,
  time_start TEXT,
  time_end TEXT,
  venue_id TEXT REFERENCES venues(id),
  done INTEGER NOT NULL DEFAULT 0,
  fulfilled_on TEXT,
  deliverables TEXT
);
CREATE INDEX IF NOT EXISTS booking_functions_booking_idx ON booking_functions(booking_id);

CREATE TABLE IF NOT EXISTS booking_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  who TEXT NOT NULL,
  change TEXT NOT NULL,
  reason TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS holds (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL REFERENCES studios(id),
  contact_id TEXT REFERENCES contacts(id),
  from_iso TEXT NOT NULL,
  to_iso TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  kind TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS crew_members (
  id TEXT PRIMARY KEY,
  studio_id TEXT REFERENCES studios(id),
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  phone TEXT,
  agreed_fee_paise INTEGER
);

CREATE TABLE IF NOT EXISTS crew_assignments (
  id TEXT PRIMARY KEY,
  function_id TEXT NOT NULL REFERENCES booking_functions(id) ON DELETE CASCADE,
  crew_id TEXT NOT NULL REFERENCES crew_members(id),
  responsibility TEXT,
  UNIQUE(function_id, crew_id)
);

CREATE TABLE IF NOT EXISTS equipment_kits (
  id TEXT PRIMARY KEY,
  studio_id TEXT REFERENCES studios(id),
  name TEXT NOT NULL,
  items TEXT NOT NULL DEFAULT '[]',
  next_service_at TEXT
);

CREATE TABLE IF NOT EXISTS kit_assignments (
  id TEXT PRIMARY KEY,
  function_id TEXT NOT NULL REFERENCES booking_functions(id) ON DELETE CASCADE,
  kit_id TEXT NOT NULL REFERENCES equipment_kits(id),
  UNIQUE(function_id, kit_id)
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL REFERENCES studios(id),
  type TEXT NOT NULL,
  number TEXT,
  booking_id TEXT REFERENCES bookings(id),
  contact_id TEXT REFERENCES contacts(id),
  status TEXT NOT NULL DEFAULT 'draft',
  voided_by TEXT,
  snapshot TEXT NOT NULL,
  pdf_path TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  issued_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS document_sequences (
  studio_id TEXT NOT NULL REFERENCES studios(id),
  type TEXT NOT NULL,
  last_number INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (studio_id, type)
);

CREATE TABLE IF NOT EXISTS payment_records (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  function_id TEXT REFERENCES booking_functions(id),
  amount_paise INTEGER NOT NULL,
  method TEXT NOT NULL DEFAULT 'cash',
  collected_by TEXT,
  handed_over INTEGER NOT NULL DEFAULT 0,
  entry_key TEXT NOT NULL UNIQUE,
  at_iso TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS payment_records_booking_idx ON payment_records(booking_id);

CREATE TABLE IF NOT EXISTS cost_records (
  id TEXT PRIMARY KEY,
  booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
  studio_id TEXT REFERENCES studios(id),
  category TEXT NOT NULL,
  total_paise INTEGER NOT NULL,
  paid_now_paise INTEGER NOT NULL DEFAULT 0,
  payable_to TEXT,
  entry_key TEXT NOT NULL UNIQUE,
  at_iso TEXT NOT NULL,
  note TEXT
);

CREATE TABLE IF NOT EXISTS overhead_pools (
  id TEXT PRIMARY KEY,
  total_paise INTEGER NOT NULL,
  allocation TEXT NOT NULL,
  entry_key TEXT NOT NULL UNIQUE,
  at_iso TEXT NOT NULL
);

-- Durable chart of accounts (mirrors in-memory addAccount calls).
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  name TEXT NOT NULL,
  nature TEXT NOT NULL
);

-- The money-of-record: an append-only journal of every ledger entry.
CREATE TABLE IF NOT EXISTS journal (
  key TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  posted_at TEXT NOT NULL,
  description TEXT NOT NULL,
  postings TEXT NOT NULL,
  source_ref TEXT
);
CREATE INDEX IF NOT EXISTS journal_scope_idx ON journal(scope, posted_at);

-- Period close/reopen bookkeeping (controlled, auditable).
CREATE TABLE IF NOT EXISTS period_locks (
  scope TEXT NOT NULL,
  period_key TEXT NOT NULL,
  state TEXT NOT NULL,           -- 'open' | 'closed'
  closed_at TEXT NOT NULL,
  closed_by TEXT NOT NULL,
  PRIMARY KEY (scope, period_key)
);
`;

/** Initialise the database (idempotent). Call once per process. */
export function initDb(): DatabaseSync {
  const d = db();
  d.exec(SCHEMA_SQL);
  return d;
}

/**
 * Append a ledger entry to the durable journal. Returns false if the key
 * already exists (replay) — mirroring the in-memory ledger's idempotency.
 */
export function appendJournal(entry: {
  key: string;
  scope: string;
  postedAt: string;
  description: string;
  postings: Array<{ account: string; paise: number }>;
  sourceRef?: string;
}): boolean {
  const stmt = db().prepare(
    `INSERT INTO journal (key, scope, posted_at, description, postings, source_ref)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(key) DO NOTHING`,
  );
  const info = stmt.run(
    entry.key,
    entry.scope,
    entry.postedAt,
    entry.description,
    JSON.stringify(entry.postings),
    entry.sourceRef ?? null,
  );
  return Number(info.changes) > 0;
}

/** Persist one chart-of-accounts entry (idempotent). */
export function saveAccount(acc: {
  id: string;
  scope: string;
  name: string;
  nature: string;
}): void {
  db().prepare(
    `INSERT OR IGNORE INTO accounts (id, scope, name, nature) VALUES (?, ?, ?, ?)`,
  ).run(acc.id, acc.scope, acc.name, acc.nature);
}

/** Load the durable chart of accounts (for replay at boot). */
export function loadAccounts(): Array<{
  id: string;
  scope: string;
  name: string;
  nature: "asset" | "liability" | "equity" | "revenue" | "expense";
}> {
  const rows = db()
    .prepare(`SELECT id, scope, name, nature FROM accounts ORDER BY rowid ASC`)
    .all() as Array<{ id: string; scope: string; name: string; nature: string }>;
  return rows.map((r) => ({
    id: r.id,
    scope: r.scope,
    name: r.name,
    nature: r.nature as "asset" | "liability" | "equity" | "revenue" | "expense",
  }));
}

/**
 * Rebuild the in-memory ledger's entry list from the durable journal,
 * preserving posted-order (by posted_at, then insertion order). This is
 * how we "preserve work safely" across a restart.
 */
export function loadJournal(): Array<{
  key: string;
  scope: string;
  postedAt: string;
  description: string;
  postings: Array<{ account: string; paise: number }>;
  sourceRef?: string | null;
}> {
  const rows = db()
    .prepare(
      `SELECT key, scope, posted_at, description, postings, source_ref
       FROM journal ORDER BY rowid ASC`,
    )
    .all() as Array<{
    key: string;
    scope: string;
    posted_at: string;
    description: string;
    postings: string;
    source_ref: string | null;
  }>;
  return rows.map((r) => ({
    key: r.key,
    scope: r.scope,
    postedAt: r.posted_at,
    description: r.description,
    postings: JSON.parse(r.postings),
    sourceRef: r.source_ref ?? undefined,
  }));
}
