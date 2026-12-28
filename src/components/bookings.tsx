"use client";

import * as React from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Card, Empty, Badge, Button, Input, Field, Money, DataTable } from "@/components/ui";
import { pkrLabel, dayLabel } from "@/lib/format";
import { BookingListData, NewBookingInput } from "@/lib/booking-types";

/* ---------------- Booking list ---------------- */

export function BookingList({ studioId }: { studioId?: string }) {
  const [rows, setRows] = React.useState<BookingListData | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    fetch("/api/bookings").then((r) => r.json()).then((d) => setRows(d)).catch(() => setError("Could not load bookings."));
  }, []);

  if (error) return <Empty title={error} />;
  if (!rows) return <div className="card p-8 text-center muted text-sm">Loading bookings…</div>;

  const items = rows.bookings.filter((b) => b.studioId === studioId || !studioId);
  if (items.length === 0) {
    return <Empty title="No bookings yet" body="New inquiries land here. Create one below, or capture a lead first." />;
  }

  return (
    <Card title="Bookings" hint={`${items.length} booking(s)`}>
      <DataTable head={["Client", "Functions", "Agreed", "Remaining", "Status"]}>
        {items.map((b) => (
          <tr key={b.id} className="hover:bg-paper-2/40">
            <td className="px-3 py-2.5 font-medium">{b.clientName}</td>
            <td className="px-3 py-2.5 muted">{b.functions} session(s)</td>
            <td className="px-3 py-2.5"><Money paise={b.agreed} /></td>
            <td className="px-3 py-2.5">
              {b.remaining > 0 ? <Money paise={b.remaining} tone="warn" /> : <span className="text-pos text-sm">settled</span>}
            </td>
            <td className="px-3 py-2.5"><Badge tone={b.status === "fulfilled" ? "pos" : b.status === "cancelled" ? "neg" : "accent"}>{b.status}</Badge></td>
          </tr>
        ))}
      </DataTable>
    </Card>
  );
}

/* ---------------- New booking form ---------------- */

export function NewBookingForm({ searchParams, studioId }: {
  searchParams: Promise<Record<string, string | undefined>>;
  studioId: string;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [msg, setMsg] = React.useState<string | null>(null);

  // Function rows: name / agreed / date
  type FnRow = { id: string; name: string; agreed: string; date: string };
  const [fns, setFns] = React.useState<FnRow[]>([{ id: crypto.randomUUID(), name: "", agreed: "19,000", date: "" }]);
  const [client, setClient] = React.useState("");
  const [payer, setPayer] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [advance, setAdvance] = React.useState("");

  React.useEffect(() => {
    searchParams.then((p) => {
      if (p.new || p.id) setOpen(true);
    });
  }, [searchParams]);

  async function submit() {
    setSaving(true);
    setMsg(null);
    const input: NewBookingInput = {
      studioId,
      clientName: client || "New client",
      payerName: payer || undefined,
      functions: fns.filter((f) => f.agreed).map((f) => ({
        name: f.name || "Session",
        agreed: f.agreed,
        date: f.date || undefined,
      })),
      notes: notes || undefined,
      advance: advance || undefined,
    };
    try {
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Save failed");
      setMsg(`Saved booking ${body.bookingId} · agreed ${pkrLabel(body.agreed)}${body.advance ? ` · advance ${pkrLabel(body.advance)}` : ""}`);
      setFns([{ id: crypto.randomUUID(), name: "", agreed: "19,000", date: "" }]);
      setClient(""); setPayer(""); setNotes(""); setAdvance("");
      // Refresh the list after the write lands (never imply success before
      // it was recorded).
      await new Promise((r) => setTimeout(r, 300));
      window.location.reload();
    } catch (e) {
      setMsg(`Not saved: ${(e as Error).message} — nothing was written.`);
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return (
      <div className="card p-4 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold">New booking</h2>
          <p className="text-xs muted">Capture an inquiry in seconds — a date, time and venue are enough to start.</p>
        </div>
        <Button onClick={() => setOpen(true)}>Start a booking</Button>
      </div>
    );
  }

  return (
    <Card title="New booking" hint="Agreed amounts stay on the booking even if the package changes later">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Client / couple"><Input value={client} onChange={(e) => setClient(e.target.value)} placeholder="Ayesha & Bilal" /></Field>
        <Field label="Payer (if different)"><Input value={payer} onChange={(e) => setPayer(e.target.value)} placeholder="Bilal's father" /></Field>
      </div>

      <div className="mt-4">
        <p className="text-xs font-medium text-ink-2 mb-2">Sessions / functions</p>
        <div className="space-y-2">
          {fns.map((f, i) => (
            <div key={f.id} className="grid grid-cols-[1fr_110px_150px_32px] gap-2 items-end">
              <Field label={i === 0 ? "Session" : ""}>
                <Input value={f.name} onChange={(e) => { const c = [...fns]; c[i] = { ...f, name: e.target.value }; setFns(c); }} placeholder="Mehndi" />
              </Field>
              <Field label={i === 0 ? "Agreed (₨)" : ""}>
                <Input value={f.agreed} onChange={(e) => { const c = [...fns]; c[i] = { ...f, agreed: e.target.value }; setFns(c); }} inputMode="decimal" />
              </Field>
              <Field label={i === 0 ? "Date" : ""}>
                <Input type="date" value={f.date} onChange={(e) => { const c = [...fns]; c[i] = { ...f, date: e.target.value }; setFns(c); }} />
              </Field>
              <button
                className="press rounded-lg border border-line text-ink-3 h-[38px]"
                onClick={() => setFns(fns.filter((x) => x.id !== f.id))}
                disabled={fns.length === 1}
                aria-label="Remove session"
              >✕</button>
            </div>
          ))}
        </div>
        <Button variant="ghost" className="mt-2" onClick={() => setFns([...fns, { id: crypto.randomUUID(), name: "", agreed: "", date: "" }])}>
          + Add another session
        </Button>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Advance (₨, optional)"><Input value={advance} onChange={(e) => setAdvance(e.target.value)} placeholder="10,000" inputMode="decimal" /></Field>
        <Field label="Notes"><Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Prints show the couple; venue has unreliable connectivity" /></Field>
      </div>

      <div className="mt-4 flex items-center gap-3">
        <Button onClick={submit} disabled={saving}>{saving ? "Saving…" : "Save booking"}</Button>
        {msg && <p className={`text-xs ${msg.startsWith("Not saved") ? "text-neg" : "text-pos"}`}>{msg}</p>}
      </div>
    </Card>
  );
}
