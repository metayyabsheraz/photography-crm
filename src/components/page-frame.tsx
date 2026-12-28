/**
 * Server-side page frame.
 *
 * `resolveActiveStudio(slug)` picks the studio in effect (from ?studio=, else
 * the first is-mine active studio, else the first active studio) so every
 * screen can say "which studio / dates / reporting basis are in effect"
 * (brief). `StudioLayout` wraps a page's content in the AppShell with that
 * studio's colour and identity applied.
 */
import * as React from "react";
import AppShell from "@/components/app-shell";
import {
  listStudios,
  getStudio,
  type StudioProfile,
} from "@/services/studio-service";

export interface StudioContext {
  id: string;
  name: string;
  color: string | null;
  isMine: boolean;
  archived: boolean;
  profile: StudioProfile;
}

export function resolveActiveStudio(slug?: string): StudioContext | null {
  const studios = listStudios(false);
  if (studios.length === 0) return null;
  const active =
    (slug ? studios.find((s) => s.id === slug) : undefined) ??
    studios.find((s) => s.isMine) ??
    studios[0];
  return getStudio(active.id);
}

export function allActiveStudios(): Array<
  { id: string; name: string; color: string | null; isMine: boolean; archived: boolean }
> {
  return listStudios(false).map((s) => ({
    id: s.id,
    name: s.name,
    color: s.color,
    isMine: s.isMine,
    archived: s.archived,
  }));
}

export function StudioLayout({
  studio,
  children,
}: {
  studio: StudioContext | null;
  children: React.ReactNode;
}) {
  const studios = allActiveStudios();
  if (!studio) {
    return (
      <div className="min-h-screen grid place-items-center bg-paper px-4">
        <div className="card p-8 text-center max-w-sm">
          <p className="text-lg font-semibold">No studio yet</p>
          <p className="text-sm text-ink-2 mt-2">
            Add your first studio to start. It takes a few seconds and no
            developer help — you keep its contacts, rates, numbering and
            documents, and choose whether it rolls into your totals.
          </p>
        </div>
      </div>
    );
  }
  return (
    <AppShell
      studio={{
        id: studio.id,
        name: studio.name,
        color: studio.color,
        archived: studio.archived,
      }}
      studios={studios}
    >
      {children}
    </AppShell>
  );
}
