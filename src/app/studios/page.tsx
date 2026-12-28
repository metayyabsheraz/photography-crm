import { StudioLayout, resolveActiveStudio } from "@/components/page-frame";
import { StudiosAdmin } from "@/components/studios";

export const dynamic = "force-dynamic";

export default function StudiosPage() {
  const studio = resolveActiveStudio();
  return (
    <StudioLayout studio={studio}>
      <div className="space-y-4">
        <header>
          <h1 className="text-xl font-semibold">Studios</h1>
          <p className="text-sm muted mt-1">
            Add, configure and archive studios without developer help.
            History and ledger data survive archiving.
          </p>
        </header>
        <StudiosAdmin />
      </div>
    </StudioLayout>
  );
}
