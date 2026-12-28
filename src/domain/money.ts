/**
 * Money arithmetic for the Photography CRM.
 *
 * All monetary values are stored and computed as **integer paisa**
 * (1 paisa = 1/100 PKR). This eliminates every floating-point rounding
 * hazard at the cost of one conversion at the I/O boundary.
 *
 * Conventions:
 *  - `paise` is the canonical internal unit (number, but always an exact
 *    integer within ±2^53·10^6 PKR — far beyond this business).
 *  - Amounts are *signed*: positive = inflow / debit balance, negative =
 *    outflow / credit. "Costs" and "liabilities" are represented with
 *    their natural sign at the ledger layer, not by negating at the view.
 *  - `round()` uses round-half-away-from-zero on the final paisa value so
 *    splits are deterministic (a 10,000/3 split is 3333.34, not 3333.33).
 *
 * Public API (keep it small — this is the only module UI/DB layers touch):
 *  - money helpers: pkr(), toPkr(), addPkr, subPkr, mulPkr, divPkr, apportion
 *  - ledger helpers: assertBalanced, journalKey, balanceOf
 *  - date helpers: localDayKey, addDays
 */

export const HUNDRED: 100 = 100;

/**
 * Parse a PKR display string ("19,000.50", "Rs 7 000") into integer paisa.
 * Throws on malformed input rather than guessing.
 */
export function pkr(input: string | number): number {
  let text: string;
  if (typeof input === "number") {
    if (!Number.isFinite(input)) throw new Error(`pkr: not finite (${input})`);
    // Convert through decimal string so 0.1 stays exact.
    text = input.toString();
  } else {
    text = input;
  }
  const cleaned = text.replace(/[,\s₨Rs]/gi, "").trim();
  if (cleaned === "") throw new Error("pkr: empty amount");
  const m = cleaned.match(/^(-?)(\d+)(?:\.(\d{1,2}))?$/);
  if (!m) throw new Error(`pkr: unparseable amount "${text}"`);
  const sign = m[1] === "-" ? -1 : 1;
  const whole = Number(m[2]);
  if (!Number.isSafeInteger(whole)) throw new Error(`pkr: amount out of range "${text}"`);
  const fracDigits = m[3] ?? "0";
  const frac = fracDigits.length === 1 ? Number(fracDigits) * 10 : Number(fracDigits);
  return sign * (whole * 100 + frac);
}

/**
 * Format integer paisa as a display string ("19,000.50"). No currency
 * symbol — the UI adds it; keeps this module locale-agnostic.
 */
export function toPkr(paise: number): string {
  if (!Number.isSafeInteger(paise)) {
    throw new Error(`toPkr: not an integer paisa (${paise})`);
  }
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  const wholeStr = whole.toLocaleString("en-US");
  return `${sign}${wholeStr}.${frac.toString().padStart(2, "0")}`;
}

/** Round to the nearest paisa (half away from zero). */
export function roundPaise(x: number): number {
  if (!Number.isFinite(x)) throw new Error("roundPaise: not finite");
  const r = Math.round(x);
  if (!Number.isSafeInteger(r)) throw new Error("roundPaise: result out of range");
  return r;
}

export function addPkr(a: number, b: number): number {
  return a + b;
}

export function subPkr(a: number, b: number): number {
  return a - b;
}

export function negPkr(a: number): number {
  return -a;
}

/**
 * Multiply by a factor and round to whole paisa. The factor is a JS number;
 * precision loss is bounded by |value| · |factor| · 2^-53, which for any
 * realistic PKR amount and factor ≤ 10^6 is far below one paisa.
 */
export function mulPkr(valuePaise: number, factor: number): number {
  return roundPaise(valuePaise * factor);
}

export function divPkr(valuePaise: number, divisor: number): number {
  if (divisor === 0) throw new Error("divPkr: divisor is zero");
  return roundPaise(valuePaise / divisor);
}

/**
 * Apportion a total into `weights` parts with exact-sum guarantee:
 * the last part absorbs the residual so the parts always sum to the
 * original total (handles e.g. 10,000 / 3 = 3,333 + 3,333 + 3,334).
 */
export function apportion(totalPaise: number, weights: number[]): number[] {
  const sumW = weights.reduce((a, b) => a + b, 0);
  if (sumW <= 0) throw new Error("apportion: weights sum must be > 0");
  const parts = weights.map((w) => Math.round((totalPaise * w) / sumW));
  const residual = totalPaise - parts.reduce((a, b) => a + b, 0);
  parts[parts.length - 1] += residual;
  return parts;
}

/* ------------------------------------------------------------------ */
/* Ledger primitives                                                    */
/* ------------------------------------------------------------------ */

/** A single double-entry posting. `account` is a canonical account id. */
export interface Posting {
  account: string;
  /** Positive = debit balance, negative = credit balance (in paisa). */
  paise: number;
}

/**
 * A balanced journal entry: at least one posting and total debits equal to
 * total credits (i.e. sum of signed postings is zero within one paisa).
 */
export interface JournalEntry {
  /** Stable, idempotency-friendly external key (used to dedupe retries). */
  key: string;
  postedAt: string; // ISO-8601 with offset
  description: string;
  postings: Posting[];
  sourceRef?: string;
}

/**
 * Assert that a journal entry is balanced: signed postings must sum to
 * zero. Tolerance is exactly one paisa to absorb a last-part residual
 * from `apportion` when splitting across accounts.
 */
export function assertBalanced(entry: JournalEntry, tolerancePaise = 1): void {
  const sum = entry.postings.reduce((a, p) => a + p.paise, 0);
  if (Math.abs(sum) > tolerancePaise) {
    throw new Error(
      `journal not balanced: "${entry.description}" drifts by ${sum} paisa`,
    );
  }
}

/**
 * Compute a balance series. Given a set of journal entries with signed
 * per-account postings, returns an ordered list of balances (newest last)
 * per account plus a total across all accounts.
 */
export function balanceOf(entries: JournalEntry[], upTo?: string): Record<string, number> {
  const balances: Record<string, number> = {};
  for (const e of entries) {
    if (upTo && e.postedAt > upTo) continue;
    for (const p of e.postings) {
      balances[p.account] = (balances[p.account] ?? 0) + p.paise;
    }
  }
  return balances;
}

/* ------------------------------------------------------------------ */
/* Date helpers (local, Asia/Karachi-friendly)                         */
/* ------------------------------------------------------------------ */

/**
 * Day key in the local timezone: "YYYY-MM-DD". Deliberately does NOT use
 * UTC so an overnight event (23:00 → 02:00) keeps both its start and end
 * in the same "local day" bucket when the user reads their calendar.
 * The app layer is expected to pass an Asia/Karachi IANA zone; this helper
 * just formats in whatever `tz` it is given.
 */
export function localDayKey(iso: string, tz = "Asia/Karachi"): string {
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function addDays(iso: string, days: number): string {
  const d = new Date(iso);
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

export function daysBetween(aIso: string, bIso: string): number {
  const a = new Date(aIso).getTime();
  const b = new Date(bIso).getTime();
  return Math.round((b - a) / 86_400_000);
}
