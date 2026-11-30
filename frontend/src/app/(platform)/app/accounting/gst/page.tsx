"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Download, Info, Printer } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { GstSummary, accountingFetch, formatAmount, formatDate, todayYmd } from "@/lib/accounting-api";
import { downloadCsv, printReport } from "@/lib/report-export";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const monthStart = () => `${todayYmd().slice(0, 8)}01`;

export default function GstPage() {
    const { token } = useAuth();
    const [from, setFrom] = useState(monthStart());
    const [to, setTo] = useState(todayYmd());
    const [data, setData] = useState<GstSummary | null>(null);
    const [loading, setLoading] = useState(true);
    const [confirm, setConfirm] = useState(false);
    const [posting, setPosting] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            setData(await accountingFetch<GstSummary>(token, `/gst/summary?from=${from}&to=${to}`));
        } catch (e) {
            toast.error((e as Error).message);
            setData(null);
        } finally {
            setLoading(false);
        }
    }, [token, from, to]);

    useEffect(() => {
        if (token) load();
    }, [token, load]);

    const postSetOff = async () => {
        setPosting(true);
        try {
            const v = await accountingFetch<{ number: string }>(token, "/gst/set-off", { method: "POST", body: { to } });
            toast.success(`Set-off posted (${v?.number})`);
            setConfirm(false);
            load();
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setPosting(false);
        }
    };

    const headers = ["Head", "Output: opening", "on sales", "less returns", "paid/adjusted", "Output closing", "Input: opening", "on purchases", "less returns", "used/adjusted", "Input closing"];
    const rows = () => (data?.heads ?? []).map((h) => [h.head, h.output.opening, h.output.onSales, h.output.onReturns, h.output.paidOrAdjusted, h.output.closing, h.input.opening, h.input.onPurchases, h.input.onReturns, h.input.usedOrAdjusted, h.input.closing]);
    const exportCsv = () => data && downloadCsv(`GST summary ${data.from} to ${data.to}`, headers, rows());
    const print = () => {
        if (!data) return;
        const ok = printReport({
            title: "GST Summary (from the books)", subtitle: `${formatDate(data.from)} to ${formatDate(data.to)} · GST not claimable: ₹${formatAmount(data.ineligibleItc)}`,
            headers, rows: rows().map((r) => r.map((c, i) => (i === 0 ? c : formatAmount(c)))), numeric: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
        });
        if (!ok) toast.error("Allow pop-ups for this site to print");
    };

    const ledgerLink = (id: string) => `/app/accounting/books/ledger?ledgerId=${id}&from=${from}&to=${to}`;

    return (
        <div className="space-y-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-end">
                <div className="space-y-1.5"><Label htmlFor="g-from">From</Label><Input id="g-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
                <div className="space-y-1.5"><Label htmlFor="g-to">To</Label><Input id="g-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
                <div className="flex gap-2 md:ml-auto">
                    <Button variant="outline" onClick={exportCsv} disabled={!data}><Download className="mr-2 h-4 w-4" /> Excel</Button>
                    <Button variant="outline" onClick={print} disabled={!data}><Printer className="mr-2 h-4 w-4" /> Print</Button>
                </div>
            </div>

            <div className="flex items-start gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm text-blue-900">
                <Info className="mt-0.5 h-4 w-4 shrink-0" />
                <span>These figures come from your books. Match them with GSTR-1 / GSTR-3B before filing on the GST portal — this app does not file returns. Invoice-wise and HSN detail is in <Link href="/app/reports" className="font-medium underline">Reports</Link>.</span>
            </div>

            {loading || !data ? (
                <Skeleton className="h-72 w-full" />
            ) : (
                <>
                    <Card>
                        <CardContent className="p-0">
                            <div className="acct-scroll">
                                <table className="w-full min-w-[760px] text-sm">
                                    <thead className="border-b bg-slate-50 text-xs uppercase text-slate-500">
                                        <tr>
                                            <th className="px-3 py-2 text-left">Head</th>
                                            <th className="px-3 py-2 text-right">Output tax on sales</th>
                                            <th className="px-3 py-2 text-right">Less: sales returns</th>
                                            <th className="px-3 py-2 text-right">Input credit on purchases</th>
                                            <th className="px-3 py-2 text-right">Less: purchase returns</th>
                                            <th className="px-3 py-2 text-right">Net for period</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {data.heads.map((h) => (
                                            <tr key={h.head} className="border-b border-slate-100">
                                                <td className="px-3 py-2 font-semibold">{h.head}</td>
                                                <td className="px-3 py-2 text-right font-mono">{formatAmount(h.output.onSales)}</td>
                                                <td className="px-3 py-2 text-right font-mono">{formatAmount(h.output.onReturns)}</td>
                                                <td className="px-3 py-2 text-right font-mono">{formatAmount(h.input.onPurchases)}</td>
                                                <td className="px-3 py-2 text-right font-mono">{formatAmount(h.input.onReturns)}</td>
                                                <td className={`px-3 py-2 text-right font-mono font-semibold ${Number(h.netForPeriod) < 0 ? "text-emerald-700" : ""}`}>{formatAmount(h.netForPeriod)}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </CardContent>
                    </Card>

                    <div className="grid gap-4 lg:grid-cols-2">
                        <Card>
                            <CardHeader>
                                <CardTitle className="text-base">Balances on {formatDate(data.to)}</CardTitle>
                                <CardDescription>Tax payable (output) and credit available (input), including earlier periods.</CardDescription>
                            </CardHeader>
                            <CardContent className="space-y-1 text-sm">
                                {data.heads.map((h) => (
                                    <div key={h.head} className="grid grid-cols-3 gap-2 border-b border-slate-100 py-1.5">
                                        <span className="font-medium">{h.head}</span>
                                        <Link href={ledgerLink(h.output.ledgerId)} className="text-right font-mono hover:underline">Payable {formatAmount(h.output.closing)}</Link>
                                        <Link href={ledgerLink(h.input.ledgerId)} className="text-right font-mono hover:underline">Credit {formatAmount(h.input.closing)}</Link>
                                    </div>
                                ))}
                                <div className="flex justify-between pt-2 text-amber-800">
                                    <span>GST not claimable (added to purchase cost)</span>
                                    <span className="font-mono">{formatAmount(data.ineligibleItc)}</span>
                                </div>
                            </CardContent>
                        </Card>

                        <Card>
                            <CardHeader>
                                <CardTitle className="text-base">Set-off of input credit</CardTitle>
                                <CardDescription>
                                    Worked out by GST rules: IGST credit first (against IGST, then CGST, then SGST); CGST credit against CGST, then IGST;
                                    SGST credit against SGST, then IGST. CGST and SGST never cross.
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="space-y-2 text-sm">
                                {data.setOff.steps.length === 0 ? (
                                    <p className="text-slate-500">Nothing to set off on {formatDate(data.setOff.asOf)}.</p>
                                ) : data.setOff.steps.map((s, i) => (
                                    <div key={i} className="flex justify-between"><span>{s.credit} credit → {s.liability} payable</span><span className="font-mono">{formatAmount(s.amount)}</span></div>
                                ))}
                                <div className="border-t pt-2">
                                    {(["IGST", "CGST", "SGST"] as const).map((h) => (
                                        <div key={h} className="flex justify-between text-slate-600">
                                            <span>{h}: pay in cash</span>
                                            <span className="font-mono">{formatAmount(data.setOff.cashPayable[h])}{Number(data.setOff.creditCarriedForward[h]) > 0 && <span className="ml-2 text-emerald-700">(credit left {formatAmount(data.setOff.creditCarriedForward[h])})</span>}</span>
                                        </div>
                                    ))}
                                    <div className="mt-1 flex justify-between font-semibold"><span>Total cash payable</span><span className="font-mono">₹{formatAmount(data.setOff.totalCashPayable)}</span></div>
                                </div>
                                <Button onClick={() => setConfirm(true)} disabled={data.setOff.steps.length === 0}>Post set-off entry</Button>
                                <p className="text-xs text-slate-500">Record the cash payment with a Payment voucher (Dr Output CGST/SGST/IGST, Cr Bank) after paying on the portal.</p>
                            </CardContent>
                        </Card>
                    </div>
                </>
            )}

            <Dialog open={confirm} onOpenChange={(o) => !posting && setConfirm(o)}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Post GST set-off dated {formatDate(to)}?</DialogTitle>
                        <DialogDescription>A GST Adjustment voucher is posted moving input credit against output tax as shown. It can be cancelled (reversed) later from Vouchers.</DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setConfirm(false)} disabled={posting}>Back</Button>
                        <Button onClick={postSetOff} disabled={posting}>{posting ? "Posting…" : "Post set-off"}</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
