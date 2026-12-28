/**
 * StudioService — add / configure / archive / restore a studio without
 * developer help. Each studio owns independent contacts, branding, services,
 * rates, numbering, payment instructions and defaults; a "is_mine" flag
 * decides whether it rolls into the owner's financial totals (brief:
 * "Confirm which belong in my financial totals during setup").
 */
import { db } from "@/db";
import { randomUUID } from "node:crypto";
import { getFinanceStore } from "@/services/finance-store";

type Row = Record<string, unknown>;

export interface StudioProfile {
  email?: string;
  website?: string;
  instagram?: string;
  phone?: string;
  tagline?: string;
  /** studio-specific terms, signatory, bank details (JSON). */
  terms?: string;
  signatory?: string;
  bankDetails?: string;
  /** default currency / tz already global; per-studio defaults live here. */
  defaults?: Record<string, unknown>;
}

export function listStudios(includeArchived = true): Array<{
  id: string;
  name: string;
  color: string | null;
  isMine: boolean;
  archived: boolean;
  profile: StudioProfile;
  numbering: Record<string, unknown>;
}> {
  const d = db();
  const rows = (includeArchived
    ? d.prepare("SELECT * FROM studios").all()
    : d.prepare("SELECT * FROM studios WHERE archived = 0").all()
  ) as Row[];
  return rows.map((r) => ({
    id: r.id as string,
    name: r.name as string,
    color: (r.color as string) ?? null,
    isMine: Boolean(r.is_mine),
    archived: Boolean(r.archived),
    profile: JSON.parse((r.profile as string) || "{}"),
    numbering: JSON.parse((r.numbering as string) || "{}"),
  }));
}

export function getStudio(id: string) {
  const r = db().prepare("SELECT * FROM studios WHERE id = ?").get(id) as Row | undefined;
  if (!r) throw new Error(`studio not found: ${id}`);
  return {
    id: r.id as string,
    name: r.name as string,
    color: (r.color as string) ?? null,
    isMine: Boolean(r.is_mine),
    archived: Boolean(r.archived),
    profile: JSON.parse((r.profile as string) || "{}"),
    numbering: JSON.parse((r.numbering as string) || "{}"),
    createdAt: r.created_at as string,
  };
}

export function createStudio(input: {
  id: string;
  name: string;
  color?: string;
  isMine?: boolean;
  profile?: StudioProfile;
}): string {
  const d = db();
  const now = new Date().toISOString();
  // Ensure the finance store knows this studio's chart of accounts.
  getFinanceStore().ensureStudioChart(input.id, input.name);
  d.prepare(
    `INSERT INTO studios (id, name, color, is_mine, archived, profile, numbering, created_at)
     VALUES (?, ?, ?, ?, 0, ?, '{}', ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, color = COALESCE(excluded.color, studios.color), is_mine = excluded.is_mine, profile = excluded.profile`,
  ).run(
    input.id,
    input.name,
    input.color ?? null,
    input.isMine === false ? 0 : 1,
    JSON.stringify(input.profile ?? {}),
    now,
  );
  return input.id;
}

export function updateStudio(id: string, patch: {
  name?: string;
  color?: string;
  isMine?: boolean;
  profile?: StudioProfile;
}): void {
  const d = db();
  const cur = getStudio(id);
  const mergedProfile = { ...cur.profile, ...(patch.profile ?? {}) };
  d.prepare(
    `UPDATE studios SET
       name = COALESCE(?, name),
       color = COALESCE(?, color),
       is_mine = COALESCE(?, is_mine),
       profile = ?
     WHERE id = ?`,
  ).run(
    patch.name ?? null,
    patch.color ?? null,
    patch.isMine === undefined ? null : (patch.isMine ? 1 : 0),
    JSON.stringify(mergedProfile),
    id,
  );
  // Keep the finance store's chart in sync when the name changes.
  if (patch.name && patch.name !== cur.name) {
    getFinanceStore().ensureStudioChart(id, patch.name);
  }
}

export function archiveStudio(id: string, archive: boolean): void {
  db().prepare("UPDATE studios SET archived = ? WHERE id = ?").run(archive ? 1 : 0, id);
}

/**
 * The financial-totals scope: which studios roll into the owner's
 * consolidated figures. Defaults to every is_mine studio; partners whose
 * work is managed but is not the owner's are excluded from the total.
 */
export function financialScope(): string[] {
  return listStudios(false).filter((s) => s.isMine).map((s) => s.id);
}

export function newStudioId(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug || `studio-${randomUUID().slice(0, 6)}`;
}
