/**
 * Drizzle schema (SQLite). This is the source of truth for
 * `drizzle-kit generate` migrations; the runtime reads/writes through
 * node:sqlite prepared statements in src/db/index.ts.
 *
 * Money is INTEGER PAISE everywhere. No floating point in the database.
 */
import {
  sqliteTable,
  integer,
  text,
  uniqueIndex,
  index,
  primaryKey,
} from "drizzle-orm/sqlite-core";

/* ---------------- identity / auth ---------------- */

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: text("name").notNull(),
  createdAt: text("created_at").notNull(),
});

export const sessions = sqliteTable("sessions", {
  token: text("token").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull(),
});

/* ---------------- studios ---------------- */

export const studios = sqliteTable("studios", {
  /** slug doubles as the ledger scope: "aleyab", "mhshoots" */
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  color: text("color"),
  /** Counts this studio into my financial totals. */
  isMine: integer("is_mine", { mode: "boolean" }).notNull().default(true),
  archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  /** contact / branding / numbering / payment instructions JSON. */
  profile: text("profile", { mode: "json" }).notNull().default("{}"),
  /** "QTY-" "INV-" … per type, allocated safely on issue. */
  numbering: text("numbering", { mode: "json" }).notNull().default("{}"),
  createdAt: text("created_at").notNull(),
});

/* ---------------- relationships ---------------- */

export const contacts = sqliteTable("contacts", {
  id: text("id").primaryKey(),
  /** NULL = shared across studios; a studio id = studio-scoped history. */
  studioId: text("studio_id").references(() => studios.id),
  name: text("name").notNull(),
  nameUrdu: text("name_urdu"),
  phones: text("phones", { mode: "json" }).notNull().default("[]"),
  emails: text("emails", { mode: "json" }).notNull().default("[]"),
  notes: text("notes"),
  /** internal / partner pricing — never in crew briefs or partner PDFs. */
  privateNotes: text("private_notes"),
  mergedInto: text("merged_into"),
  createdAt: text("created_at").notNull(),
});

export const venues = sqliteTable("venues", {
  id: text("id").primaryKey(),
  studioId: text("studio_id").references(() => studios.id),
  name: text("name").notNull(),
  address: text("address"),
  pin: text("pin", { mode: "json" }), // {lat,lng,label}
  connectivity: text("connectivity"), // "unreliable" drives prepay prompts
  createdAt: text("created_at").notNull(),
});

