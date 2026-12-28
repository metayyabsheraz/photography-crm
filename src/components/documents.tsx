"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { Card, Empty, Badge, Button, Money, DataTable, Select, Input } from "@/components/ui";
import { pkrFull, dateTimeLabel } from "@/lib/format";

interface DocRow {
  id: string;
  studioName: string;
  studioColor: string | null;
  type: string;
  number: string | null;
  clientName: string;
  status: "draft" | "issued" | "voided";
  version: number;
  issuedAt: string | null;
  amountPaise: number;
  signatory: string;
  signaturePresent: boolean;
  missing: string[];
}

export function DocumentsView() {
  const sp = useSearchParams();
  const studio = sp.get("studio") ?? undefined;

  const [docs, setDocs] = React.useState<DocRow[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [msg, setMsg] = React.useState<string | null>(null);

  // issue form
  const [docType, setDocType] = React.useState("invoice");
  const [issueStudio, setIssueStudio] = React.useState<string>(studio ?? "");
  const [studioOptions, setStudioOptions] = React.useState<string[]>([]);
  const [amount, setAmount] = React.useState("");
  const [message, setMessage] = React.useState("");
  const [issuing, setIssuing] = React.useState(false);

  React.useEffect(() => {
    fetch("/api/studios")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("studios unavailable"))))
      .then((d) => {
        const active = (d.studios as Array<{ id: string; archived: boolean; isMine: boolean }>)
          .filter((s) => !s.archived);
        setStudioOptions(active.map((s) => s.id));
        if (!issueStudio && active.length) setIssueStudio(studio && active.some((x) => x.id === studio) ? studio : active.find((s) => s.isMine)?.id ?? active[0].id);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function load() {
    try {
      const q = new URLSearchParams();
      if (studio) q.set("studio", studio);
      const res = await fetch(`/api/documents?${q}`);
      if (!res.ok) throw new Error(`Load failed (${res.status})`);
      const body = await res.json();
      setDocs(body.documents);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  React.useEffect(() => {
    void load();
  }, [studio]);

  async function issue() {
    setIssuing(true);
    setMsg(null);
    try {
      const res = await fetch("/api/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studioId: issueStudio || studio || "aleyab",
          type: docType,
          amountPkr: amount || undefined,
          message: message || undefined,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Issue failed");
      const d = body.document;
      setMsg(
        `Issued ${d.number} · ${pkrFull(d.amountPaise)} · signed by ${d.signatory || "—"}` +
          (d.missing.length ? ` · flagged: ${d.missing.join("; ")}` : ""),
      );
      setAmount("");
      setMessage("");
      await load();
    } catch (e) {
      setMsg(`Not issued: ${(e as Error).message}`);
    } finally {
      setIssuing(false);
    }
  }

  if (error && !docs) return <Empty title={error} />;
  if (!docs) return <div className="card p-8 text-center text-sm muted">Loading documents…</div>;

  return (
    <div className="space-y-4">
      <Card
        title="Issue a document"
        hint="Issued documents are immutable: the wording, amounts and state at issue time are snapshotted. Corrections are linked voids / new numbers — never edits."
      >
        <div className="grid gap-3 sm:grid-cols-[130px_1fr_150px_160px_auto] items-end">
          <label className="text-xs muted">Studio
            <Select value={issueStudio} onChange={(e) => setIssueStudio(e.target.value)} className="mt-1">
              {studioOptions.length ? studioOptions.map((id) => <option key={id} value={id}>{id}</option>) : <option value="aleyab">aleyab</option>}
            </Select>
          </label>
          <label className="text-xs muted">Type
            <Select value={docType} onChange={(e) => setDocType(e.target.value)} className="mt-1">
              {["quote", "confirmation", "invoice", "receipt", "statement", "credit_note", "refund"].map((t) => (
                <option key={t} value={t}>{t.replace("_", " ")}</option>
              ))}
            </Select>
          </label>
          <label className="text-xs muted">Message (editable copy for WhatsApp / email)
            <Input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Jazzyaib! Your invoice INV-0007 is ready…" className="mt-1" />
          </label>
          <label className="text-xs muted">Amount (₨, or leave for live balance)
            <Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="19,000" className="mt-1" />
          </label>
          <Button onClick={issue} disabled={issuing}>{issuing ? "Issuing…" : "Issue document"}</Button>
        </div>
        {msg && <p className={`mt-2 text-xs ${msg.startsWith("Not issued") ? "text-neg" : "text-pos"}`}>{msg}</p>}
      </Card>

      <Card title="Documents" hint="Numbering is safe under concurrency — two simultaneous issues never take the same number. A reprint bumps the version, not the number.">
        {docs.length === 0 ? (
          <Empty title="No documents yet" body="Issue a quotation, confirmation, invoice or receipt and it lands here with its studio's number." />
        ) : (
          <DataTable head={["Number", "Studio", "Client", "Amount", "Status", "Flags"]}>
            {docs.map((d) => (
              <tr key={d.id} className="hover:bg-paper-2/40">
                <td className="px-3 py-2.5">
                  <p className="font-medium tabular">{d.number}</p>
                  {d.version > 1 && <p className="text-[10px] muted">v{d.version} (reprint)</p>}
                </td>
                <td className="px-3 py-2.5">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: d.studioColor ?? "var(--accent)" }} />
                    {d.studioName}
                  </span>
                </td>
                <td className="px-3 py-2.5">{d.clientName}</td>
                <td className="px-3 py-2.5"><Money paise={d.amountPaise} /></td>
                <td className="px-3 py-2.5">
                  <Badge tone={d.status === "issued" ? "pos" : d.status === "voided" ? "neg" : "neutral"}>{d.status}</Badge>
                </td>
                <td className="px-3 py-2.5 text-xs">
                  {d.missing.length > 0
                    ? <span className="text-warn">{d.missing.join(" · ")}</span>
                    : <span className="text-ink-3">none</span>}
                </td>
              </tr>
            ))}
          </DataTable>
        )}
      </Card>
    </div>
  );
}
