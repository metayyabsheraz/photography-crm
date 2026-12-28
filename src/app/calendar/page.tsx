import { StudioLayout, resolveActiveStudio } from "@/components/page-frame";
import { CalendarView } from "@/components/calendar";

export const dynamic = "force-dynamic";

export default function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ studio?: string }>;
}) {
  void searchParams; // studio filter flows client-side via useSearchParams
  const studio = resolveActiveStudio();
  return (
    <StudioLayout studio={studio}>
      <div className="space-y-4">
        <header>
          <h1 className="text-xl font-semibold">Calendar</h1>
          <p className="text-sm muted mt-1">
            Sessions across every studio. Conflict checks never narrow — a
            filter shows your day, but the collision hunt stays portfolio-wide.
          </p>
        </header>
        <CalendarView />
      </div>
    </StudioLayout>
  );
}
