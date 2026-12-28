"use client";

import * as React from "react";
import { Card, Empty, Badge, Button, Input, Field } from "@/components/ui";

interface StudioRow {
  id: string;
  name: string;
  color: string | null;
  isMine: boolean;
  archived: boolean;
  profile: {
    phone?: string;
    email?: string;
    website?: string;
    instagram?: string;
    signatory?: string;
    bankDetails?: string;
  };
}

export function StudiosAdmin() {
  const [rows, setRows] = React.useState<StudioRow[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  // add form
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [color, setColor] = React.useState("#1f5fbf");
  const [isMine, setIsMine] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [msg, setMsg] = React.useState<string | null>(null);

  async function load() {
    try {
      const res = await fetch("/api/studios");
      if (!res.ok) throw new Error(`Load failed (${res.status})`);
      const body = await res.json();
      setRows(body.studios);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  React.useEffect(() => {
    void load();
  }, []);

  async function add() {
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch("/api/studios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), color, isMine }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Could not add studio");
      setMsg(`Added ${body.name} · id ${body.id}. Its finance chart is registered and its history is its own.`);
      setName("");
      setOpen(false);
      await load();
    } catch (e) {
      setMsg(`Not saved: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  async function toggleArchive(s: StudioRow) {
    try {
      const res = await fetch("/api/studios", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: s.id, archive: !s.archived }),
      });
      if (!res.ok) throw new Error("Could not update studio");
      await load();
    } catch {
      setError("Update failed — the studio was not changed.");
    }
  }

  if (error && !rows) return <Empty title={error} />;
  if (!rows) return <div className="card p-8 text-center text-sm muted">Loading studios…</div>;

  return (
    <div className="space-y-4">
      <Card
        title="Studios"
        hint="Each studio keeps its own contacts, rates, numbering, payment instructions and signature. Archiving keeps all history and ledger data; it only leaves the active set."
      >
        <div className="space-y-3">
          {rows.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-line p-3">
              <span
                className="h-4 w-4 rounded-full ring-2 ring-white shrink-0"
                style={{ background: s.color ?? "var(--accent)" }}
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium truncate">{s.name}</p>
                <p className="text-xs muted truncate">
                  {[s.profile?.phone, s.profile?.email, s.profile?.website].filter(Boolean).join(" · ") || "no contact details yet"}
                </p>
              </div>
              <Badge tone={s.isMine ? "pos" : "warn"}>{s.isMine ? "in my totals" : "partner / managed"}</Badge>
              {s.archived && <Badge tone="warn">archived</Badge>}
              <Button variant="ghost" onClick={() => toggleArchive(s)}>
                {s.archived ? "Restore" : "Archive"}
              </Button>
            </div>
          ))}
        </div>
      </Card>

      <Card
        title="Add a studio"
        hint="No developer help needed. Choose whether it rolls into your financial totals — partners you manage but don't own usually don't."
      >
        {!open ? (
          <Button onClick={() => setOpen(true)}>Add studio</Button>
        ) : (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-[1fr_120px]">
              <Field label="Studio name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="MH Shoots" /></Field>
              <Field label="Colour">
                <input
                  type="color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="h-[38px] w-full cursor-pointer rounded-lg border border-line bg-white p-1"
                />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={isMine} onChange={(e) => setIsMine(e.target.checked)} className="accent-accent" />
              Counts into my financial totals
            </label>
            <div className="flex items-center gap-3">
              <Button onClick={add} disabled={saving || !name.trim()}>{saving ? "Adding…" : "Add studio"}</Button>
              {msg && <p className={`text-xs ${msg.startsWith("Not saved") ? "text-neg" : "text-pos"}`}>{msg}</p>}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
