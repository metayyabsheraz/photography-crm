import { NextResponse } from "next/server";
import { financeSnapshot } from "@/services/finance-service";
import { currentPeriodKey } from "@/lib/format";

/**
 * GET /api/finance?period=YYYY-MM
 *
 * The reconciled finance snapshot (tiles, P&L, cash, aging, journal, and
 * the ledger's reconcile check). Basis: P&L by earning month, cash by
 * transaction month. All figures are ledger-sourced, so they agree by
 * construction.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const periodKey = searchParams.get("period") ?? currentPeriodKey();
  return NextResponse.json(financeSnapshot(periodKey));
}
