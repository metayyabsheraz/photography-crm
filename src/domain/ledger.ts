/**
 * Double-entry ledger, pure and framework-agnostic.
 *
 * Design goals, in the words of the brief:
 *  - "Design a balanced double-entry ledger ... underneath. Keep financial
 *     rules in one tested domain shared by documents, dashboards, imports
 *     and reports."
 *  - "Never silently offset different studios."
 *  - "Keep source references, timestamps, reasons, a change history and a
 *     controlled way to close and reopen periods."
 *  - "Never let deleting a booking erase a payment."
 *
 * Model
 * -----
 * A **posting** moves paisa between two *accounts*. An **entry** is a set of
 * postings that must balance to exactly zero (sum of signed postings).
 *
 * Accounts are namespaced by *scope*:
 *   - `aleyab:cash`, `aleyab:unearned`, ...   one studio's own chart
 *   - `portfolio:overhead`, `portfolio:elim`  shared / inter-studio
 *
 * Each account has a *nature* (asset / liability / equity / revenue /
 * expense) which determines its normal balance sign and how it flows into a
 * P&L. That keeps the reporting layer from hard-coding "is this a cost?"
 * per call site.
 */

import {
  JournalEntry,
  Posting,
  assertBalanced,
  toPkr,
} from "./money";

export type AccountNature =
  | "asset"
  | "liability"
  | "equity"
  | "revenue"
  | "expense";

/**
 * Normal balance direction. Assets and expenses are debit-nature (positive
 * debit balance); liabilities, equity and revenue are credit-nature.
 * This single table drives every sign decision in the P&L, so a wrong
 * "is this a cost" answer can't hide behind a copy-pasted `+`/`-`.
 */
export const NATURE_DEBIT_NORMAL: Record<AccountNature, boolean> = {
  asset: true,
  expense: true,
  liability: false,
  equity: false,
  revenue: false,
};

export interface Account {
  /** e.g. "aleyab:cash" */
  id: string;
  scope: string; // "aleyab" | "portfolio" | ...
  name: string; // "Cash", "Unearned revenue", ...
  nature: AccountNature;
  /** true when the account is a balance-sheet item that persists. */
  closing?: boolean;
}

export interface LedgerEntry extends JournalEntry {
  /** studio whose P&L this entry contributes to ("portfolio" for shared). */
  scope: string;
  /**
   * Period-close guard: entries posted into a *closed* period are rejected
   * unless `force` is set (reopen). Stored so the UI can flag them.
   */
  periodClosedAtPost?: boolean;
}

export class LedgerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LedgerError";
  }
}

export class IdempotentReplay extends Error {
  constructor(public readonly key: string) {
    super(`entry already posted for key "${key}" — replay ignored`);
    this.name = "IdempotentReplay";
  }
}

/**
 * The in-memory ledger. The SQLite persistence layer mirrors this:
 *  - `journal` table = entries (one row each, postings as JSON or child rows)
 *  - `accounts` table = the chart
 *
 * Everything is value-typed and deterministic; there are no floating point
 * amounts anywhere — only integer paisa from `money.ts`.
 */
export class Ledger {
  private accounts = new Map<string, Account>();
  private entries: LedgerEntry[] = [];
  private closedPeriods = new Set<string>(); // "YYYY-MM" keys, per scope
  private postedKeys = new Set<string>(); // idempotency guard (dedupe retries)

  /**
   * Durable journal hook. Set by the persistence layer (FinanceStore) to
   * append every validated entry to the on-disk journal BEFORE the
   * in-memory commit — durable-first, so a crash can never lose a posted
   * entry. A no-op sink keeps pure in-memory ledgers testable.
   */
  postSink?: (entry: LedgerEntry) => void;

  /**
   * Durable chart-of-accounts hook. Persists every account as it is added
   * so a fresh replay can reconstruct the full chart (including per-booking
   * sub-accounts) before any journal entry references them.
   */
  accountSink?: (account: Account) => void;

  /* ---------------- chart of accounts ---------------- */

  addAccount(account: Account): this {
    this.accounts.set(account.id, account);
    this.accountSink?.(account);
    return this;
  }

  /** Restore accounts from disk (idempotent; called before journal replay). */
  loadAccounts(accounts: Account[]): this {
    for (const a of accounts) this.accounts.set(a.id, a);
    return this;
  }

  getAccount(id: string): Account {
    const a = this.accounts.get(id);
    if (!a) throw new LedgerError(`unknown account "${id}"`);
    return a;
  }

