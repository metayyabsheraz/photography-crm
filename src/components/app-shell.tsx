"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import * as React from "react";
import { StudioColorContext } from "@/components/ui";

const NAV = [
  { href: "/", label: "Dashboard", icon: "◇" },
  { href: "/bookings", label: "Bookings", icon: "▤" },
  { href: "/calendar", label: "Calendar", icon: "▦" },
  { href: "/clients", label: "Clients", icon: "●" },
  { href: "/finance", label: "Finance", icon: "₨" },
  { href: "/documents", label: "Documents", icon: "▣" },
  { href: "/reports", label: "Reports", icon: "◔" },
  { href: "/studios", label: "Studios", icon: "⌘" },
];

function NavList() {
  const pathname = usePathname();
  return (
    <nav className="flex-1 px-3 py-4 space-y-0.5">
      {NAV.map((n) => {
        const active =
          n.href === "/" ? pathname === "/" : pathname.startsWith(n.href);
        return (
          <Link
            key={n.href}
            href={n.href}
            className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
              active
                ? "bg-accent-soft text-accent-ink"
                : "text-ink-2 hover:bg-paper-2"
            }`}
          >
            <span className={`w-5 text-center ${active ? "text-accent" : "text-ink-3"}`}>
              {n.icon}
            </span>
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
}

export default function AppShell({
  children,
  studio,
  studios,
}: {
  children: React.ReactNode;
  studio: { id: string; name: string; color: string | null; archived: boolean };
  studios: Array<{ id: string; name: string; color: string | null; isMine: boolean; archived: boolean }>;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <StudioColorContext color={studio.color}>
      <div className="min-h-screen">
        {/* Sidebar (desktop) */}
        <aside className="hidden md:flex fixed inset-y-0 left-0 w-60 flex-col border-r border-line bg-card">
          <div className="flex items-center gap-2 px-5 py-5">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-ink text-paper text-base font-bold">
              S
            </span>
            <div>
              <p className="text-sm font-semibold leading-none">Shutter</p>
              <p className="text-[11px] text-ink-3 mt-0.5">Photography CRM</p>
            </div>
          </div>
          <div className="px-5 pb-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide muted mb-1.5">
              Studio
            </p>
            <div className="flex items-center gap-2 rounded-lg bg-paper-2 px-3 py-2">
              <span
                className="h-3 w-3 rounded-full ring-2 ring-white"
                style={{ background: studio.color ?? "var(--accent)" }}
              />
              <span className="text-sm font-medium truncate">{studio.name}</span>
              {studio.archived && (
                <span className="ml-auto text-[10px] text-warn">archived</span>
              )}
            </div>
          </div>
          <NavList />
          <div className="border-t border-line px-5 py-4">
            <p className="text-xs text-ink-3">
              {studios.filter((s) => s.isMine).length} studio(s) in my totals
            </p>
          </div>
        </aside>

        {/* Mobile top bar */}
        <div className="md:hidden sticky top-0 z-20 flex items-center justify-between border-b border-line bg-card px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-ink text-paper text-sm font-bold">
              S
            </span>
            <span className="font-semibold text-sm">Shutter</span>
          </div>
          <button
            className="press rounded-lg border border-line p-2 text-ink-2"
            onClick={() => setOpen((v) => !v)}
            aria-label="Toggle navigation"
          >
            ☰
          </button>
        </div>
        {open && (
          <div className="md:hidden border-b border-line bg-card px-2 py-2">
            <NavList />
          </div>
        )}

        {/* Main */}
        <main className="md:pl-60">
          <div className="mx-auto max-w-6xl px-4 py-6 md:px-8 md:py-8">{children}</div>
        </main>
      </div>
    </StudioColorContext>
  );
}
