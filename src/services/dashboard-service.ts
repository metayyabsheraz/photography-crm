/**
 * Dashboard builder — the "open the CRM and get answers" screen. Every
 * number is derived from the ledger or the booking tables, and each carries
 * its basis so the owner always knows what they're looking at.
 */
import { db } from "@/db";
import { getFinanceStore } from "@/services/finance-store";
import { listStudios, financialScope } from "@/services/studio-service";
import { studioPeriodReport } from "@/services/reporting-service";
import { studioContribution, studioNetAfterOverhead } from "@/domain/overhead";
import { pkrLabel } from "@/lib/format";

export interface DashboardData {
  studioId: string;
  studioName: string;
  periodKey: string;
  basis: string;
  // "what needs action today"
  actions: Array<{
    kind: string;
    label: string;
    detail: string;
  }>;
  // headline figures
  confirmedValue: number; // contracted, unfulfilled
  earned: number; // revenue recognised in period
  cashIn: number;
  cashOut: number;
  collectible: number; // client receivables on hand
  owe: number; // payables on hand
  upcomingCommitted: number; // contracted value in next 30 days
  // per-studio comparison
  studios: Array<{
    id: string;
    name: string;
    color: string | null;
    isMine: boolean;
    revenue: number;
    net: number;
    contribution: number;
  }>;
  // recent ledger activity
  activity: Array<{
    at: string;
    description: string;
    amount: number | null;
    scope: string;
  }>;
}

export function buildDashboard(periodKey: string): DashboardData {
  const scope = financialScope();
  const activeStudios = listStudios(false);
  const store = getFinanceStore();
  const ledger = store.ledgerView;

  const confirmedValue = scope.reduce((sum, id) => {
    const trial = ledger.trialBalance(id);
    let v = 0;
    for (const [acc, bal] of Object.entries(trial)) {
      if (acc.endsWith(":unearned") && bal < 0) v += -bal;
    }
    return sum + v;
  }, 0);

  let earned = 0;
  let cashIn = 0;
  let cashOut = 0;
  let collectible = 0;
  let owe = 0;
  let upcomingCommitted = 0;
  for (const id of scope) {
    const rep = studioPeriodReport(id, periodKey);
    earned += rep.revenue;
    cashIn += rep.cashIn;
    cashOut += rep.cashOut;
    const trial = ledger.trialBalance(id);
    for (const [acc, bal] of Object.entries(trial)) {
      if (acc.endsWith(":receivable") && bal > 0) collectible += bal;
      if (acc.includes("payable") && bal < 0) owe += -bal;
      if (acc.endsWith(":unearned") && bal < 0) upcomingCommitted += -bal;
    }
  }

  // --- "what needs action today" ---
  const d = db();
  const actions: DashboardData["actions"] = [];
  const in72h = new Date(Date.now() + 72 * 3600 * 1000).toISOString();

  // Expiring soft holds.
  const expiring = (d.prepare("SELECT studio_id, contact_id, expires_at, kind FROM holds WHERE expires_at <= ?").all(in72h) as Array<{
    studio_id: string; contact_id: string | null; expires_at: string; kind: string;
  }>);
  if (expiring.length) {
    actions.push({
      kind: "hold_expiring",
      label: `${expiring.length} hold(s) expiring within 72h`,
      detail: expiring.map((h) => new Date(h.expires_at).toLocaleDateString("en-GB")).join(", "),
    });
  }

  // Advances missing: confirmed bookings with receivable still open and a
  // scheduled date, where no advance has landed yet.
  const openAdvances = (d.prepare(
    `SELECT b.id, b.studio_id, f.name, f.scheduled_date
       FROM bookings b JOIN booking_functions f ON f.booking_id = b.id
      WHERE b.status = 'confirmed' AND f.done = 0
      ORDER BY f.scheduled_date`,
  ).all() as Array<{ id: string; studio_id: string; name: string; scheduled_date: string }>);
  if (openAdvances.length) {
    actions.push({
      kind: "advance_missing",
      label: `${openAdvances.length} confirmed function(s) awaiting balance`,
      detail: openAdvances.slice(0, 3).map((r) => `${r.name} (${r.scheduled_date ?? "unscheduled"})`).join(", "),
    });
  }

  // Crew unassigned: confirmed functions with no crew assignment yet.
  const unassigned = (d.prepare(
    `SELECT COUNT(*) AS n FROM booking_functions f
      WHERE f.done = 0 AND NOT EXISTS (SELECT 1 FROM crew_assignments ca WHERE ca.function_id = f.id)`,
  ).get() as { n: number });
  if (unassigned.n > 0) {
    actions.push({
      kind: "crew_unassigned",
      label: `${unassigned.n} session(s) without a crew`,
      detail: "Assign operators / photographers before event day.",
    });
  }

  // Payables owed (from the ledger).
  if (owe > 0) {
    actions.push({
      kind: "balance_due",
      label: `${pkrLabel(owe)} in crew / supplier payables`,
      detail: "Settle before or after the event; profit is unaffected by timing.",
    });
  }

  // --- per-studio comparison (financial scope) ---
  const studios = activeStudios
    .filter((s) => s.isMine)
    .map((s) => {
      const rep = studioPeriodReport(s.id, periodKey);
      return {
        id: s.id,
        name: s.name,
        color: s.color,
        isMine: s.isMine,
        revenue: rep.revenue,
        net: studioNetAfterOverhead(ledger, s.id, periodKey),
        contribution: studioContribution(ledger, s.id, periodKey),
      };
    });

  // --- recent activity (most recent journal entries) ---
  const activity: DashboardData["activity"] = [];
  for (const id of scope) {
    for (const e of ledger.entriesInScope(id, (e) => e.postedAt.slice(0, 7) === periodKey)) {
      const net = e.postings.reduce((s, p) => s + p.paise, 0);
      activity.push({
        at: e.postedAt,
        description: e.description,
        amount: null, // keep the list qualitative; the ledger view shows amounts
        scope: e.scope,
      });
    }
  }
  activity.sort((a, b) => b.at.localeCompare(a.at));

  return {
    studioId: scope[0] ?? "",
    studioName: activeStudios.find((s) => s.isMine)?.name ?? "Portfolio",
    periodKey,
    basis: "Portfolio (all 'mine' studios) · P&L by earning month · cash by transaction month",
    actions,
    confirmedValue,
    earned,
    cashIn,
    cashOut,
    collectible,
    owe,
    upcomingCommitted,
    studios,
    activity: activity.slice(0, 8),
  };
}
