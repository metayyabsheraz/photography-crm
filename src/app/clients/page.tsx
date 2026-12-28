import { StudioLayout, resolveActiveStudio } from "@/components/page-frame";
import { ClientsView } from "@/components/clients";

export const dynamic = "force-dynamic";

export default function ClientsPage() {
  const studio = resolveActiveStudio();
  return (
    <StudioLayout studio={studio}>
      <div className="space-y-4">
        <header>
          <h1 className="text-xl font-semibold">Clients</h1>
          <p className="text-sm muted mt-1">
            Searchable histories, live money positions, and duplicate
            hints that never auto-merge.
          </p>
        </header>
        <ClientsView />
      </div>
    </StudioLayout>
  );
}
