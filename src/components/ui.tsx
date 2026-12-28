/**
 * Reusable UI primitives. Small and cohesive — pages compose these; no
 * catch-all "utils" file. Money figures use the .money class (tabular
 * nums) and pkrLabel so a paisa is never a float.
 */
"use client";

import * as React from "react";
import { pkrLabel, pkrFull } from "@/lib/format";

/* ---------------- Card ---------------- */

export function Card({
  title,
  hint,
  right,
  children,
  className = "",
}: {
  title?: React.ReactNode;
  hint?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`card p-4 ${className}`}>
      {(title || right) && (
        <header className="flex items-start justify-between gap-3 mb-3">
          <div>
            {title && <h2 className="text-sm font-semibold text-ink">{title}</h2>}
            {hint && <p className="text-xs muted mt-0.5">{hint}</p>}
          </div>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

/* ---------------- StatTile ---------------- */

export function StatTile({
  label,
  value,
  sub,
  tone = "neutral",
  money = false,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: "neutral" | "pos" | "neg" | "warn" | "accent";
  money?: boolean;
}) {
  const toneClass: Record<string, string> = {
    neutral: "text-ink",
    pos: "text-pos",
    neg: "text-neg",
    warn: "text-warn",
    accent: "text-accent",
  };
  return (
    <div className="card p-4">
      <p className="text-xs font-medium uppercase tracking-wide muted">{label}</p>
      <p className={`mt-1 text-2xl font-semibold ${toneClass[tone]} ${money ? "money" : ""}`}>{value}</p>
      {sub && <p className="mt-1 text-xs muted">{sub}</p>}
    </div>
  );
}

export function Money({
  paise,
  full = false,
  tone = "neutral",
  className = "",
}: {
  paise: number;
  full?: boolean;
  tone?: "neutral" | "pos" | "neg" | "warn";
  className?: string;
}) {
  const toneClass =
    tone === "pos" ? "text-pos" : tone === "neg" ? "text-neg" : tone === "warn" ? "text-warn" : "text-ink";
  return (
    <span className={`money ${toneClass} ${className}`}>
      {full ? pkrFull(paise) : pkrLabel(paise)}
    </span>
  );
}

/* ---------------- Badge / Chip ---------------- */

export function Badge({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: "neutral" | "pos" | "neg" | "warn" | "accent" | "studio";
}) {
  const map: Record<string, string> = {
    neutral: "bg-paper-2 text-ink-2",
    pos: "bg-pos-soft text-pos",
    neg: "bg-neg-soft text-neg",
    warn: "bg-warn-soft text-warn",
    accent: "bg-accent-soft text-accent-ink",
    studio: "bg-studio text-white",
  };
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${map[tone]}`}>
      {children}
    </span>
  );
}

/* ---------------- Button ---------------- */

export function Button({
  children,
  variant = "primary",
  type = "button",
  ...rest
}: {
  children: React.ReactNode;
  variant?: "primary" | "ghost" | "danger" | "subtle";
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const map: Record<string, string> = {
    primary: "bg-accent text-white hover:opacity-90 border border-accent",
    ghost: "bg-transparent text-ink hover:bg-paper-2 border border-line",
    subtle: "bg-paper-2 text-ink hover:bg-line border border-line",
    danger: "bg-neg text-white hover:opacity-90 border border-neg",
  };
  return (
    <button
      type={type}
      className={`press inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition disabled:opacity-50 disabled:pointer-events-none ${map[variant]} ${rest.className ?? ""}`}
      {...rest}
    >
      {children}
    </button>
  );
}

/* ---------------- Form controls ---------------- */

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-ink-2 mb-1">{label}</span>
      {children}
      {hint && <span className="block text-xs muted mt-1">{hint}</span>}
    </label>
  );
}

export const inputCls =
  "w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 transition";

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputCls} ${props.className ?? ""}`} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${inputCls} ${props.className ?? ""}`} />;
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`${inputCls} ${props.className ?? ""}`} />;
}

/* ---------------- Data table ---------------- */

export function DataTable({
  head,
  children,
}: {
  head: React.ReactNode[];
  children: React.ReactNode;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b border-line bg-paper-2">
            {head.map((h, i) => (
              <th key={i} className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-ink-2">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
    </div>
  );
}

/* ---------------- Empty state ---------------- */

export function Empty({
  title,
  body,
}: {
  title: string;
  body?: string;
}) {
  return (
    <div className="rounded-lg border border-dashed border-line-2 bg-paper-2/40 p-8 text-center">
      <p className="text-sm font-semibold text-ink-2">{title}</p>
      {body && <p className="text-xs muted mt-1 max-w-sm mx-auto">{body}</p>}
    </div>
  );
}

/* ---------------- Studio colour switcher (sets CSS var) ---------------- */

export function StudioColorContext({
  color,
  children,
}: {
  color?: string | null;
  children: React.ReactNode;
}) {
  React.useEffect(() => {
    if (color) document.documentElement.style.setProperty("--studio", color);
  }, [color]);
  return <div style={color ? { ["--studio" as string]: color } as React.CSSProperties : undefined}>{children}</div>;
}