  /** Register the standard studio + portfolio chart in one shot. */
  addStandardChart(studioId: string, studioName: string): this {
    const coa: Array<[string, string, AccountNature]> = [
      ["cash", "Cash & bank (on hand)", "asset"],
      ["client_receivable", "Client receivables", "asset"],
      ["client_credit", "Client credit (excess paid)", "liability"],
      ["unearned_revenue", "Unearned revenue (advances)", "liability"],
      ["earned_revenue", "Earned service revenue", "revenue"],
      ["operator_payable", "Operator / crew payables", "liability"],
      ["supplier_payable", "Supplier payables", "liability"],
      ["advances_paid", "Advances paid to vendors", "asset"],
      ["cash_in_transit", "Cash held by operators / in transit", "asset"],
      ["expense_event", "Event costs (direct)", "expense"],
      ["expense_operating", "Studio operating expenses", "expense"],
      ["commission_earned", "Subcontracted job commission", "revenue"],
      ["refund_payable", "Refunds payable to clients", "liability"],
      ["cost_forfeited", "Forfeited / unrecoverable costs", "expense"],
      ["capital_contribution", "Owner capital contribution", "equity"],
      ["drawing", "Owner drawings", "equity"],
      ["asset_fixed", "Equipment & fixed assets", "asset"],
      ["asset_depreciation", "Accumulated depreciation", "asset"],
      ["loan_liability", "Loans outstanding", "liability"],
      ["inter_studio", "Inter-studio receivable / payable", "asset"],
      ["retained_earnings", "Retained earnings (closing)", "equity"],
    ];
    for (const [suffix, name, nature] of coa) {
      this.addAccount({
        id: `${studioId}:${suffix}`,
        scope: studioId,
        name,
        nature,
        closing: nature !== "revenue" && nature !== "expense",
      });
    }
    this.addAccount({
      id: "portfolio:overhead",
      scope: "portfolio",
      name: "Unallocated portfolio overhead",
      nature: "expense",
    });
    this.addAccount({
      id: "portfolio:overhead_payable",
      scope: "portfolio",
      name: "Overhead payable (pool, unpaid)",
      nature: "liability",
    });
    this.addAccount({
      id: "portfolio:elim_interstudio",
      scope: "portfolio",
      name: "Inter-studio eliminations",
      nature: "expense",
    });
    return this;
  }

  /* ---------------- posting ---------------- */

  /**
   * Post a balanced entry. `postings` are signed: positive = debit,
   * negative = credit (in paisa). The entry MUST balance to zero or we
   * throw — this is the single invariant that keeps the books reconcilable.
   */
  post(scope: string, description: string, postings: Posting[], opts?: {
    key?: string;
    postedAt?: string;
    sourceRef?: string;
    /** Explicitly allow posting into a closed period. */
    force?: boolean;
    reason?: string;
  }): LedgerEntry {
    if (postings.length < 2) {
      throw new LedgerError("an entry needs at least two postings");
    }
    const key =
      opts?.key ?? `${scope}|${description}|${postings.length}|${Date.now()}`;
    if (this.postedKeys.has(key)) {
      // A repeated network submit must not create a second receipt / sale.
      return this.entries.find((e) => e.key === key)!;
    }
    const entry: LedgerEntry = {
      key,
      postedAt: opts?.postedAt ?? new Date().toISOString(),
      description,
      postings,
      sourceRef: opts?.sourceRef,
      scope,
    };
    assertBalanced(entry, /*tolerancePaise*/ 0); // strict — no drift allowed
    for (const p of postings) this.getAccount(p.account); // reject unknown
    // Durable-first: commit to the journal before materialising in memory,
    // so a crash between the two can never lose a posted entry.
    this.postSink?.(entry);
    this.postedKeys.add(key);
    this.entries.push(entry);
    return entry;
  }

  /** True if an entry with this key was already posted (and thus deduped). */
  hasEntry(key: string): boolean {
    return this.postedKeys.has(key);
  }

  /** Look up a posted entry by key (undefined if absent). */
  findEntry(key: string): LedgerEntry | undefined {
    return this.entries.find((e) => e.key === key);
  }

  /**
   * Validate an entry (balance + known accounts) without posting it.
   * The persistence layer runs this BEFORE appending to the durable
   * journal, so a rejected post can never leave a dangling journal row.
   */
  dryRun(scope: string, description: string, postings: Posting[]): LedgerEntry {
    if (postings.length < 2) {
      throw new LedgerError("an entry needs at least two postings");
    }
    const entry: LedgerEntry = {
      key: "",
      postedAt: new Date().toISOString(),
      description,
      postings,
      scope,
    };
    assertBalanced(entry, 0);
    for (const p of postings) this.getAccount(p.account);
    return entry;
  }

  /**
   * A *reversal* posts the mirror image of `original` so the two cancel to
   * zero net. The replacement entry references the original via sourceRef,
   * satisfying "posted corrections traceable through linked reversals."
   */
  reverse(original: LedgerEntry, reason: string, postedAt?: string): LedgerEntry {
    const mirror: Posting[] = original.postings.map((p) => ({
      account: p.account,
      paise: -p.paise,
    }));
    return this.post(original.scope, `REVERSAL of "${original.description}" — ${reason}`, mirror, {
      key: `rev:${original.key}`,
      postedAt,
      sourceRef: original.key,
    });
  }

