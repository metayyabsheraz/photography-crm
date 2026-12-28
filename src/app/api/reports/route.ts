import { NextResponse } from "next/server";
import { getFinanceStore } from "@/services/finance-store";
import {
  studioPeriodReport,
  portfolioReport,
  receivablesAging,
  payablesTotal,
  upcomingCash,
} from "@/services/reporting-service";
import { financialScope, listStudios } from "@/services/studio-service";
import { currentPeriodKey } from "@/lib/format";

/**
 * GET /api/reports?periods=6&kind=pnl|cash|journal|export
 *
 * The management-reporting screen, driven by the SAME domain the documents,
 * dashboards, imports and reconciliation use (brief: "one tested domain
 * shared by …"). Every figure is ledger-sourced; projected cash forecast is
 * kept separate from actuals and labelled as such.
 *
 * `kind=export` returns a CSV download (spreadsheet-friendly) of the
 * requested report; default JSON is for the page.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const kind = (searchParams.get("kind") ?? "pnl") as "pnl" | "cash" | "journal" | "export";
  const periodCount = Math.min(Math.max(parseInt(searchParams.get("periods") ?? "6", 10) || 6, 1), 24);

  const scope = financialScope();
  const studios = listStudios(false).filter((s) => s.isMine && scope.includes(s.id));
  const nowKey = currentPeriodKey();

  // Build the period table (most recent periodCount periods, oldest → newest
  // so it reads left-to-right like a spreadsheet).
  const periodKeys: string[] = [];
  for (let i = periodCount - 1; i >= 0; i--) {
    // Asia/Karachi current period, shifted back i months.
    const d = new Date();
    d.setUTCMonth(d.getUTCMonth() - i);
    periodKeys.push(new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", timeZone: "Asia/Karachi" }).format(d));
  }

  const table = periodKeys.map((pk) => {
    const per = scope.map((id) => studioPeriodReport(id, pk));
    const portfolio = portfolioReport(scope, pk);
    return {
      period: pk,
      perStudio: per.map((r) => ({
        studioId: r.studioId,
        revenue: r.revenue,
        expense: r.expense,
        net: r.net,
        contribution: r.contribution,
        cashIn: r.cashIn,
        cashOut: r.cashOut,
      })),
      consolidated: portfolio.consolidated,
      unallocatedOverhead: portfolio.consolidated.overheadUnallocated,
    };
  });

  // Collections + payables aging (the "what still moves money" side).
  const collections = scope.map((id) => ({
    studioId: id,
    total: receivablesAging(id).total,
    buckets: receivablesAging(id).buckets,
    payables: payablesTotal(id),
  }));

  // Upcoming cash (PROJECTED — never mixed with actuals).
  const forecast = upcomingCash(scope, 30);

  const body = {
    asOf: new Date().toISOString(),
    periodKeys,
    scope,
    studioNames: studios.map((s) => ({ id: s.id, name: s.name, color: s.color })),
    table,
    collections,
    forecast: forecast.map((f) => ({ ...f, note: "projected, not actual" })),
    reconcile: getFinanceStore().ledgerView.reconcile(),
  };

  if (kind === "export") {
    const csv = toCsv(kind, body);
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="shutter-${kind}-${nowKey}.csv"`,
      },
    });
  }

  return NextResponse.json(body);
}

/* ---------------- CSV export (spreadsheet import-friendly) ----------- */

function toCsv(kind: string, b: any): string {
  const esc = (v: unknown) => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows: string[] = [];
  if (kind === "journal") {
    const { ledger } = getFinanceStore();
    // Gather via the public scoped accessor (the ledger keeps its entry
    // list private; scopes are the supported read surface).
    const scopes = ["portfolio", ...financialScope()];
    const entries = scopes.flatMap((s) => ledger.entriesInScope(s));
    const seen = new Set<string>();
    entries.sort((a, c) => a.postedAt.localeCompare(c.postedAt));
    rows.push("scope,date,description,entry_key,cash_movement_paisa");
    for (const e of entries) {
      if (seen.has(e.key)) continue;
      seen.add(e.key);
      const cash = e.postings.find((p) => p.account.endsWith(":cash") || p.account.endsWith(":cash_in_transit"));
      rows.push([e.scope, e.postedAt.slice(0, 10), e.description, e.key, cash ? cash.paise : ""].map(esc).join(","));
    }
    return rows.join("\n");
  }
  if (kind === "cash") {
    rows.push("period,studio,revenue,expense,net,contribution,cash_in,cash_out");
    for (const t of b.table) {
      for (const s of t.perStudio) {
        rows.push([t.period, s.studioId, s.revenue / 100, s.expense / 100, s.net / 100, s.contribution / 100, s.cashIn / 100, s.cashOut / 100].join(","));
      }
      const c = t.consolidated;
      rows.push([t.period, "consolidated", "", "", c.net / 100, c.contribution / 100, c.totalCashIn / 100, c.totalCashOut / 100, `(unallocated overhead ${c.overheadUnallocated / 100})`].join(","));
    }
    return rows.join("\n");
  }
  // default: pnl
  rows.push("period,studio,revenue,expense,net,contribution");
  for (const t of b.table) {
    for (const s of t.perStudio) rows.push([t.period, s.studioId, s.revenue / 100, s.expense / 100, s.net / 100, s.contribution / 100].join(","));
    const c = t.consolidated;
    rows.push([t.period, "consolidated", c.contribution / 100, "", c.net / 100, c.contribution / 100].join(","));
  }
  return rows.join("\n");
}
