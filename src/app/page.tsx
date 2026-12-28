import { StudioLayout, resolveActiveStudio } from "@/components/page-frame";
import { buildDashboard } from "@/services/dashboard-service";
import { Card, StatTile, Money, Badge, Empty, Button } from "@/components/ui";
import { currentPeriodKey, monthLabel, pkrLabel } from "@/lib/format";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default function Home() {
  const studio = resolveActiveStudio();
  const periodKey = currentPeriodKey();
  const data = studio ? buildDashboard(periodKey) : null;

  return (
    <StudioLayout studio={studio}>
      {data ? (
        <div className="space-y-6">
          <header className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold">Overview</h1>
              <p className="text-sm muted mt-0.5">
                {monthLabel(periodKey)} · {data.basis}
              </p>
            </div>
            <Button variant="subtle">
              <Link href="/bookings?new=1" className="text-accent-ink font-medium">+ New booking</Link>
            </Button>
          </header>

          {/* What needs action */}
          <Card
            title="Needs your attention"
            hint="Holds expiring, missing advances, unassigned crews, balances due"
          >
            {data.actions.length === 0 ? (
              <Empty title="All clear" body="Nothing is waiting on you right now." />
            ) : (
              <ul className="space-y-2">
                {data.actions.map((a, i) => (
                  <li key={i} className="flex items-start gap-3 rounded-lg bg-paper-2/60 px-3 py-2">
                    <Badge tone={a.kind === "balance_due" ? "warn" : "accent"}>{a.kind.replace("_", " ")}</Badge>
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{a.label}</p>
                      <p className="text-xs muted truncate">{a.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* Headline figures */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label="Confirmed (unfulfilled)" value={pkrLabel(data.confirmedValue)} sub="contracted value still owed as work" />
            <StatTile label="Earned this month" value={pkrLabel(data.earned)} tone={data.earned > 0 ? "pos" : "neutral"} sub="revenue by earning month" />
            <StatTile label="Cash in / out" value={<> {pkrLabel(data.cashIn)} / <span className="text-neg">{pkrLabel(data.cashOut, { sign: true })}</span></>} sub="by transaction month" />
            <StatTile label="Still collectible" value={pkrLabel(data.collectible)} sub="client balances outstanding" />
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label="I owe" value={pkrLabel(data.owe)} tone={data.owe > 0 ? "neg" : "neutral"} sub="crew + supplier payables" />
            <StatTile label="Upcoming committed" value={pkrLabel(data.upcomingCommitted)} sub="advances against future work" />
          </div>

          {/* Studio comparison */}
          <Card
            title="Studio comparison"
            hint="Financial-scope studios for this period · net is after allocated overhead"
          >
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs font-semibold uppercase tracking-wide muted">
                    <th className="py-2 pr-3">Studio</th>
                    <th className="py-2 pr-3 text-right">Revenue</th>
                    <th className="py-2 pr-3 text-right">Contribution</th>
                    <th className="py-2 text-right">Net (after overhead)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.studios.map((s) => (
                    <tr key={s.id} className="hover:bg-paper-2/40">
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-2">
                          <span className="h-2.5 w-2.5 rounded-full" style={{ background: s.color ?? "var(--ink-3)" }} />
                          <span className="font-medium">{s.name}</span>
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-right"><Money paise={s.revenue} /></td>
                      <td className="py-2.5 pr-3 text-right"><Money paise={s.contribution} /></td>
                      <td className="py-2.5 text-right"><Money paise={s.net} tone={s.net >= 0 ? "pos" : "neg"} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Activity */}
          <Card title="Recent ledger activity" hint="This month, across my studios">
            {data.activity.length === 0 ? (
              <Empty title="No activity this period yet" body="Bookings, payments and costs will appear here as they happen." />
            ) : (
              <ul className="space-y-1.5">
                {data.activity.map((a, i) => (
                  <li key={i} className="flex items-center justify-between gap-3 text-sm">
                    <span className="truncate text-ink-2">{a.description}</span>
                    <span className="shrink-0 text-xs muted">{a.scope}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      ) : (
        <div className="grid place-items-center py-20">
          <Empty title="Start by adding a studio" body="The dashboard lives inside a studio. Add Aleyab or another brand to begin." />
        </div>
      )}
    </StudioLayout>
  );
}
