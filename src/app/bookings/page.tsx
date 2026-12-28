import { StudioLayout, resolveActiveStudio } from "@/components/page-frame";
import { BookingList, NewBookingForm } from "@/components/bookings";

export const dynamic = "force-dynamic";

export default function BookingsPage({
  searchParams,
}: {
  searchParams: Promise<{ studio?: string; new?: string; id?: string }>;
}) {
  const studio = resolveActiveStudio();
  return (
    <StudioLayout studio={studio}>
      <div className="space-y-6">
        <NewBookingForm searchParams={searchParams} studioId={studio?.id ?? ""} />
        <BookingList studioId={studio?.id} />
      </div>
    </StudioLayout>
  );
}
