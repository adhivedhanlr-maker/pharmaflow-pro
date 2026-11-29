"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Download, Plus, Printer } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import {
    DepreciationSchedule, FixedAssetItem, FixedAssetRegister, accountingFetch, currentFyCode, formatAmount, formatDate, isValidAmount, todayYmd,
} from "@/lib/accounting-api";
import { downloadCsv, printReport } from "@/lib/report-export";
import { SortHeader, TablePagination, TableSearch, allRowsQuery, useServerTable } from "@/components/accounting/server-table";
import { LedgerPicker, PickedLedger } from "@/components/accounting/ledger-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const fyLabel = (code: string) => `FY 20${code.slice(0, 2)}-${code.slice(2)}`;
const fyOptions = () => {
    const cur = Number(currentFyCode().slice(0, 2));
    return Array.from({ length: 6 }, (_, i) => cur - i).map((y) => `${String(y).padStart(2, "0")}${String(y + 1).padStart(2, "0")}`);
};

const EMPTY = { name: "", purchaseDate: todayYmd(), cost: "", salvageValue: "", method: "WDV", ratePercent: "15", openingAccumulated: "", location: "", notes: "" };

export default function FixedAssetsPage() {
    const { token } = useAuth();
    const [tab, setTab] = useState<"register" | "depreciation">("register");
    const [includeDisposed, setIncludeDisposed] = useState(false);
    const [register, setRegister] = useState<FixedAssetRegister | null>(null);
    const [fy, setFy] = useState(currentFyCode());
    const [schedule, setSchedule] = useState<DepreciationSchedule | null>(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);

    const [addOpen, setAddOpen] = useState(false);
    const [form, setForm] = useState(EMPTY);
    const [assetLedger, setAssetLedger] = useState<PickedLedger | null>(null);
    const [paidFrom, setPaidFrom] = useState<PickedLedger | null>(null);
    const [disposing, setDisposing] = useState<FixedAssetItem | null>(null);
    const [disposeDate, setDisposeDate] = useState(todayYmd());
    const [disposeNote, setDisposeNote] = useState("");
    const [undoOpen, setUndoOpen] = useState(false);
    const [undoReason, setUndoReason] = useState("");

    const table = useServerTable<"name" | "ledger" | "purchaseDate" | "cost" | "accumulated" | "writtenDownValue">({ defaultSort: "purchaseDate", resetKey: `${includeDisposed}` });
    const registerQuery = (base: URLSearchParams) => {
        if (includeDisposed) base.set("includeDisposed", "true");
        return base;
    };

    const load = useCallback(async () => {
        setLoading(true);
        try {
            if (tab === "register") setRegister(await accountingFetch<FixedAssetRegister>(token, `/fixed-assets?${registerQuery(new URLSearchParams(table.query))}`));
            else setSchedule(await accountingFetch<DepreciationSchedule>(token, `/fixed-assets/schedule?fy=${fy}`));
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setLoading(false);
        }
    }, [token, tab, includeDisposed, fy, table.query]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (token) load();
    }, [token, load]);

    const addAsset = async () => {
        if (!form.name.trim()) return toast.error("Enter the asset name");
        if (!assetLedger) return toast.error("Choose the asset ledger");
        if (!form.cost || !isValidAmount(form.cost)) return toast.error("Enter the cost");
        if (!isValidAmount(form.ratePercent)) return toast.error("Enter the depreciation rate");
        setBusy(true);
        try {
            await accountingFetch(token, "/fixed-assets", {
                method: "POST",
                body: { ...form, assetLedgerId: assetLedger.id, paidFromLedgerId: paidFrom?.id, salvageValue: form.salvageValue || "0", openingAccumulated: form.openingAccumulated || "0" },
            });
            toast.success(paidFrom ? "Asset added and purchase entry posted" : "Asset added");
            setAddOpen(false);
            setForm(EMPTY);
            setAssetLedger(null);
            setPaidFrom(null);
            load();
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setBusy(false);
        }
    };

    const dispose = async () => {
        if (!disposing) return;
        setBusy(true);
        try {
            await accountingFetch(token, `/fixed-assets/${disposing.id}/dispose`, { method: "POST", body: { date: disposeDate, note: disposeNote } });
            toast.success(`${disposing.name} marked as disposed`);
            setDisposing(null);
            load();
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setBusy(false);
        }
    };

    const postDepreciation = async () => {
        setBusy(true);
        try {
            const r = await accountingFetch<{ number: string; total: string }>(token, "/fixed-assets/depreciation", { method: "POST", body: { fy } });
            toast.success(`Depreciation ₹${formatAmount(r?.total)} posted (${r?.number})`);
            load();
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setBusy(false);
        }
    };

    const undoDepreciation = async () => {
        if (!undoReason.trim()) return toast.error("Enter a reason");
        setBusy(true);
        try {
            await accountingFetch(token, `/fixed-assets/depreciation?fy=${fy}&reason=${encodeURIComponent(undoReason)}`, { method: "DELETE" });
            toast.success("Depreciation entry reversed");
            setUndoOpen(false);
            setUndoReason("");
            load();
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setBusy(false);
        }
    };

    const exportRegister = async () => {
        try {
            const d = await accountingFetch<FixedAssetRegister>(token, `/fixed-assets?${registerQuery(allRowsQuery(table))}`);
            downloadCsv("Fixed Asset Register", ["Asset", "Ledger", "Purchased", "Cost", "Method", "Rate %", "Accumulated depreciation", "Written-down value", "Status"],
                d.items.map((a) => [a.name, a.ledgerName, formatDate(a.purchaseDate), a.cost, a.method, a.ratePercent, a.accumulated, a.writtenDownValue, a.status]));
        } catch (e) {
            toast.error((e as Error).message);
        }
    };
    const printSchedule = () => {
        if (!schedule) return;
        const ok = printReport({
            title: `Depreciation Schedule — ${fyLabel(schedule.fy)}`, subtitle: `${formatDate(schedule.from)} to ${formatDate(schedule.to)}`,
            headers: ["Asset", "Method", "Rate %", "Opening WDV", "Depreciation", "Closing WDV"], numeric: [2, 3, 4, 5],
            rows: schedule.rows.map((r) => [r.name, r.method, r.ratePercent, formatAmount(r.openingWdv), formatAmount(r.depreciation), formatAmount(r.closingWdv)]),
            footer: ["Total", "", "", "", formatAmount(schedule.total), ""],
        });
        if (!ok) toast.error("Allow pop-ups for this site to print");
    };

    const fyEnded = schedule ? schedule.to < todayYmd() : false;

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
                <div className="flex rounded-md border border-slate-200 p-0.5">
                    {(["register", "depreciation"] as const).map((t) => (
                        <button key={t} type="button" onClick={() => setTab(t)}
                            className={`rounded px-3 py-1.5 text-sm font-medium ${tab === t ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}>
                            {t === "register" ? "Asset register" : "Depreciation"}
                        </button>
                    ))}
                </div>
                {tab === "register" ? (
                    <>
                        <TableSearch table={table} placeholder="Search asset, ledger, location" className="max-w-xs" />
                        <label className="flex items-center gap-2 text-sm text-slate-600"><Switch checked={includeDisposed} onCheckedChange={setIncludeDisposed} /> Show disposed</label>
                        <div className="ml-auto flex gap-2">
                            <Button variant="outline" onClick={exportRegister} disabled={!register}><Download className="mr-2 h-4 w-4" /> Excel</Button>
                            <Button onClick={() => setAddOpen(true)}><Plus className="mr-2 h-4 w-4" /> Add asset</Button>
                        </div>
                    </>
                ) : (
                    <>
                        <Select value={fy} onValueChange={setFy}>
                            <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                            <SelectContent>{fyOptions().map((c) => <SelectItem key={c} value={c}>{fyLabel(c)}</SelectItem>)}</SelectContent>
                        </Select>
                        <div className="ml-auto flex gap-2">
                            <Button variant="outline" onClick={printSchedule} disabled={!schedule}><Printer className="mr-2 h-4 w-4" /> Print</Button>
                            {schedule?.posted
                                ? <Button variant="outline" className="text-amber-700" onClick={() => setUndoOpen(true)} disabled={busy}>Undo depreciation</Button>
                                : <Button onClick={postDepreciation} disabled={busy || !fyEnded || !schedule || Number(schedule.total) === 0}>{busy ? "Posting…" : "Post depreciation"}</Button>}
                        </div>
                    </>
                )}
            </div>

            {tab === "register" ? (
                <Card>
                    <CardContent className="p-0">
                        <div className="acct-scroll">
                            <table className="w-full min-w-[860px] text-sm">
                                <thead className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500">
                                    <tr>
                                        <th className="px-3 py-2"><SortHeader table={table} field="name" label="Asset" /></th>
                                        <th className="px-3 py-2"><SortHeader table={table} field="purchaseDate" label="Purchased" /></th>
                                        <th className="px-3 py-2 text-right"><SortHeader table={table} field="cost" label="Cost (₹)" align="right" /></th>
                                        <th className="px-3 py-2">Method</th>
                                        <th className="px-3 py-2 text-right"><SortHeader table={table} field="accumulated" label="Depreciated (₹)" align="right" /></th>
                                        <th className="px-3 py-2 text-right"><SortHeader table={table} field="writtenDownValue" label="Book value (₹)" align="right" /></th>
                                        <th className="w-24 px-3 py-2" />
                                    </tr>
                                </thead>
                                <tbody>
                                    {loading || !register ? (
                                        Array.from({ length: 4 }).map((_, i) => <tr key={i}><td colSpan={7} className="px-3 py-2"><Skeleton className="h-4 w-full" /></td></tr>)
                                    ) : register.items.length === 0 ? (
                                        <tr><td colSpan={7} className="py-10 text-center text-slate-500">No fixed assets yet. Add vehicles, computers, furniture and equipment to track their depreciation.</td></tr>
                                    ) : register.items.map((a) => (
                                        <tr key={a.id} className={`border-t ${a.status === "DISPOSED" ? "text-slate-400" : ""}`}>
                                            <td className="px-3 py-2">
                                                <div className="font-medium">{a.name}</div>
                                                <div className="text-xs text-slate-400">{a.ledgerName}{a.location ? ` · ${a.location}` : ""}</div>
                                                {a.status === "DISPOSED" && <Badge variant="outline">Disposed {formatDate(a.disposedDate)}</Badge>}
                                            </td>
                                            <td className="px-3 py-2">{formatDate(a.purchaseDate)}</td>
                                            <td className="px-3 py-2 text-right font-mono">{formatAmount(a.cost)}</td>
                                            <td className="px-3 py-2">{a.method === "WDV" ? "Written-down" : "Straight line"} {Number(a.ratePercent)}%</td>
                                            <td className="px-3 py-2 text-right font-mono">{formatAmount(a.accumulated)}</td>
                                            <td className="px-3 py-2 text-right font-mono font-semibold">{formatAmount(a.writtenDownValue)}</td>
                                            <td className="px-3 py-2 text-right">
                                                {a.purchaseVoucherId && <Link href={`/app/accounting/vouchers?open=${a.purchaseVoucherId}`} className="mr-2 text-xs text-blue-600 hover:underline">Entry</Link>}
                                                {a.status === "ACTIVE" && <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => { setDisposing(a); setDisposeDate(todayYmd()); setDisposeNote(""); }}>Dispose</Button>}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                                {register && register.items.length > 0 && (
                                    <tfoot className="border-t-2 font-semibold">
                                        <tr>
                                            <td className="px-3 py-2" colSpan={2}>Total (all matching assets)</td>
                                            <td className="px-3 py-2 text-right font-mono">{formatAmount(register.totals.cost)}</td>
                                            <td />
                                            <td className="px-3 py-2 text-right font-mono">{formatAmount(register.totals.accumulated)}</td>
                                            <td className="px-3 py-2 text-right font-mono">{formatAmount(register.totals.writtenDownValue)}</td>
                                            <td />
                                        </tr>
                                    </tfoot>
                                )}
                            </table>
                        </div>
                    </CardContent>
                </Card>
            ) : null}
            {tab === "register" && <TablePagination table={table} info={register} loading={loading} noun="asset" />}
            {tab === "register" ? null : (
                <Card>
                    <CardContent className="p-0">
                        {schedule && (
                            <div className="border-b px-4 py-3 text-sm text-slate-600">
                                {schedule.posted
                                    ? <>Posted as <Link href={`/app/accounting/vouchers?open=${schedule.voucherId}`} className="font-mono text-blue-600 hover:underline">{schedule.voucherNumber}</Link> on {formatDate(schedule.to)}.</>
                                    : fyEnded ? "Not posted yet. Check the figures, then post." : `This year ends on ${formatDate(schedule.to)} — depreciation is posted after that. Figures below are for the full year.`}
                                <div className="mt-1 text-xs text-slate-400">{schedule.note}</div>
                            </div>
                        )}
                        <div className="acct-scroll">
                            <table className="w-full min-w-[760px] text-sm">
                                <thead className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500">
                                    <tr>
                                        <th className="px-3 py-2">Asset</th>
                                        <th className="px-3 py-2">Method</th>
                                        <th className="px-3 py-2 text-right">Opening value (₹)</th>
                                        <th className="px-3 py-2 text-right">Depreciation (₹)</th>
                                        <th className="px-3 py-2 text-right">Closing value (₹)</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {loading || !schedule ? (
                                        Array.from({ length: 4 }).map((_, i) => <tr key={i}><td colSpan={5} className="px-3 py-2"><Skeleton className="h-4 w-full" /></td></tr>)
                                    ) : schedule.rows.length === 0 ? (
                                        <tr><td colSpan={5} className="py-10 text-center text-slate-500">No assets in this year.</td></tr>
                                    ) : schedule.rows.map((r) => (
                                        <tr key={r.assetId} className="border-t">
                                            <td className="px-3 py-2">{r.name}{r.daysHeld !== null && r.daysHeld < 365 && <div className="text-xs text-slate-400">{r.daysHeld} days in this year</div>}</td>
                                            <td className="px-3 py-2">{r.method} {Number(r.ratePercent)}%</td>
                                            <td className="px-3 py-2 text-right font-mono">{formatAmount(r.openingWdv)}</td>
                                            <td className="px-3 py-2 text-right font-mono font-semibold">{formatAmount(r.depreciation)}</td>
                                            <td className="px-3 py-2 text-right font-mono">{formatAmount(r.closingWdv)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                                {schedule && schedule.rows.length > 0 && (
                                    <tfoot className="border-t-2 font-semibold">
                                        <tr><td className="px-3 py-2" colSpan={3}>Total depreciation</td><td className="px-3 py-2 text-right font-mono">{formatAmount(schedule.total)}</td><td /></tr>
                                    </tfoot>
                                )}
                            </table>
                        </div>
                    </CardContent>
                </Card>
            )}

            {/* Add asset */}
            <Dialog open={addOpen} onOpenChange={(o) => !busy && setAddOpen(o)}>
                <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
                    <DialogHeader>
                        <DialogTitle>Add fixed asset</DialogTitle>
                        <DialogDescription>Choose &quot;Paid from&quot; to also post the purchase entry. Leave it empty for assets already in your opening balances.</DialogDescription>
                    </DialogHeader>
                    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); addAsset(); }}>
                        <div className="space-y-1.5"><Label htmlFor="fa-name">Asset name</Label><Input id="fa-name" value={form.name} autoFocus onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Delivery van KL-14 1234" /></div>
                        <div className="space-y-1.5"><Label>Asset ledger</Label><LedgerPicker value={assetLedger} onChange={setAssetLedger} placeholder="Vehicles, Furniture and Fixtures…" /></div>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1.5"><Label htmlFor="fa-date">Purchase date</Label><Input id="fa-date" type="date" value={form.purchaseDate} max={todayYmd()} onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })} /></div>
                            <div className="space-y-1.5"><Label htmlFor="fa-cost">Cost (₹)</Label><Input id="fa-cost" inputMode="decimal" className="text-right font-mono" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} /></div>
                        </div>
                        <div className="grid grid-cols-3 gap-3">
                            <div className="space-y-1.5">
                                <Label>Method</Label>
                                <Select value={form.method} onValueChange={(v) => setForm({ ...form, method: v })}>
                                    <SelectTrigger><SelectValue /></SelectTrigger>
                                    <SelectContent><SelectItem value="WDV">Written-down</SelectItem><SelectItem value="SLM">Straight line</SelectItem></SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-1.5"><Label htmlFor="fa-rate">Rate %</Label><Input id="fa-rate" inputMode="decimal" value={form.ratePercent} onChange={(e) => setForm({ ...form, ratePercent: e.target.value })} /></div>
                            <div className="space-y-1.5"><Label htmlFor="fa-salv">Salvage (₹)</Label><Input id="fa-salv" inputMode="decimal" value={form.salvageValue} placeholder="0" onChange={(e) => setForm({ ...form, salvageValue: e.target.value })} /></div>
                        </div>
                        <div className="space-y-1.5"><Label>Paid from (optional)</Label><LedgerPicker value={paidFrom} onChange={setPaidFrom} placeholder="Cash / bank / supplier" /></div>
                        <div className="space-y-1.5"><Label htmlFor="fa-open">Depreciation already charged before the books start (₹)</Label><Input id="fa-open" inputMode="decimal" value={form.openingAccumulated} placeholder="0" onChange={(e) => setForm({ ...form, openingAccumulated: e.target.value })} /></div>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1.5"><Label htmlFor="fa-loc">Location</Label><Input id="fa-loc" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></div>
                            <div className="space-y-1.5"><Label htmlFor="fa-notes">Notes</Label><Input id="fa-notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
                        </div>
                        <DialogFooter>
                            <Button type="button" variant="outline" onClick={() => setAddOpen(false)} disabled={busy}>Cancel</Button>
                            <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Add asset"}</Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            {/* Dispose */}
            <Dialog open={disposing !== null} onOpenChange={(o) => { if (!o && !busy) setDisposing(null); }}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Dispose {disposing?.name}?</DialogTitle>
                        <DialogDescription>Depreciation stops after this date. Record any sale money and profit or loss on sale with a Journal voucher.</DialogDescription>
                    </DialogHeader>
                    <div className="space-y-1.5"><Label htmlFor="d-date">Date sold / scrapped</Label><Input id="d-date" type="date" value={disposeDate} max={todayYmd()} onChange={(e) => setDisposeDate(e.target.value)} className="w-48" /></div>
                    <div className="space-y-1.5"><Label htmlFor="d-note">Note</Label><Textarea id="d-note" rows={2} value={disposeNote} onChange={(e) => setDisposeNote(e.target.value)} /></div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setDisposing(null)} disabled={busy}>Back</Button>
                        <Button variant="destructive" onClick={dispose} disabled={busy}>Mark disposed</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Undo depreciation */}
            <Dialog open={undoOpen} onOpenChange={(o) => !busy && setUndoOpen(o)}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Undo depreciation for {fyLabel(fy)}?</DialogTitle>
                        <DialogDescription>The entry is reversed (kept on record) so you can correct rates and post again. Not possible if the year is closed.</DialogDescription>
                    </DialogHeader>
                    <div className="space-y-1.5"><Label htmlFor="u-reason">Reason</Label><Textarea id="u-reason" rows={2} value={undoReason} onChange={(e) => setUndoReason(e.target.value)} /></div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setUndoOpen(false)} disabled={busy}>Back</Button>
                        <Button variant="destructive" onClick={undoDepreciation} disabled={busy}>Undo</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
