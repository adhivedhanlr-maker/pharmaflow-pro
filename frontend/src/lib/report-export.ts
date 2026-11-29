/**
 * Export / print helpers for accounting reports.
 * CSV opens directly in Excel. Print opens a clean page (no sidebar) that the browser can print or save as PDF.
 */

export type Cell = string | number | null | undefined;

function csvCell(value: Cell): string {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Downloads rows as a CSV file (Excel-compatible, UTF-8 with BOM so ₹ and Indian names show correctly). */
export function downloadCsv(filename: string, headers: string[], rows: Cell[][]) {
    const lines = [headers, ...rows].map((r) => r.map(csvCell).join(","));
    const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const escapeHtml = (s: Cell) =>
    String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Opens the print window straight away (on the click), so pop-up blockers allow it even if data loads first. */
export function openPrintWindow(): Window | null {
    const win = window.open("", "_blank", "width=1000,height=800");
    win?.document.write("<p style=\"font-family:system-ui;padding:24px;color:#475569\">Preparing report…</p>");
    return win;
}

/**
 * Fills a print-ready page with a title, subtitle and table, then opens the print dialog.
 * Pass a window from openPrintWindow() when data is fetched first. `numeric` lists column indexes to
 * right-align. Returns false if the browser blocked the window.
 */
export function printReport(opts: { title: string; subtitle?: string; headers: string[]; rows: Cell[][]; numeric?: number[]; footer?: Cell[] }, existing?: Window | null): boolean {
    const win = existing ?? window.open("", "_blank", "width=1000,height=800");
    if (!win) return false;
    const align = (i: number) => (opts.numeric?.includes(i) ? ' style="text-align:right"' : "");
    const row = (cells: Cell[], tag = "td") => `<tr>${cells.map((c, i) => `<${tag}${align(i)}>${escapeHtml(c)}</${tag}>`).join("")}</tr>`;
    win.document.open();
    win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(opts.title)}</title>
<style>
  body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:12px;color:#0f172a;margin:24px}
  h1{font-size:18px;margin:0 0 4px} p{margin:0 0 16px;color:#475569}
  table{width:100%;border-collapse:collapse} th,td{border-bottom:1px solid #e2e8f0;padding:6px 8px;text-align:left;vertical-align:top}
  th{background:#f8fafc;font-size:11px;text-transform:uppercase;color:#475569} tfoot td{font-weight:700;border-top:2px solid #0f172a}
  @media print{body{margin:0}}
</style></head><body>
<h1>${escapeHtml(opts.title)}</h1>${opts.subtitle ? `<p>${escapeHtml(opts.subtitle)}</p>` : ""}
<table><thead>${row(opts.headers, "th")}</thead><tbody>${opts.rows.map((r) => row(r)).join("")}</tbody>
${opts.footer ? `<tfoot>${row(opts.footer)}</tfoot>` : ""}</table>
<script>window.onload=function(){window.print();}</script></body></html>`);
    win.document.close();
    return true;
}
