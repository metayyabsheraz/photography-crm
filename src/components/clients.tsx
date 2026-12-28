"use client";

import * as React from "react";
import { Card, Empty, Badge, Button, Input, Money, DataTable } from "@/components/ui";

interface ClientRow {
  id: string;
  name: string;
  nameUrdu: string | null;
  phones: string[];
  emails: string[];
  bookingCount: number;
  money: { agreed: number; remaining: number } | null;
}

interface DuplicateHint {
  phone: string;
  names: string[];
}

export function ClientsView() {
  const [q, setQ] = React.useState("");
  const [clients, setClients] = React.useState<ClientRow[] | null>(null);
  const [dups, setDups] = React.useState<DuplicateHint[]>([]);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const t = setTimeout(() => {
      fetch(q ? `/api/clients?query=${encodeURIComponent(q)}` : "/api/clients")
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Load failed (${r.status})`))))
        .then((d) => {
          setClients(d.clients);
          setDups(d.duplicates ?? []);
          setError(null);
        })
        .catch((e) => setError((e as Error).message));
    }, 200); // debounce: no round-trip on every keystroke
    return () => clearTimeout(t);
  }, [q]);

  if (error && !clients) return <Empty title={error} />;
  if (!clients) return <div className="card p-8 text-center text-sm muted">Loading clients…</div>;

  return (
    <div className="space-y-4">
      {dups.length > 0 && (
        <Card title="Possible duplicates — review before merging" hint="A shared phone number alone is a hint, never a merge. Two people (a shared family number) must stay two people.">
          <div className="space-y-2">
            {dups.map((d, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
                <Badge tone="warn">{d.phone}</Badge>
                <span>{d.names.join("  ·  ")}</span>
                <span className="text-xs muted">— confirm these are the same person before merging.</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card
        title="Clients"
        hint="Searchable histories. Money positions are read from the ledger — a deleted or edited booking can't change what a client still owes."
        right={
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name, phone, email…"
            className="w-56"
          />
        }
      >
        {clients.length === 0 ? (
          <Empty title="No clients found" body={q ? `Nothing matches “${q}”.` : "New bookings create clients automatically."} />
        ) : (
          <DataTable head={["Client", "Contact", "Bookings", "Agreed", "Still owed"]}>
            {clients.map((c) => (
              <tr key={c.id} className="hover:bg-paper-2/40">
                <td className="px-3 py-2.5">
                  <p className="font-medium">{c.name}</p>
                  {c.nameUrdu && <p className="text-xs text-ink-3" dir="rtl">{c.nameUrdu}</p>}
                </td>
                <td className="px-3 py-2.5 text-xs text-ink-2">
                  {[...c.phones, ...c.emails].slice(0, 2).join(" · ") || "—"}
                </td>
                <td className="px-3 py-2.5">{c.bookingCount} booking(s)</td>
                <td className="px-3 py-2.5">{c.money ? <Money paise={c.money.agreed} /> : "—"}</td>
                <td className="px-3 py-2.5">
                  {c.money && c.money.remaining > 0 ? (
                    <Money paise={c.money.remaining} tone="warn" />
                  ) : (
                    <span className="text-xs text-ink-3">settled</span>
                  )}
                </td>
              </tr>
            ))}
          </DataTable>
        )}
      </Card>
    </div>
  );
}