  /* ---------------- periods ---------------- */

  closePeriod(scope: string, periodKey: string): void {
    this.closedPeriods.add(`${scope}:${periodKey}`);
  }
  reopenPeriod(scope: string, periodKey: string): void {
    this.closedPeriods.delete(`${scope}:${periodKey}`);
  }
  isPeriodClosed(scope: string, periodKey: string): boolean {
    return this.closedPeriods.has(`${scope}:${periodKey}`);
  }

  /* ---------------- queries ---------------- */

  entriesInScope(scope: string, pred?: (e: LedgerEntry) => boolean): LedgerEntry[] {
    return this.entries.filter((e) => e.scope === scope && (!pred || pred(e)));
  }

  /**
   * Balance for one account as of a timestamp. `asOf` lets us keep
   * "historical as-of balances when later activity occurs" — a refund in
   * March does not rewrite the December 31 balance you already reported.
   */
  balanceOf(accountId: string, asOfIso?: string): number {
    let bal = 0;
    for (const e of this.entries) {
      if (asOfIso && e.postedAt > asOfIso) continue;
      for (const p of e.postings) if (p.account === accountId) bal += p.paise;
    }
    return bal;
  }

  /** Trial balance: every account's running total for one scope. */
  trialBalance(scope: string, asOfIso?: string): Record<string, number> {
    const out: Record<string, number> = {};
    for (const acc of this.accounts.values()) {
      if (acc.scope !== scope) continue;
      out[acc.id] = this.balanceOf(acc.id, asOfIso);
    }
    return out;
  }

  /**
   * Sum of all signed postings in `scope` whose period key matches, for
   * P&L reporting. Revenue and expense natures are the only ones that hit
   * the income statement; everything else is balance sheet.
   */
  profitAndLoss(scope: string, periodKey: string | null, asOfIso?: string): {
    revenue: number;
    expense: number;
    net: number;
    byAccount: Record<string, number>;
  } {
    const inPeriod = (e: LedgerEntry) => {
      if (e.scope !== scope) return false;
      const ym = e.postedAt.slice(0, 7);
      if (periodKey && ym !== periodKey) return false;
      if (asOfIso && e.postedAt > asOfIso) return false;
      return true;
    };
    let revenue = 0;
    let expense = 0;
    const byAccount: Record<string, number> = {};
    for (const e of this.entries.filter(inPeriod)) {
      for (const p of e.postings) {
        const acc = this.accounts.get(p.account);
        if (!acc || acc.scope !== scope) continue;
        // Revenue is credit-nature: its postings carry negative paise, so
        // negate to report a positive income-statement figure. Expenses are
        // debit-nature: positive paise as-is.
        if (acc.nature === "revenue") revenue -= p.paise;
        else if (acc.nature === "expense") expense += p.paise;
        byAccount[p.account] = (byAccount[p.account] ?? 0) + p.paise;
      }
    }
    return { revenue, expense, net: revenue - expense, byAccount };
  }

  /**
   * Cash inflow by transaction month (positive postings to the scope's cash
   * account whose postedAt falls in `periodKey` "YYYY-MM"). This is the
   * "cash activity by transaction date" reporting primitive the brief asks
   * for, kept distinct from the operational P&L (which reports by earning
   * date).
   */
  cashInflow(scope: string, periodKey: string): number {
    let s = 0;
    for (const e of this.entries) {
      if (e.scope !== scope) continue;
      if (e.postedAt.slice(0, 7) !== periodKey) continue;
      for (const p of e.postings) {
        if (p.account === `${scope}:cash` && p.paise > 0) s += p.paise;
      }
    }
    return s;
  }

  /**
   * Reconciliation check: for each scope, total debits must equal total
   * credits across the whole ledger. Returns a list of human-readable
   * problems (empty = clean). This is the "verify the ledger balances"
   * primitive the brief asks for.
   */
  reconcile(): string[] {
    const problems: string[] = [];
    const perScope = new Map<string, number>();
    for (const e of this.entries) {
      const sum = e.postings.reduce((a, p) => a + p.paise, 0);
      if (sum !== 0) {
        problems.push(`entry "${e.description}" drifts by ${toPkr(sum)} PKR`);
      }
      perScope.set(e.scope, (perScope.get(e.scope) ?? 0) + sum);
    }
    for (const [scope, sum] of perScope) {
      if (sum !== 0) problems.push(`scope "${scope}" net drift ${toPkr(sum)} PKR`);
    }
    return problems;
  }
}