export const leads = sqliteTable("leads", {
  id: text("id").primaryKey(),
  studioId: text("studio_id")
    .notNull()
    .references(() => studios.id),
  contactId: text("contact_id").references(() => contacts.id),
  source: text("source").notNull(), // direct | friend | referral | partner_studio | instagram | whatsapp
  status: text("status").notNull().default("inquiry"), // inquiry|quoted|soft_hold|converted|lost|no_response
  followUpAt: text("follow_up_at"),
  lostReason: text("lost_reason"),
  notes: text("notes"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/* ---------------- bookings ---------------- */

export const bookings = sqliteTable("bookings", {
  id: text("id").primaryKey(),
  studioId: text("studio_id")
    .notNull()
    .references(() => studios.id),
  contactId: text("contact_id").references(() => contacts.id),
  payerName: text("payer_name"),
  status: text("status").notNull().default("draft"),
  notes: text("notes"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const bookingFunctions = sqliteTable("booking_functions", {
  id: text("id").primaryKey(),
  bookingId: text("booking_id")
    .notNull()
    .references(() => bookings.id),
  name: text("name").notNull(),
  agreedPaise: integer("agreed_paise").notNull(),
  scheduledDate: text("scheduled_date"), // "YYYY-MM-DD"
  timeStart: text("time_start"), // 12h "7:00 pm"
  timeEnd: text("time_end"),
  venueId: text("venue_id").references(() => venues.id),
  done: integer("done", { mode: "boolean" }).notNull().default(false),
  fulfilledOn: text("fulfilled_on"),
  deliverables: text("deliverables", { mode: "json" }),
}, (t) => ({
  bookingIdx: index("booking_functions_booking_idx").on(t.bookingId),
}));

export const bookingAudit = sqliteTable("booking_audit", {
  id: integer("id", { primaryKey: true, autoincrement: true }),
  bookingId: text("booking_id")
    .notNull()
    .references(() => bookings.id),
  at: text("at").notNull(),
  who: text("who").notNull(),
  change: text("change").notNull(),
  reason: text("reason").notNull(),
});

/* ---------------- calendar holds & crew ---------------- */

export const holds = sqliteTable("holds", {
  id: text("id").primaryKey(),
  studioId: text("studio_id")
    .notNull()
    .references(() => studios.id),
  contactId: text("contact_id").references(() => contacts.id),
  fromIso: text("from_iso").notNull(),
  toIso: text("to_iso").notNull(),
  /** soft holds expire; recorded reason required for deliberate exceptions. */
  expiresAt: text("expires_at").notNull(),
  kind: text("kind").notNull(), // soft_hold | blocked | setup | teardown
  reason: text("reason"),
  createdAt: text("created_at").notNull(),
});

export const crewMembers = sqliteTable("crew_members", {
  id: text("id").primaryKey(),
  studioId: text("studio_id").references(() => studios.id), // NULL = shared
  name: text("name").notNull(),
  role: text("role").notNull(), // operator|photographer|assistant|editor|designer|vendor
  phone: text("phone"),
  agreedFeePaise: integer("agreed_fee_paise"),
});

export const crewAssignments = sqliteTable("crew_assignments", {
  id: text("id").primaryKey(),
  functionId: text("function_id")
    .notNull()
    .references(() => bookingFunctions.id),
  crewId: text("crew_id")
    .notNull()
    .references(() => crewMembers.id),
  responsibility: text("responsibility"),
}, (t) => ({
  uniquePair: uniqueIndex("crew_assignments_unique").on(t.functionId, t.crewId),
}));

export const equipmentKits = sqliteTable("equipment_kits", {
  id: text("id").primaryKey(),
  studioId: text("studio_id").references(() => studios.id),
  name: text("name").notNull(),
  items: text("items", { mode: "json" }).notNull().default("[]"),
  nextServiceAt: text("next_service_at"),
});

export const kitAssignments = sqliteTable("kit_assignments", {
  id: text("id").primaryKey(),
  functionId: text("function_id")
    .notNull()
    .references(() => bookingFunctions.id),
  kitId: text("kit_id")
    .notNull()
    .references(() => equipmentKits.id),
}, (t) => ({
  uniquePair: uniqueIndex("kit_assignments_unique").on(t.functionId, t.kitId),
}));

/* ---------------- documents ---------------- */

export const documents = sqliteTable("documents", {
  id: text("id").primaryKey(),
  studioId: text("studio_id")
    .notNull()
    .references(() => studios.id),
  type: text("type").notNull(), // quote|confirmation|invoice|receipt|statement|credit_note|refund
  /** number allocated at issue; immutable after. */
  number: text("number"),
  bookingId: text("booking_id").references(() => bookings.id),
  contactId: text("contact_id").references(() => contacts.id),
  status: text("status").notNull().default("draft"), // draft|issued|voided
  voidedBy: text("voided_by"),
  /** exact wording/amounts/state at issue time — the immutable snapshot. */
  snapshot: text("snapshot", { mode: "json" }).notNull(),
  pdfPath: text("pdf_path"),
  version: integer("version").notNull().default(1),
  issuedAt: text("issued_at"),
  createdAt: text("created_at").notNull(),
});

export const documentSequences = sqliteTable("document_sequences", {
  studioId: text("studio_id")
    .notNull()
    .references(() => studios.id),
  type: text("type").notNull(),
  lastNumber: integer("last_number").notNull().default(0),
}, (t) => ({
  pk: primaryKey({ columns: [t.studioId, t.type] }),
}));

/* ---------------- payments (UI-level index over the journal) --------- */

export const paymentRecords = sqliteTable("payment_records", {
  id: text("id").primaryKey(),
  bookingId: text("booking_id")
    .notNull()
    .references(() => bookings.id),
  functionId: text("function_id").references(() => bookingFunctions.id),
  amountPaise: integer("amount_paise").notNull(),
  method: text("method").notNull().default("cash"), // cash|bank|wallet
  collectedBy: text("collected_by"), // operator name when in transit
  handedOver: integer("handed_over", { mode: "boolean" }).notNull().default(false),
  /** the journal entry key this record produced (1 record ↔ 1 entry). */
  entryKey: text("entry_key").notNull().unique(),
  atIso: text("at_iso").notNull(),
}, (t) => ({
  bookingIdx: index("payment_records_booking_idx").on(t.bookingId),
}));

export const costRecords = sqliteTable("cost_records", {
  id: text("id").primaryKey(),
  bookingId: text("booking_id").references(() => bookings.id), // NULL = general expense
  studioId: text("studio_id").references(() => studios.id),
  category: text("category").notNull(),
  totalPaise: integer("total_paise").notNull(),
  paidNowPaise: integer("paid_now_paise").notNull().default(0),
  payableTo: text("payable_to"),
  entryKey: text("entry_key").notNull().unique(),
  atIso: text("at_iso").notNull(),
  note: text("note"),
});

export const overheadPools = sqliteTable("overhead_pools", {
  id: text("id").primaryKey(),
  totalPaise: integer("total_paise").notNull(),
  allocation: text("allocation", { mode: "json" }).notNull(), // [{studioId,bps}]
  entryKey: text("entry_key").notNull().unique(),
  atIso: text("at_iso").notNull(),
});
