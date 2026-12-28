/**
 * CalendarService — the schedule of record.
 *
 * The brief's two guarantees:
 *   1. "Check for conflicts across ALL studios, even when I am viewing
 *      only one" — detection always runs portfolio-wide; a filter only
 *      narrows what is displayed, never what is checked.
 *   2. "Identify the exact overlapping resource and give me a way to
 *      resolve the problem" — every conflict names the RESOURCE (crew
 *      member, equipment kit, or the studio's day itself) and BOTH
 *      sessions, so the resolution is a concrete re-slot.
 *
 * Overnight support: an event's end can land on the next morning, and
 * the window math below is (date, time) tuple based, so a 6pm event with
 * a 3-hour duration ending 9pm never touches the 7am slot of the next
 * day, but an overnight event does.
 */
import { db } from "@/db";
import { listStudios } from "@/services/studio-service";

export interface Session {
  bookingId: string;
  functionId: string;
  studioId: string;
  studioName: string;
  studioColor: string | null;
  isMine: boolean;
  client: string;
  name: string;
  /** "YYYY-MM-DD" start date */
  date: string;
  /** end as (date, time) — may be the NEXT day for overnight events */
  ends: { date: string; time: string };
  durationHrs: number;
  done: boolean;
  assignedCrew: string[];
  assignedKits: string[];
}

export interface Conflict {
  sessionA: Session;
  sessionB: Session;
  /** the exact overlapping resource, e.g. "Ali (crew)", "Booth A (equipment)". */
  resource: string;
  kind: "crew" | "kit" | "double-booking";
}

/** Default service duration in hours (3-hour vintage booth). */
const DEFAULT_DURATION_HRS = 3;

/** Compute (end-date, end-time) for a start date + duration. */
export function endOf(date: string, durationHrs: number, start = "18:00"): { date: string; time: string } {
  const [y, mo, dd] = date.split("-").map(Number);
  const totalMin = +start.slice(0, 2) * 60 + +start.slice(3, 5) + durationHrs * 60;
  const day = Math.floor(totalMin / 1440);
  const rem = totalMin % 1440;
  const next = new Date(Date.UTC(y, mo - 1, dd + day));
  return {
    date: next.toISOString().slice(0, 10),
    time: `${String(Math.floor(rem / 60)).padStart(2, "0")}:${String(rem % 60).padStart(2, "0")}`,
  };
}

function tuple(a: string, b: string): string {
  return `${a}T${b}`;
}

/** Does [aS→aE] overlap [bS→bE]? (date-time tuple compare). */
function overlaps(
  aStart: string,
  aEnd: { date: string; time: string },
  bStart: string,
  bEnd: { date: string; time: string },
): boolean {
  return tuple(aStart, "00:00") < tuple(bEnd.date, bEnd.time) && tuple(bStart, "00:00") < tuple(aEnd.date, aEnd.time);
}

