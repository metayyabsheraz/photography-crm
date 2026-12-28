"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { Card, StatTile, Empty, Badge, Button, Money, DataTable } from "@/components/ui";
import { monthLabel, periodsAgo, currentPeriodKey, dateTimeLabel } from "@/lib/format";

interface StudioFinance {
  id: string;
  name: string;
  color: string | null;
  cashInTill: number;
  cashInTransit: number;
  collectible: number;
  owe: number;
  unearnedOnHand: number;
  revenue: number;
  expense: number;
  net: number;
  contribution: number;
  cashIn: number;
  cashOut: number;
  aging: Array<{ label: string; paise: number }>;
}

interface FinanceSnapshot {
  periodKey: string;
  studios: StudioFinance[];
  consolidated: Omit<StudioFinance, "id" | "name" | "color" | "aging"> & { overheadUnallocated: number };
  reconcile: string[];
  journal: Array<{ at: string; scope: string; description: string; paise: number | null }>;
}

export function FinanceView() {
  const sp = useSearchParams();
  const studioFilter = sp.get("studio") ?? undefined;
  const [period, setPeriod] = React.useState(sp.get("period") ?? currentPeriodKey());
  const [data, setData] = React.useState<FinanceSnapshot | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const q = new URLSearchParams();
    if (studioFilter) q.set("studio", studioFilter);
    q.set("period", period);
    fetch(`/api/finance?${q}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Finance load failed (${r.status})`))))
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError((e as Error).message));
  }, [period, studioFilter]);

  function shift(n: number) {
    setPeriod(periodsAgo(-n));
  }

  if (error && !data) return <Empty title={error} body="The ledger did not load. Nothing is hidden — the numbers will appear once it does." />;
  if (!data) return <div className="card p-8 text-center text-sm muted">Loading finance…</div>;

  const c = data.consolidated;
  const clean = data.reconcile.length === 0;

  return (
    <div className="space-y-4">
      {/* Basis + period */}
      <Card
        title="Reporting basis"
        hint="P&L by earning month · cash by transaction month · advances kept visible, never earned early"
        right={
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={() => shift(1)}>← {monthLabel(periodsAgo(1))}</Button>
            <Badge tone="accent">{monthLabel(period)}</Badge>
            <Button variant="ghost" onClick={() => shift(-1)}>{monthLabel(periodsAgo(-1))} →</Button>
          </div>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile label="Cash in till" money value={<Money paise={c.cashInTill} full />} sub="across my studios" />
          <StatTile label="With operators" money value={<Money paise={c.cashInTransit} full />} sub="collected, not yet handed over" tone={c.cashInTransit > 0 ? "warn" : "neutral"} />
          <StatTile label="Clients still owe" money value={<Money paise={c.collectible} full />} sub="receivables, ledger-truthful" tone={c.collectible > 0 ? "warn" : "neutral"} />
          <StatTile label="I owe (crew/suppliers)" money value={<Money paise={c.owe} full />} sub="settling never changes profit" tone={c.owe > 0 ? "neg" : "neutral"} />
        </div>
      </Card>

      {/* Ledger integrity — the brief's "verify the ledger balances" */}
      <div className={`card p-3 text-sm ${clean ? "bg-pos-soft/50 border-pos/30" : "bg-neg-soft/50 border-neg/40"}`}>
        {clean ? (
          <p className="text-pos">✓ Ledger reconciles to zero across every studio and the portfolio.</p>
        ) : (
          <div className="text-neg">
            <p className="font-medium">Ledger imbalance detected — {data.reconcile.length} problem(s):</p>
            <ul className="mt-1 list-disc pl-5 text-xs">{data.reconcile.map((p, i) => <li key={i}>{p}</li>)}</ul>
          </div>
        )}
      </div>

      {/* This period, consolidated */}
      <Card title={monthLabel(period)} hint="All my studios, consolidated. Overhead that is still unallocated is shown on its own line, never absorbed silently.">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile label="Earned revenue" money value={<Money paise={c.revenue} full />} sub="recognised as work is done" />
          <StatTile label="Expenses" money value={<Money paise={c.expense} full />} />
          <StatTile label="Net (P&L)" money value={<Money paise={c.net} full />} tone={c.net >= 0 ? "pos" : "neg"} />
          <StatTile
            label="After overhead"
            money
            value={<Money paise={c.contribution} full />}
            sub={c.overheadUnallocated > 0 ? `₨${(c.overheadUnallocated / 100).toLocaleString("en-PK")} still unallocated` : "overhead fully allocated"}
            tone={c.contribution >= 0 ? "pos" : "neg"}
          />
        </div>
      </Card>

      {/* Per-studio */}
      <div className="grid gap-4 lg:grid-cols-2">
        {data.studios.map((s) => (
          <Card
            key={s.id}
            title={
              <span className="flex items-center gap-2">
                <span className="h-3 w-3 rounded-full" style={{ background: s.color ?? "var(--accent)" }} />
                {s.name}
              </span>
            }
            hint="Unearned advances are shown, not earned. A paid booking can still owe work; a delivered one can still owe money."
          >
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
              <dt className="muted">Cash in till</dt><dd className="text-right"><Money paise={s.cashInTill} /></dd>
              <dt className="muted">With operators</dt><dd className="text-right"><Money paise={s.cashInTransit} /></dd>
              <dt className="muted">Unearned on hand</dt><dd className="text-right"><Money paise={s.unearnedOnHand} /></dd>
              <dt className="muted">Clients owe me</dt><dd className="text-right"><Money paise={s.collectible} /></dd>
              <dt className="muted">I owe</dt><dd className="text-right"><Money paise={s.owe} /></dd>
              <dt className="muted">Net this month</dt><dd className="text-right"><Money paise={s.net} full tone={s.net >= 0 ? "pos" : "neg"} /></dd>
            </dl>

            {s.aging.some((b) => b.paise > 0) && (
              <div className="mt-3">
                <p className="text-xs font-medium text-ink-2 mb-1">Receivables by age</p>
                <div className="flex flex-wrap gap-1.5">
                  {s.aging.filter((b) => b.paise > 0).map((b) => (
                    <Badge key={b.label} tone={b.label === "current" ? "neutral" : "warn"}>
                      {b.label}: <Money paise={b.paise} />
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </Card>
        ))}
      </div>

      {/* Journal — the audit trail every figure is traceable to */}
      <Card title="Recent journal entries" hint="Every money figure on this page traces back to one of these. A correction is a linked reversal, never an edit.">
        {data.journal.length === 0 ? (
          <Empty title="No journal entries yet" body="Record a booking, a payment or a cost and it lands here with a stable idempotency key." />
        ) : (
          <DataTable head={["When", "Scope", "Description", "Cash moved"]}>
            {data.journal.map((j, i) => (
              <tr key={i}>
                <td className="px-3 py-2 whitespace-nowrap text-xs muted">{dateTimeLabel(j.at)}</td>
                <td className="px-3 py-2"><Badge tone="neutral">{j.scope}</Badge></td>
                <td className="px-3 py-2">{j.description}</td>
                <td className="px-3 py-2 text-right">{j.paise != null ? <Money paise={j.paise} tone={j.paise > 0 ? "pos" : "neg"} /> : <span className="text-xs muted">—</span>}</td>
              </tr>
            ))}
          </DataTable>
        )}
      </Card>
    </div>
  );
}
