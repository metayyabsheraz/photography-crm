import { StudioLayout, resolveActiveStudio } from "@/components/page-frame";
import { ReportsView } from "@/components/reports";

export const dynamic = "force-dynamic";

export default function ReportsPage() {
  const studio = resolveActiveStudio();
  return (
    <StudioLayout studio={studio}>
      <div className="space-y-4">
        <header>
          <h1 className="text-xl font-semibold">Reports</h1>
          <p className="text-sm muted mt-1">
            One tested domain, shared by every figure. P&L by earning month,
            cash by transaction month; forecasts are always flagged as
            projections.
          </p>
        </header>
        <ReportsView />
      </div>
    </StudioLayout>
  );
}
