# Management Reporting Policy

This is the "explicit, documented management reporting policy" the brief asks
for. Every dashboard figure and spreadsheet export is produced from this
document plus the ledger, so nothing is silently invented.

## Recognition

- **Service revenue** is earned when the relevant *session (function) is
  fulfilled* — not when cash is received. (Brief: "Default to earning service
  revenue when the relevant session is fulfilled.")
- A **separately earned fee or milestone** may be recognised at that point
  instead; such items are flagged on the booking so the exception is visible.
- **Multi-session prices** are allocated across functions *before* recognition
  (each function carries its own receivable / unearned / earned position).

## Unearned advances

- At confirmation the **full contracted amount** for each function is held as
  an *unearned* liability and an equal client *receivable*. This is the
  ledger's source of truth.
- The dashboard's **"advances received"** line is a *view*, not a separate
  number: `advancesReceived = agreed − remainingReceivable`, i.e. the cash
  actually held against work still owed. For the brief's Nov/Dec example that
  view shows 10,000 even though the full 19,000 sits in the unearned account
  (the uncollected 9,000 is a pure receivable, not a liability we owe yet).
- "Zero earned" in a month means *no function was fulfilled that month*; the
  unearned liability and cash are reported on the balance sheet, separately.

## Cost layers

- **Expected** (quote-time estimate, shown as an estimate) → **committed**
  (agreed crew/vendor fee) → **incurred** (expense recognised in full, funded
  by cash, advance, or payable) → **settled** (payable paid out in cash).
- Settling a payable moves *only* cash and the payable — it never reduces
  profit a second time.

## Cash vs operational

- **Cash flow** reports by **transaction date**.
- **Operational performance** (P&L) reports by **earning / expense date**.
- **Historical as-of balances** are preserved: a later refund does not rewrite
  an earlier reported period.

## Splits & allocations

- Shared overhead is allocated with a **persisted basis** (fixed or
  percentage). `apportion()` guarantees the shares sum exactly to the pool,
  residual absorbed into the last share, so the allocated and unallocated
  views always reconcile to the same consolidated result.
- An original cost and its allocations never both enter consolidated
  expenses.

## Inter-studio & partner rules

- One studio paying another's bill records **both** who paid and who bore the
  cost; the internal movement is eliminated from combined results.
- A partner's **retail price is reference only** — never posted. Only my
  agreed fee/commission is booked, so results count my entitlement alone.

## Exactness

- All money is integer paisa (1/100 PKR). Deterministic rounding is
  half-away-from-zero. Every journal entry is asserted balanced to zero.
  Periods can be closed/reopened; posted corrections are linked reversals.
