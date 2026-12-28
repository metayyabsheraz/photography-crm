/**
 * FinanceStore — bridges the pure in-memory Ledger to the durable
 * node:sqlite journal via the Ledger's `postSink` hook.
 *
 *   Every validated `ledger.post(...)` is journaled to disk first
 *   (durable-first), then materialised in memory. A crash can therefore
 *   never lose a posted entry.
 *
 *   On boot, `replayFromDisk()` rebuilds the in-memory ledger from the
 *   journal (idempotent by key), so money survives a restart.
 *
 *   "Never let deleting a booking erase a payment": the journal is
 *   append-only and independent of the booking tables. Deleting a booking
 *   touches booking state only; its payment entries remain.
 */

import { Ledger, LedgerEntry, Account } from "@/domain/ledger";
import {
  initDb,
  appendJournal,
  loadJournal,
  saveAccount,
  loadAccounts,
} from "@/db";

export class FinanceStore {
  readonly ledger: Ledger;

  constructor() {
    initDb();
    this.ledger = new Ledger();
    // Durable-first sink: every validated post is journaled before it is
    // materialised in memory.
    this.ledger.postSink = (entry: LedgerEntry) => {
      appendJournal({
        key: entry.key,
        scope: entry.scope,
        postedAt: entry.postedAt,
        description: entry.description,
        postings: entry.postings,
        sourceRef: entry.sourceRef,
      });
    };
    // Every account is durably recorded as it is added (standard chart or
    // per-booking sub-accounts), so a fresh replay can reconstruct it.
    this.ledger.accountSink = (acc: Account) => {
      saveAccount({
        id: acc.id,
        scope: acc.scope,
        name: acc.name,
        nature: acc.nature,
      });
    };
  }

  /** Register a studio's standard chart of accounts (idempotent). */
  ensureStudioChart(studioId: string, name: string): this {
    this.ledger.addStandardChart(studioId, name);
    return this;
  }

  /**
   * Rebuild the in-memory ledger from disk: first the chart of accounts,
   * then the journal. Idempotent: anything already in memory is skipped, so
   * replaying after a hot reload is safe. Returns how many entries were
   * (re)materialised.
   */
  replayFromDisk(): number {
    // 1) Restore the durable chart of accounts (including per-booking
    //    sub-accounts) so journal postings can resolve their accounts.
    this.ledger.loadAccounts(loadAccounts());
    // 2) Replay the journal in posted order.
    const rows = loadJournal();
    let n = 0;
    for (const row of rows) {
      if (this.ledger.hasEntry(row.key)) continue;
      this.ledger.post(row.scope, row.description, row.postings, {
        key: row.key,
        postedAt: row.postedAt,
        sourceRef: row.sourceRef ?? undefined,
      });
      n++;
    }
    return n;
  }

  /**
   * Post a journal entry through the ledger (durable-first) and return the
   * materialised entry. Idempotent by key.
   */
  post(
    scope: string,
    description: string,
    postings: Array<{ account: string; paise: number }>,
    opts?: { key?: string; postedAt?: string; sourceRef?: string },
  ): LedgerEntry {
    const key =
      opts?.key ??
      `auto:${scope}|${description}|${postings.length}|${Date.now()}`;
    const existing = this.ledger.findEntry(key);
    if (existing) return existing;
    return this.ledger.post(scope, description, postings, {
      key,
      postedAt: opts?.postedAt,
      sourceRef: opts?.sourceRef,
    });
  }

  /** The live in-memory ledger (after replay). */
  get ledgerView(): Ledger {
    return this.ledger;
  }
}

let _instance: FinanceStore | null = null;

export function getFinanceStore(): FinanceStore {
  if (!_instance) {
    _instance = new FinanceStore();
    _instance.ensureStudioChart("aleyab", "Aleyab Studio");
    _instance.ensureStudioChart("mhshoots", "MH Shoots");
    _instance.replayFromDisk();
  }
  return _instance;
}
