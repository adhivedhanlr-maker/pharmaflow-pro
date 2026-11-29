"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Download, Printer } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import {
    BalanceSheet, STOCK_SOURCE_LABELS, StatementSection, accountingFetch, financialYearStart, formatAmount, formatDate, todayYmd,
} from "@/lib/accounting-api";
import { Cell, downloadCsv, printReport } from "@/lib/report-export";
import { StatementSectionBlock } from "@/components/accounting/statement-section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";

export default function BalanceSheetPage() {
    const { token } = useAuth();
    const [asOf, setAsOf] = useState(todayYmd());
    const [data, setData] = useState<BalanceSheet | null>(null);
    const [loading, setLoading] = useState(true);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            setData(await accountingFetch<BalanceSheet>(token, `/statements/balance-sheet?asOf=${asOf}`));
        } catch (e) {
            toast.error((e as Error).message);
            setData(null);
        } finally {
            setLoading(false);
        }
    }, [token, asOf]);

    useEffect(() => {
        if (token) load();
    }, [token, load]);

    const ledgerLink = (id: string) => `/app/accounting/books/ledger?ledgerId=${id}&from=${financialYearStart()}&to=${asOf}`;

    const rows = (s: StatementSection): Cell[][] =>
        s.groups.flatMap((g) => [[g.name, "", g.total], ...g.lines.map((l) => [`   ${l.name}`, l.amount, ""])]);
    const exportRows = (): Cell[][] => {
        if (!data) return [];
        return [
            ["CAPITAL & LIABILITIES", "", ""],
            ...rows(data.capital),
            [data.profitAndLoss.label, "", data.profitAndLoss.amount],
            ...(Number(data.openingDifference) !== 0 ? [["Difference in opening balances", "", data.openingDifference]] : []),
            ...rows(data.liabilities),
            ["Total", "", data.totals.liabilities],
            ["", "", ""],
            ["ASSETS", "", ""],
            ...rows(data.assets),
            ["Total", "", data.totals.assets],
        ];
    };
    const exportCsv = () => data && downloadCsv(`Balance Sheet as at ${data.asOf}`, ["Particulars", "Amount", "Total"], exportRows());
    const print = () => {
        if (!data) return;
        const ok = printReport({
            title: "Balance Sheet", subtitle: `As at ${formatDate(data.asOf)}`,
            headers: ["Particulars", "Amount (₹)", "Total (₹)"], numeric: [1, 2],
            rows: exportRows().map(([a, b, c]) => [a, b ? formatAmount(b as string) : "", c ? formatAmount(c as string) : ""]),
        });
        if (!ok) toast.error("Allow pop-ups for this site to print");
    };

    const pl = Number(data?.profitAndLoss.amount ?? 0);
    const diff = Number(data?.openingDifference ?? 0);

    return (
        <div className="space-y-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-end">
                <div className="space-y-1.5">
                    <Label htmlFor="bs-asof">As at</Label>
                    <Input id="bs-asof" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
                </div>
                <div className="flex gap-2 md:ml-auto">
                    <Button variant="outline" onClick={exportCsv} disabled={!data}><Download className="mr-2 h-4 w-4" /> Excel</Button>
                    <Button variant="outline" onClick={print} disabled={!data}><Printer className="mr-2 h-4 w-4" /> Print</Button>
                </div>
            </div>

            {loading || !data ? (
                <div className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-96 w-full" /><Skeleton className="h-96 w-full" /></div>
            ) : (
                <>
                    {data.balanced && diff === 0 ? (
                        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
                            <CheckCircle2 className="h-4 w-4" /> Balanced: both sides total ₹{formatAmount(data.totals.assets)}.
                        </div>
                    ) : (
                        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                            <span>
                                The opening balances entered in Ledger Masters do not balance (difference ₹{formatAmount(Math.abs(diff))}).
                                It is shown below as its own line, not hidden. Correct the openings (often capital, bank or stock is missing) to remove it.
                            </span>
                        </div>
                    )}
                    <div className="grid gap-4 lg:grid-cols-2">
                        <Card>
                            <CardContent className="pt-6">
                                <div className="mb-2 border-b pb-2 font-semibold uppercase tracking-wide text-slate-500">Capital &amp; Liabilities</div>
                                <StatementSectionBlock section={data.capital} ledgerLink={ledgerLink} />
                                <div className="flex justify-between py-1.5 pl-3 text-sm">
                                    <span className="font-medium">{data.profitAndLoss.label}</span>
                                    <span className={`font-mono ${pl < 0 ? "text-red-600" : ""}`}>{formatAmount(data.profitAndLoss.amount)}</span>
                                </div>
                                {diff !== 0 && (
                                    <div className="flex justify-between py-1.5 pl-3 text-sm text-amber-800">
                                        <span>Difference in opening balances</span><span className="font-mono">{formatAmount(data.openingDifference)}</span>
                                    </div>
                                )}
                                <StatementSectionBlock section={data.liabilities} ledgerLink={ledgerLink} />
                                <div className="mt-2 flex justify-between border-t-2 pt-2 font-bold"><span>Total</span><span className="font-mono">₹{formatAmount(data.totals.liabilities)}</span></div>
                            </CardContent>
                        </Card>
                        <Card>
                            <CardContent className="pt-6">
                                <div className="mb-2 border-b pb-2 font-semibold uppercase tracking-wide text-slate-500">Assets</div>
                                <StatementSectionBlock section={data.assets} ledgerLink={ledgerLink} hideTitle />
                                <p className="pl-3 text-xs text-slate-400">Closing stock: {STOCK_SOURCE_LABELS[data.closingStock.source]}</p>
                                <div className="mt-2 flex justify-between border-t-2 pt-2 font-bold"><span>Total</span><span className="font-mono">₹{formatAmount(data.totals.assets)}</span></div>
                            </CardContent>
                        </Card>
                    </div>
                </>
            )}
        </div>
    );
}
