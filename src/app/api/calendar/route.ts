import { NextResponse } from "next/server";
import { conflictsBetween } from "@/services/calendar-service";

/**
 * GET /api/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD&studio=<slug>
 *
 * Conflict detection ALWAYS runs portfolio-wide (brief: "even when I am
 * viewing only one" studio). The `studio` param narrows which sessions and
 * conflicts are returned for display — never the detection set.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const from = searchParams.get("from") ?? "0000-01-01";
  const to = searchParams.get("to") ?? "9999-12-31";
  const studio = searchParams.get("studio") ?? undefined;
  const { sessions, conflicts } = conflictsBetween(from, to, studio);
  return NextResponse.json({ sessions, conflicts, detection: "portfolio-wide" });
}
