/**
 * FinanceService — the "strongest part" view. Composes the ledger and the
 * reporting service into one reconciled snapshot the /finance screen shows.
 *
 * Everything is ledger-sourced (the single source of truth), so the tiles,
 * the P&L, the cash flow and the reconciliation check all agree by
 * construction. `reconcile()` is surfaced on the page so the owner can see
 * the ledger verifies to zero at a glance (brief: "verify the ledger
 * balances", "make every figure traceable").
 *
 * Basis, stated on the page: P&L by earning month, cash by transaction
 * month; projected figures are kept separate from actuals.
 */
import { getFinanceStore } from "@/services/finance-store";
import {
  studioPeriodReport,
  portfolioReport,
  receivablesAging,
  payablesTotal,
} from "@/services/reporting-service";
import { financialScope, listStudios } from "@/services/studio-service";

export interface FinanceSnapshot {
  periodKey: string;
  /** active is-mine studios that roll into the owner's totals */
  scope: string[];
  studios: Array<{
    id: string;
    name: string;
    color: string | null;
    // balance-sheet positions (as of now)
    cashInTill: number;
    cashInTransit: number;
    collectible: number;
    owe: number;
    unearnedOnHand: number;
    // this period
    revenue: number;
    expense: number;
    net: number;
    contribution: number;
    cashIn: number;
    cashOut: number;
    aging: { label: string; paise: number }[];
  }>;
  consolidated: {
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
    overheadUnallocated: number;
  };
  /** empty = the ledger verifies to zero across every scope */
  reconcile: string[];
  /** recent journal activity across the scope + portfolio */
  journal: Array<{
    at: string;
    scope: string;
    description: string;
    paise: number | null;
  }>;
}

/**
 * Classify a studio's trial balance into the headline tiles. Positions are
 * read from account NATURE (the ledger already applies the sign convention),
 * so "cash in till" is a plain asset balance and "owe" is the sum of
 * liability balances — no independent editable totals to drift.
 */
function studioPositions(studioId: string): {
  cashInTill: number;
  cashInTransit: number;
  collectible: number;
  owe: number;
  unearnedOnHand: number;
} {
  const { ledger } = getFinanceStore();
  const trial = ledger.trialBalance(studioId);
  let cashInTill = 0;
  let cashInTransit = 0;
  let collectible = 0;
  let owe = 0;
  let unearnedOnHand = 0;
  for (const [acc, bal] of Object.entries(trial)) {
    switch (acc) {
      case `${studioId}:cash`:
        if (bal > 0) cashInTill += bal;
        break;
      case `${studioId}:cash_in_transit`:
        cashInTransit += bal;
        break;
      default:
        if (acc.endsWith(":receivable") || acc === `${studioId}:client_receivable`) {
          if (bal > 0) collectible += bal;
        } else if (acc.endsWith(":unearned") || acc === `${studioId}:unearned_revenue`) {
          if (bal < 0) unearnedOnHand += -bal;
        } else if (
          acc.endsWith("_payable") ||
          acc === `${studioId}:operator_payable` ||
          acc === `${studioId}:supplier_payable` ||
          acc === `${studioId}:refund_payable` ||
          acc === `${studioId}:advances_paid`
        ) {
          // liabilities + paid-advances we owe back: negative balance → we owe.
          if (bal < 0) owe += -bal;
        }
    }
  }
  return { cashInTill, cashInTransit, collectible, owe, unearnedOnHand };
}

export function financeSnapshot(periodKey: string): FinanceSnapshot {
  const scope = financialScope();
  const active = listStudios(false).filter((s) => s.isMine);
  const { ledger } = getFinanceStore();

  const studios = scope.map((id) => {
    const rep = studioPeriodReport(id, periodKey);
    const pos = studioPositions(id);
    const aging = receivablesAging(id).buckets;
    const s = active.find((x) => x.id === id);
    return {
      id,
      name: s?.name ?? id,
      color: s?.color ?? null,
      ...pos,
      revenue: rep.revenue,
      expense: rep.expense,
      net: rep.net,
      contribution: rep.contribution,
      cashIn: rep.cashIn,
      cashOut: rep.cashOut,
      aging,
    };
  });

  const consolidated = {
    cashInTill: 0,
    cashInTransit: 0,
    collectible: 0,
    owe: 0,
    unearnedOnHand: 0,
    revenue: 0,
    expense: 0,
    net: 0,
    contribution: 0,
    cashIn: 0,
    cashOut: 0,
    overheadUnallocated: 0,
  };
  for (const s of studios) {
    consolidated.cashInTill += s.cashInTill;
    consolidated.cashInTransit += s.cashInTransit;
    consolidated.collectible += s.collectible;
    consolidated.owe += s.owe;
    consolidated.unearnedOnHand += s.unearnedOnHand;
    consolidated.revenue += s.revenue;
    consolidated.expense += s.expense;
    consolidated.net += s.net;
    consolidated.contribution += s.contribution;
    consolidated.cashIn += s.cashIn;
    consolidated.cashOut += s.cashOut;
  }
  // The unallocated overhead pool is a portfolio-scope figure: it must
  // reconcile to zero when allocated, and stay visible when it hasn't.
  const portfolio = portfolioReport(scope, periodKey);
  consolidated.overheadUnallocated = portfolio.consolidated.overheadUnallocated;

  const reconcile = ledger.reconcile();

  // Recent journal: every entry in the scope + portfolio, newest first.
  const seen = new Set<string>();
  const journal: FinanceSnapshot["journal"] = [];
  for (const id of [...scope, "portfolio"]) {
    for (const e of ledger.entriesInScope(id)) {
      if (seen.has(e.key)) continue;
      seen.add(e.key);
      journal.push({
        at: e.postedAt,
        scope: e.scope,
        description: e.description,
        // the cash movement, if any — null for non-cash entries (keeps the
        // line qualitative; the ledger view is the detail).
        paise: e.postings.reduce((s, p) => s + p.paise, 0) === 0 ? null : e.postings.find((p) => p.account.endsWith(":cash") || p.account.endsWith(":cash_in_transit"))?.paise ?? null,
      });
    }
  }
  journal.sort((a, b) => b.at.localeCompare(a.at));

  return { periodKey, scope, studios, consolidated, reconcile: reconcile, journal: journal.slice(0, 20) };
}
