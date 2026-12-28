"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { Card, Empty, Badge, Button } from "@/components/ui";
import { dayLabel } from "@/lib/format";

interface SessionRow {
  bookingId: string;
  functionId: string;
  studioId: string;
  studioName: string;
  studioColor: string | null;
  isMine: boolean;
  client: string;
  name: string;
  date: string;
  ends: { date: string; time: string };
  durationHrs: number;
  done: boolean;
  assignedCrew: string[];
  assignedKits: string[];
}

interface ConflictRow {
  sessionA: SessionRow;
  sessionB: SessionRow;
  resource: string;
  kind: "crew" | "kit" | "double-booking";
}

export function CalendarView() {
  const sp = useSearchParams();
  const studio = sp.get("studio") ?? undefined;
  const [from, setFrom] = React.useState<string>("");
  const [to, setTo] = React.useState<string>("");
  const [data, setData] = React.useState<{ sessions: SessionRow[]; conflicts: ConflictRow[] } | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Default window: 14 days around today.
  React.useEffect(() => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const key = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const f = new Date(now.getTime() - 7 * 86_400_000);
    const t = new Date(now.getTime() + 13 * 86_400_000);
    setFrom(key(f));
    setTo(key(t));
  }, []);

  async function load() {
    if (!from || !to) return;
    setLoading(true);
    setError(null);
    const q = new URLSearchParams({ from, to });
    if (studio) q.set("studio", studio);
    try {
      const res = await fetch(`/api/calendar?${q}`);
      if (!res.ok) throw new Error(`Calendar failed (${res.status})`);
      setData(await res.json());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  React.useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, studio]);

  const byDay = new Map<string, SessionRow[]>();
  if (data) {
    for (const s of data.sessions) {
      byDay.set(s.date, [...(byDay.get(s.date) ?? []), s]);
    }
  }

  return (
    <div className="space-y-4">
      <Card
        title="Schedule"
        hint="Conflicts are checked across ALL studios, even when a studio filter is on — filtering a view never hides my collisions."
        right={
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs muted">From
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)}
                className="mt-1 block rounded-lg border border-line bg-white px-2 py-1.5 text-sm text-ink" />
            </label>
            <label className="text-xs muted">To
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)}
                className="mt-1 block rounded-lg border border-line bg-white px-2 py-1.5 text-sm text-ink" />
            </label>
            <Button onClick={load} variant="ghost" disabled={loading}>{loading ? "…" : "Refresh"}</Button>
          </div>
        }
      >
        {error && <p className="text-sm text-neg">{error}</p>}
        {!data && !error && <p className="text-sm muted">Loading schedule…</p>}
        {data && data.sessions.length === 0 && <Empty title="No sessions in this window" body="Dates come from booking functions. Add a booking with a scheduled date to see it here." />}

        {data && data.sessions.length > 0 && (
          <div className="space-y-3">
            {[...byDay.entries()].map(([day, list]) => (
              <div key={day}>
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-2 mb-1.5">{dayLabel(day)}</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {list.map((s) => (
                    <div key={s.functionId}
                      className={`rounded-lg border p-3 ${s.done ? "border-line bg-paper-2/40 opacity-70" : "border-line bg-white"}`}
                      style={{ borderLeft: `3px solid ${s.studioColor ?? "var(--accent)"}` }}>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-medium truncate">{s.name}</p>
                        <Badge tone={s.isMine ? "studio" : "neutral"}>{s.studioName}</Badge>
                      </div>
                      <p className="text-xs muted mt-0.5">{s.client} · {s.durationHrs}h</p>
                      {(s.assignedCrew.length > 0 || s.assignedKits.length > 0) && (
                        <p className="text-xs muted mt-1">
                          {s.assignedCrew.length > 0 && <>crew: {s.assignedCrew.join(", ")} · </>}
                          {s.assignedKits.length > 0 && <>kit: {s.assignedKits.join(", ")}</>}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {data && data.conflicts.length > 0 && (
        <Card title="Conflicts to resolve" hint="Each names the exact overlapping resource and both sessions.">
          <div className="space-y-2">
            {data.conflicts.map((c, i) => (
              <div key={i} className="rounded-lg border border-warn/40 bg-warn-soft/40 p-3 text-sm">
                <Badge tone="warn">{c.kind}</Badge>
                <p className="mt-1.5 font-medium">{c.resource}</p>
                <p className="text-xs text-ink-2 mt-1">
                  {c.sessionA.studioName}: {c.sessionA.client} · {c.sessionA.name} ({c.sessionA.date})
                  {"  ⇄  "}
                  {c.sessionB.studioName}: {c.sessionB.client} · {c.sessionB.name} ({c.sessionB.date})
                </p>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
