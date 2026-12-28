/**
 * Portfolio overhead allocation (brief scenario 3).
 *
 * Two reconcilable views of the same 5,000 shared overhead:
 *   - *Allocated*: each studio's P&L carries its own share.
 *   - *Unallocated*: the portfolio P&L carries a single overhead line.
 *
 * `apportion` guarantees the shares sum exactly to the pool total,
 * including any rounding residual, so the two views always reconcile.
 */

import { Ledger } from "./ledger";
import { apportion, toPkr, subPkr } from "./money";

export interface OverheadAllocation {
  studioId: string;
  /** Share of the total, in basis points (10_000 = 100%). */
  bps: number;
}

/**
 * Contribution before overhead: earned revenue minus direct event costs and
 * forfeited costs. Operating (allocated) overhead is excluded so it can be
 * applied on top. This is the studio "contribution" line (scenario 2's
 * 12,500 = 19,000 − 6,500).
 */
export function studioContribution(
  ledger: Ledger,
  studioId: string,
  periodKey?: string | null,
): number {
  const pl = ledger.profitAndLoss(studioId, periodKey ?? null);
  const direct =
    (pl.byAccount[`${studioId}:expense_event`] ?? 0) +
    (pl.byAccount[`${studioId}:cost_forfeited`] ?? 0);
  return subPkr(pl.revenue, direct);
}

/**
 * Record a shared overhead pool once, then allocate each studio's share to
 * its own P&L. The pool is recognised in the `portfolio` scope so the
 * unallocated view still sees a single line; the allocation entries are
 * posted per studio so the allocated view sees each share.
 */
export function recordAndAllocateOverhead(
  ledger: Ledger,
  totalPaise: number,
  allocation: OverheadAllocation[],
  opts?: { at?: string; reason?: string },
): void {
  if (totalPaise <= 0) return;
  const bps = allocation.map((a) => a.bps);
  const shares = apportion(totalPaise, bps); // exact; residual absorbed

  // 1) Recognise the pool once (portfolio scope): expense up, liability down.
  ledger.post(
    "portfolio",
    `Shared overhead pool ${toPkr(totalPaise)}${opts?.reason ? ` — ${opts.reason}` : ""}`,
    [
      { account: "portfolio:overhead", paise: totalPaise },
      { account: "portfolio:overhead_payable", paise: -totalPaise },
    ],
    { key: `overhead:pool:${totalPaise}:${allocation.map((a) => a.studioId).join(",")}`, postedAt: opts?.at },
  );

  // 2) Allocate each studio's share to its own P&L, drawing down the pool.
  allocation.forEach((a, i) => {
    if (shares[i] <= 0) return;
    ledger.post(
      a.studioId,
      `Overhead share ${toPkr(shares[i])} → ${a.studioId} (${a.bps / 100}%)`,
      [
        { account: `${a.studioId}:expense_operating`, paise: shares[i] },
        { account: "portfolio:overhead", paise: -shares[i] },
      ],
      { key: `overhead:share:${a.studioId}:${shares[i]}`, postedAt: opts?.at },
    );
  });
}

/** Settle the overhead pool's unpaid liability in cash. */
export function payOverheadPool(
  ledger: Ledger,
  totalPaise: number,
  payFromStudio: string,
  at?: string,
): void {
  ledger.post(
    "portfolio",
    `Paid overhead pool ${toPkr(totalPaise)} from ${payFromStudio}`,
    [
      { account: `${payFromStudio}:cash`, paise: -totalPaise },
      { account: "portfolio:overhead_payable", paise: totalPaise },
    ],
    { key: `overhead:pay:${totalPaise}:${payFromStudio}`, postedAt: at },
  );
}

/** Net result for one studio after its allocated overhead share. */
export function studioNetAfterOverhead(
  ledger: Ledger,
  studioId: string,
  periodKey?: string | null,
): number {
  const contribution = studioContribution(ledger, studioId, periodKey);
  const pl = ledger.profitAndLoss(studioId, periodKey ?? null);
  const operating = pl.byAccount[`${studioId}:expense_operating`] ?? 0;
  return subPkr(contribution, operating);
}

/** Consolidated portfolio net (all studios' P&L − total overhead pool). */
export function portfolioNet(
  ledger: Ledger,
  studioIds: string[],
  periodKey?: string | null,
): number {
  let total = 0;
  for (const id of studioIds) total += studioNetAfterOverhead(ledger, id, periodKey);
  return total;
}
