/**
 * Display formatting for money, dates and times.
 *
 * PKR + Asia/Karachi + 12-hour times are the defaults (brief); everything
 * is driven off the value so a studio in another locale could differ.
 * All inputs are PAISE (integer) — no float formatting hazards.
 */

export const TZ = "Asia/Karachi";

/** 1,900,000 paisa → "₨19,000" (or "−₨19,000"). */
export function pkrLabel(paise: number, opts?: { sign?: boolean }): string {
  const v = Math.abs(paise) / 100;
  const s = v.toLocaleString("en-PK", { maximumFractionDigits: 2 });
  const prefix = paise < 0 ? "−" : opts?.sign ? "+" : "";
  return `${prefix}₨${s}`;
}

/** 1,900,000 paisa → "Rs 19,000.00" (full precision, statements). */
export function pkrFull(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const v = Math.abs(paise) / 100;
  return `${sign}Rs ${v.toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** Human "2 days ago" / "in 3 days". */
export function relativeDays(iso: string): string {
  const d = Math.round(
    (new Date(iso).getTime() - Date.now()) / 86_400_000,
  );
  if (d === 0) return "today";
  if (d === 1) return "tomorrow";
  if (d === -1) return "yesterday";
  return d > 0 ? `in ${d} days` : `${-d} days ago`;
}

/** "YYYY-MM-DD" → "12 Dec 2026" (unambiguous, no 12pm/1am ambiguity). */
export function dayLabel(dayKey: string): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** ISO datetime → "12 Dec, 7:30 pm" in Asia/Karachi. */
export function dateTimeLabel(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: TZ,
  });
}

/** ISO datetime → "7:30 pm" (12-hour, familiar format). */
export function time12(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: TZ,
  });
}

/** "YYYY-MM" → "December 2026". */
export function monthLabel(periodKey: string): string {
  const [y, m] = periodKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1)).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Current period key in Asia/Karachi. */
export function currentPeriodKey(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
  }).format(new Date());
}

/** N periods ago (for "vs previous period"). */
export function periodsAgo(n: number): string {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - n);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
  }).format(d);
}
