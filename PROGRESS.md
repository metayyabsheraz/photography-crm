# Shutter — Photography CRM · progress record

For a new session: read this first, then `src/domain/finance-policy.md`, then the brief's test scenarios in `tests/financial-scenarios.test.ts` (each test = one brief scenario).

## Environment (non-obvious)

- No system Node. Portable **Node v26.15.1 LTS** lives at `~/.local/nodejs`, with `node`/`npm`/`npx`/`corepack` symlinked into `~/.local/bin`.
  **Every shell needs**: `export PATH="$HOME/.local/bin:$PATH"`.
- Tests: `node_modules/.bin/vitest run` (11 passing as of last check).
- Re-seed demo data: `rm -f data/crm.db* && node --import tsx scripts/seed.ts` → prints "Ledger reconcile: CLEAN" on success.
- CWD of the project: `/Users/tayyabsheraz/Desktop/Claude/photography-crm`.
- No Docker/Postgres available; persistence is `node:sqlite` (built into Node 26) — zero native-compile deps, deliberate choice.

## What exists and is verified

- **Domain core (pure, tested)**: `src/domain/{money,ledger,booking,overhead,partner}.ts`. Integer-paisa money; double-entry `Ledger` with idempotent posting keys, reversals, period close/reopen, `asOf` balances, `reconcile()`; per-function `:receivable`/`:unearned` sub-accounts; cancel semantics (offset/refund/retain/lapse/forfeit/sunk); reschedule = pure contract change. **All 8 brief financial scenarios pass** (`tests/financial-scenarios.test.ts`).
- **Persistence (tested)**: `src/db/` (Drizzle schema + raw DDL incl. `journal`, `accounts`, `period_locks`), `src/services/finance-store.ts` — durable-first journal (postSink writes the row *before* in-memory commit), restart replay is idempotent, deleting booking rows never erases money (`tests/persistence.test.ts`).
- **Services**: booking-service (DB-backed create/pay/costs/fulfil/cancel/operator flows + live-money list), studio-service (add/archive/restore, financial scope = active is-mine), reporting-service (period P&L + cash, portfolio consolidation with unallocated-overhead line, AR aging, payables, projected-only forecast), dashboard-service, document-service (studio-scoped immutable issuing, atomic number allocation, signature flag-never-invent), calendar-service (portfolio-wide conflict detection; filters never narrow detection; names the exact resource: crew/kit/double-booking), auth-service (single owner, scrypt, HMAC session cookie, secrets from env only).
- **UI**: app shell + design system (warm paper/ink, studio accent via CSS var, reduced-motion, tabular money), dashboard page (server component), bookings page (create + list, "never imply success before recorded"), calendar page (cross-studio conflicts). API routes: `/api/bookings`, `/api/calendar`.
- **Seed**: `scripts/seed.ts` — two studios (Aleyab `aleyab` mine, MH Shoots `mhshoots` partner-not-mine), venues incl. an "unreliable connectivity" one, crew, kits, a multi-function wedding booking with allocated payments + costs, an operator-collected reception, a partner subcontract (fee only counted), a 60/40 overhead pool.

## Not yet done (in rough order)

1. **Pages**: clients, finance, documents, reports, studios (dirs exist under `src/app/`, empty) + their API routes (`/api/documents`, finance/report endpoints, studio admin).
2. **PROGRESS.md** — this file (update as you go).
3. **Typecheck + production build**: `npx tsc --noEmit` (or `npm run typecheck`), `npm run build` — NOT yet run since the UI/API layer started; the pre-existing test suite still passes.
4. **Hard-case tests still to add**: document numbering under concurrency, duplicate-import dedupe, archived-studio historical reports, overnight-session conflict, kit contention across studios, end-to-end inquiry→delivery through the real API, dashboard totals vs ledger cross-check.
5. **Documents rendering**: studio-scoped PDF output (logos/signatures/numbering/bank details), WhatsApp/email copy controls, Urdu shaping check, reprint-without-new-number, no cross-studio asset leak test.
6. **Crew briefs**: copy-ready briefs that EXCLUDE private finances.
7. **Import/migration path** from the current CRM: templates, column mapping, preview, duplicate checks, rejected rows, opening-balance (never opening balance + same historical transactions).
8. **Backup/restore**: DB + files into an isolated location, tested; setup/upgrade/recovery docs; guide to adding the next studio.
9. **Auth wiring into the UI** (owner login gate) — service exists, no UI page yet.
10. **Show the running product**: `npm run dev` at desktop + phone widths, busiest day + empty account; offline-interruption UX at "unreliable" venues.

## Standing rules from the brief (do not violate)

- Money lives only in the ledger; views derive, never store totals.
- Never imply a payment succeeded before it was safely recorded.
- Studio switch must never leak logo/signature/phone/payment account/private cost into another studio's document.
- Never invent a signature; flag missing, keep drafts.
- Issued documents are immutable; corrections are linked voids/new docs.
- No silent cross-studio offsets; partner jobs count only my fee.
- Deleting a booking can never erase a payment.
- Do not publish/send/spend/modify live records without user authorization; demo data is fictional.

## Git

- Repo initialised locally: initial commit "Initial build: Shutter photography CRM" (42 files; `.gitignore` excludes `data/`, `.env`, `uploads/`).
- Remote: `origin` → `git@github.com:metayyabsheraz/photography-crm.git` (SSH). A deploy key was generated at `~/.ssh/id_ed25519`; the user must add its public key at github.com/settings/keys, then `git push -u origin main`.
- Commit attribution: `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
