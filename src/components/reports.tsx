"use client";

import * as React from "react";
import { Card, Empty, Badge, Button, Money, DataTable } from "@/components/ui";
import { monthLabel } from "@/lib/format";

interface ReportRow {
  period: string;
  perStudio: Array<{ studioId: string; revenue: number; expense: number; net: number; contribution: number; cashIn: number; cashOut: number }>;
  consolidated: {
    contribution: number;
    net: number;
    overheadUnallocated: number;
    totalCashIn: number;
    totalCashOut: number;
    afterOverhead: number;
  };
}

interface ReportData {
  periodKeys: string[];
  studioNames: Array<{ id: string; name: string; color: string | null }>;
  table: ReportRow[];
  collections: Array<{ studioId: string; total: number; buckets: Array<{ label: string; paise: number }>; payables: number }>;
  forecast: Array<{ dayKey: string; committedIn: number; expectedOut: number; projected: boolean; note: string }>;
  reconcile: string[];
}

export function ReportsView() {
  const [data, setData] = React.useState<ReportData | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    fetch("/api/reports?kind=pnl&periods=6")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Reports load failed (${r.status})`))))
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  function download(kind: string) {
    window.location.href = `/api/reports?kind=${kind}&periods=6`;
  }

  if (error && !data) return <Empty title={error} body="The report did not load. Nothing is hidden — it will appear once the ledger responds." />;
  if (!data) return <div className="card p-8 text-center text-sm muted">Loading reports…</div>;

  const studioById = new Map(data.studioNames.map((s) => [s.id, s]));
  // Most recent period (last in the table) for the comparison line.
  const latest = data.table[data.table.length - 1];
  const prev = data.table[data.table.length - 2];

  return (
    <div className="space-y-4">
      <Card
        title="P&L by earning month"
        hint="Revenue is recognised as work is done, not when cash lands. Advances are shown as unearned, never as profit."
        right={
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={() => download("pnl")}>↓ P&L CSV</Button>
            <Button variant="ghost" onClick={() => download("cash")}>↓ Cash CSV</Button>
            <Button variant="ghost" onClick={() => download("journal")}>↓ Journal CSV</Button>
          </div>
        }
      >
        <DataTable head={["Period", ...data.studioNames.map((s) => s.name), "Consolidated"]}>
          {[...data.table].reverse().map((row) => {
            const byId = new Map(row.perStudio.map((s) => [s.studioId, s]));
            return (
              <tr key={row.period} className="hover:bg-paper-2/40">
                <td className="px-3 py-2.5 font-medium">{monthLabel(row.period)}</td>
                {data.studioNames.map((s) => (
                  <td key={s.id} className="px-3 py-2.5">
                    {byId.get(s.id) ? <Money paise={byId.get(s.id)!.net} tone={byId.get(s.id)!.net >= 0 ? "pos" : "neg"} full /> : <span className="text-xs muted">—</span>}
                  </td>
                ))}
                <td className="px-3 py-2.5">
                  <Money paise={row.consolidated.net} tone={row.consolidated.net >= 0 ? "pos" : "neg"} full />
                  {row.consolidated.overheadUnallocated > 0 && (
                    <p className="text-[10px] text-warn">₨{(row.consolidated.overheadUnallocated / 100).toLocaleString("en-PK")} overhead unallocated</p>
                  )}
                </td>
              </tr>
            );
          })}
        </DataTable>
      </Card>

      {/* Period comparison — plain language */}
      {latest && prev && (
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="card p-4 text-sm">
            <p className="text-xs muted mb-1">Net vs last month</p>
            <Money paise={latest.consolidated.net - prev.consolidated.net} tone={latest.consolidated.net - prev.consolidated.net >= 0 ? "pos" : "neg"} full />
            <p className="text-xs muted mt-1">{monthLabel(prev.period)} → {monthLabel(latest.period)}</p>
          </div>
          <div className="card p-4 text-sm">
            <p className="text-xs muted mb-1">Cash in this month</p>
            <Money paise={latest.consolidated.totalCashIn} full />
            <p className="text-xs muted mt-1">by transaction date</p>
          </div>
          <div className="card p-4 text-sm">
            <p className="text-xs muted mb-1">Still owed to clients</p>
            <Money paise={data.collections.reduce((a, c) => a + c.total, 0)} tone="warn" full />
            <p className="text-xs muted mt-1">across my studios, by age in Finance</p>
          </div>
        </div>
      )}

      {/* Collections + payables */}
      <Card title="What still moves money" hint="Receivables by age on the left; what I owe on the right. Settling a payable never changes the profit — only when cash moves.">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <p className="text-xs font-medium text-ink-2 mb-2">Client receivables by age</p>
            <div className="space-y-2">
              {data.collections.map((c) => {
                const s = studioById.get(c.studioId);
                return (
                  <div key={c.studioId} className="flex items-center justify-between text-sm">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: s?.color ?? "var(--accent)" }} />
                      {s?.name ?? c.studioId}
                    </span>
                    <span className="flex items-center gap-2">
                      <Money paise={c.total} tone={c.total > 0 ? "warn" : "neutral"} full />
                      <Badge tone="neutral">{c.buckets.find((b) => b.paise > 0 && b.label !== "current")?.label ?? "on time"}</Badge>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
          <div>
            <p className="text-xs font-medium text-ink-2 mb-2">I owe (crew / suppliers)</p>
            <div className="space-y-2">
              {data.collections.map((c) => {
                const s = studioById.get(c.studioId);
                return (
                  <div key={c.studioId} className="flex items-center justify-between text-sm">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: s?.color ?? "var(--accent)" }} />
                      {s?.name ?? c.studioId}
                    </span>
                    <Money paise={c.payables} tone={c.payables > 0 ? "neg" : "neutral"} full />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </Card>

      {/* Upcoming cash — projected, clearly labelled */}
      <Card title="Next 30 days — cash forecast" hint="Projected from contracted work and open payables. This is an estimate, never actuals.">
        {data.forecast.every((f) => f.committedIn === 0 && f.expectedOut === 0) ? (
          <Empty title="No upcoming cash projected" body="Once bookings with dates and open payables exist, the forecast shows up here." />
        ) : (
          <DataTable head={["Day", "Committed in", "Expected out", "Basis"]}>
            {data.forecast
              .filter((f) => f.committedIn > 0 || f.expectedOut > 0)
              .map((f) => (
                <tr key={f.dayKey}>
                  <td className="px-3 py-2">{monthLabel(f.dayKey.slice(0, 7)).split(" ")[0]} {f.dayKey.slice(8)}</td>
                  <td className="px-3 py-2 text-right"><Money paise={f.committedIn} tone="pos" /></td>
                  <td className="px-3 py-2 text-right"><Money paise={f.expectedOut} tone="neg" /></td>
                  <td className="px-3 py-2"><Badge tone="warn">projected</Badge></td>
                </tr>
              ))}
          </DataTable>
        )}
      </Card>

      {/* Ledger integrity */}
      <div className={`card p-3 text-sm ${data.reconcile.length === 0 ? "bg-pos-soft/50 border-pos/30" : "bg-neg-soft/50 border-neg/40"}`}>
        {data.reconcile.length === 0
          ? <p className="text-pos">✓ Ledger verifies to zero — every report above is traceable to the journal.</p>
          : <p className="text-neg">Ledger imbalance: {data.reconcile.join("; ")}</p>}
      </div>
    </div>
  );
}