/** Every uncancelled function's session in [from, to]. */
export function sessionsBetween(from: string, to: string, studioFilter?: string): Session[] {
  const d = db();
  const studios = listStudios(false);
  const byId = new Map(studios.map((s) => [s.id, s] as const));
  const rows = (
    d.prepare(
      `SELECT f.id, f.booking_id, f.name, f.scheduled_date, f.done,
              b.studio_id, COALESCE(ct.name, 'Client') AS client_name
         FROM booking_functions f
         JOIN bookings b ON b.id = f.booking_id
         LEFT JOIN contacts ct ON ct.id = b.contact_id
        WHERE b.status != 'cancelled'
          AND f.scheduled_date IS NOT NULL
          AND f.scheduled_date >= ? AND f.scheduled_date <= ?
          ORDER BY f.scheduled_date`,
    ).all(from, to) as Array<{
      id: string;
      booking_id: string;
      name: string;
      scheduled_date: string;
      done: number;
      studio_id: string;
      client_name: string;
    }>
  );
  const fnIds = rows.map((r) => r.id);
  const crewFor = new Map<string, string[]>();
  const kitsFor = new Map<string, string[]>();
  if (fnIds.length) {
    const qC = d
      .prepare(
        `SELECT ca.function_id, m.name
           FROM crew_assignments ca JOIN crew_members m ON m.id = ca.crew_id
          WHERE ca.function_id IN (${fnIds.map(() => "?").join(",")})`,
      )
      .all(...fnIds) as Array<{ function_id: string; name: string }>;
    for (const r of qC) crewFor.set(r.function_id, [...(crewFor.get(r.function_id) ?? []), r.name]);
    const qK = d
      .prepare(
        `SELECT ka.function_id, k.name
           FROM kit_assignments ka JOIN equipment_kits k ON k.id = ka.kit_id
          WHERE ka.function_id IN (${fnIds.map(() => "?").join(",")})`,
      )
      .all(...fnIds) as Array<{ function_id: string; name: string }>;
    for (const r of qK) kitsFor.set(r.function_id, [...(kitsFor.get(r.function_id) ?? []), r.name]);
  }
  return rows
    .filter((r) => !studioFilter || r.studio_id === studioFilter)
    .map((r) => {
      const s = byId.get(r.studio_id);
      const dur = DEFAULT_DURATION_HRS;
      return {
        bookingId: r.booking_id,
        functionId: r.id,
        studioId: r.studio_id,
        studioName: s?.name ?? r.studio_id,
        studioColor: s?.color ?? null,
        isMine: Boolean(s?.isMine ?? false),
        client: r.client_name,
        name: r.name,
        date: r.scheduled_date,
        ends: endOf(r.scheduled_date, dur),
        durationHrs: dur,
        done: Boolean(r.done),
        assignedCrew: crewFor.get(r.id) ?? [],
        assignedKits: kitsFor.get(r.id) ?? [],
      };
    });
}

/**
 * Portfolio-wide conflict detection. `studioFilter` only narrows which
 * conflicts are REPORTED (the ones that touch my studio); a cross-studio
 * collision that doesn't touch the filter is dropped from the report but
 * never from detection cost — the brief's rule is that filtering a view
 * must not hide my own collisions.
 */
export function conflictsBetween(
  from: string,
  to: string,
  studioFilter?: string,
): { sessions: Session[]; conflicts: Conflict[] } {
  const sessions = sessionsBetween(from, to); // DETECTION: always all studios
  const seen = new Set<string>();
  const conflicts: Conflict[] = [];
  const push = (a: Session, b: Session, resource: string, kind: Conflict["kind"]) => {
    const key = [a.functionId, b.functionId, kind].sort().join("|");
    if (seen.has(key)) return;
    seen.add(key);
    if (studioFilter && a.studioId !== studioFilter && b.studioId !== studioFilter) return;
    conflicts.push({ sessionA: a, sessionB: b, resource, kind });
  };
  for (let i = 0; i < sessions.length; i++) {
    for (let j = i + 1; j < sessions.length; j++) {
      const a = sessions[i];
      const b = sessions[j];
      if (!overlaps(a.date, a.ends, b.date, b.ends)) continue;
      const crew = a.assignedCrew.find((c) => b.assignedCrew.includes(c));
      if (crew) push(a, b, `${crew} (crew)`, "crew");
      const kit = a.assignedKits.find((k) => b.assignedKits.includes(k));
      if (kit) push(a, b, `${kit} (equipment)`, "kit");
      // Same studio, same day, no shared resource → the studio is double
      // booked against ITSELF.
      if (a.studioId === b.studioId && a.date === b.date && !crew && !kit) {
        push(a, b, `${a.studioName} (same day)`, "double-booking");
      }
    }
  }
  const view = studioFilter ? sessions.filter((s) => s.studioId === studioFilter) : sessions;
  return { sessions: view, conflicts };
}
