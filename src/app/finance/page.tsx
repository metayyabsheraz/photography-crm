import { StudioLayout, resolveActiveStudio } from "@/components/page-frame";
import { FinanceView } from "@/components/finance";

export const dynamic = "force-dynamic";

export default function FinancePage() {
  const studio = resolveActiveStudio();
  return (
    <StudioLayout studio={studio}>
      <div className="space-y-4">
        <header>
          <h1 className="text-xl font-semibold">Finance</h1>
          <p className="text-sm muted mt-1">
            One ledger, one set of numbers. P&L by earning month, cash by
            transaction month; advances stay visible until the work is done.
          </p>
        </header>
        <FinanceView />
      </div>
    </StudioLayout>
  );
}
