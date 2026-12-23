import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { Condition, PaymentMethod, SaleStatus, UnitStatus } from "./types";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** `2026-08-12` -> `12 Aug 2026`. Dates from the backend are already local. */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "-";
  const date = new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${formatDate(iso)}, ${date.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

/** "3 days ago", "in 2 days" - used for bill due dates and stock age. */
export function relativeDays(days: number): string {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${Math.abs(days)} days ago`;
}

export function todayISO(): string {
  const now = new Date();
  const offset = now.getTimezoneOffset();
  return new Date(now.getTime() - offset * 60_000).toISOString().slice(0, 10);
}

export function monthStartISO(monthsBack = 0): string {
  const now = new Date();
  const date = new Date(now.getFullYear(), now.getMonth() - monthsBack, 1);
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 10);
}

export function daysAgoISO(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 10);
}

export const CONDITION_LABELS: Record<Condition, string> = {
  new: "New",
  open_box: "Open Box",
  refurbished: "Refurbished",
  used_a: "Used - A grade",
  used_b: "Used - B grade",
  used_c: "Used - C grade",
};

export const CONDITION_SHORT: Record<Condition, string> = {
  new: "New",
  open_box: "Open Box",
  refurbished: "Refurb",
  used_a: "Used A",
  used_b: "Used B",
  used_c: "Used C",
};

export const STATUS_LABELS: Record<UnitStatus, string> = {
  in_stock: "In stock",
  reserved: "Reserved",
  sold: "Sold",
  damaged: "Damaged",
  written_off: "Written off",
  returned_to_supplier: "Returned to supplier",
};

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cash: "Cash",
  bank: "Bank transfer",
  jazzcash: "JazzCash",
  easypaisa: "Easypaisa",
};

export const SALE_STATUS_LABELS: Record<SaleStatus, string> = {
  completed: "Completed",
  partially_returned: "Part returned",
  returned: "Returned",
  voided: "Voided",
};

/** Build the one-line description used in lists and on invoices. */
export function unitTitle(u: {
  brand: string;
  series: string;
  cpu?: string | null;
  ram_gb?: number | null;
  storage_gb?: number | null;
  storage_type?: string | null;
}): string {
  const parts = [`${u.brand} ${u.series}`];
  if (u.cpu) parts.push(u.cpu);
  if (u.ram_gb) parts.push(`${u.ram_gb}GB RAM`);
  if (u.storage_gb) parts.push(`${u.storage_gb}GB ${u.storage_type ?? ""}`.trim());
  return parts.join(" / ");
}

/** Escape a value for CSV output. */
function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Turn rows into a CSV string and hand it to the browser as a download. */
export function downloadCsv(filename: string, headers: string[], rows: unknown[][]) {
  const body = [headers.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))].join(
    "\n",
  );
  // The BOM makes Excel open UTF-8 correctly, which matters for the Rs symbol.
  const blob = new Blob([`﻿${body}`], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (...args: A) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}
