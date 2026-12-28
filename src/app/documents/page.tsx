import { StudioLayout, resolveActiveStudio } from "@/components/page-frame";
import { DocumentsView } from "@/components/documents";

export const dynamic = "force-dynamic";

export default function DocumentsPage({
  searchParams,
}: {
  searchParams: Promise<{ studio?: string }>;
}) {
  void searchParams;
  const studio = resolveActiveStudio();
  return (
    <StudioLayout studio={studio}>
      <div className="space-y-4">
        <header>
          <h1 className="text-xl font-semibold">Documents</h1>
          <p className="text-sm muted mt-1">
            Quotations, confirmations, invoices, receipts, statements — each
            stamped with its own studio&rsquo;s terms, number and signature.
          </p>
        </header>
        <DocumentsView />
      </div>
    </StudioLayout>
  );
}
