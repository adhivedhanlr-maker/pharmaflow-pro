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

// ── Company header on printed reports (same details as the GST reports: Settings → Business Profile) ──

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

export interface PrintCompany {
    companyName: string;
    address?: string;
    phone?: string;
    email?: string;
    gstin?: string;
    panNo?: string;
    dlNo?: string;
    fssaiNo?: string;
}

let printCompany: { token: string; company: PrintCompany } | null = null;
let loadingCompany: { token: string; promise: Promise<void> } | null = null;

/**
 * Loads the company details once per login so every printed report can show them.
 * Called when the Accounting section opens; failures just mean no company header.
 */
export function loadPrintCompany(token: string | null): Promise<void> {
    if (!token) return Promise.resolve();
    if (printCompany?.token === token) return Promise.resolve();
    if (loadingCompany?.token === token) return loadingCompany.promise;
    const promise = (async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
            const [profileRes, brandingRes] = await Promise.all([
                fetch(`${API_BASE}/business-profile`, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal }),
                fetch(`${API_BASE}/public/tenant-branding?host=${encodeURIComponent(window.location.host)}`, { signal: controller.signal }),
            ]);
            const profile = profileRes.ok ? await profileRes.json().catch(() => null) : null;
            const branding = brandingRes.ok ? await brandingRes.json().catch(() => null) : null;
            const companyName = profile?.companyName || branding?.companyName || "";
            if (companyName) {
                printCompany = {
                    token,
                    company: {
                        companyName,
                        address: profile?.address || branding?.address || "",
                        phone: profile?.phone || "",
                        email: profile?.email || "",
                        gstin: profile?.gstin || "",
                        panNo: profile?.panNo || "",
                        dlNo: profile?.dlNo || "",
                        fssaiNo: profile?.fssaiNo || "",
                    },
                };
            }
        } catch {
            // No company header if the details can't be loaded — the report still prints
        } finally {
            clearTimeout(timer);
            loadingCompany = null;
        }
    })();
    loadingCompany = { token, promise };
    return promise;
}

function companyHeader(): string {
    const c = printCompany?.company;
    if (!c) return "";
    const meta = [
        c.phone && `Ph: ${c.phone}`,
        c.email,
        c.gstin && `GSTIN: ${c.gstin}`,
        c.panNo && `PAN: ${c.panNo}`,
        c.dlNo && `DL No: ${c.dlNo}`,
        c.fssaiNo && `FSSAI: ${c.fssaiNo}`,
    ].filter(Boolean).join("  |  ");
    return `<div class="company">
  <div class="company-name">${escapeHtml(c.companyName)}</div>
  ${c.address ? `<div class="company-sub">${escapeHtml(c.address)}</div>` : ""}
  ${meta ? `<div class="company-sub">${escapeHtml(meta)}</div>` : ""}
</div>`;
}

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
  .company{border:2px solid #0f172a;padding:8px 12px;margin-bottom:10px;text-align:center}
  .company-name{font-size:20px;font-weight:900;text-transform:uppercase;letter-spacing:1px}
  .company-sub{font-size:10px;color:#334155;margin-top:2px}
  .report-head{text-align:center;margin-bottom:12px} .report-head h1{text-transform:uppercase;letter-spacing:.5px}
  .report-head p{margin:0} .generated{font-size:10px;color:#64748b;margin-top:2px}
  @media print{body{margin:0}}
</style></head><body>
${companyHeader()}
<div class="report-head"><h1>${escapeHtml(opts.title)}</h1>${opts.subtitle ? `<p>${escapeHtml(opts.subtitle)}</p>` : ""}<div class="generated">Generated: ${escapeHtml(new Date().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }))}</div></div>
<table><thead>${row(opts.headers, "th")}</thead><tbody>${opts.rows.map((r) => row(r)).join("")}</tbody>
${opts.footer ? `<tfoot>${row(opts.footer)}</tfoot>` : ""}</table>
<script>window.onload=function(){window.print();}</script></body></html>`);
    win.document.close();
    return true;
}
