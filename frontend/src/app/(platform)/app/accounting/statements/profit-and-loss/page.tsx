"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Download, Printer } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import {
    ProfitAndLoss, STOCK_SOURCE_LABELS, accountingFetch, financialYearStart, formatAmount, formatDate, todayYmd,
} from "@/lib/accounting-api";
import { Cell, downloadCsv, printReport } from "@/lib/report-export";
import { StatementSectionBlock } from "@/components/accounting/statement-section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";

function Row({ label, value, strong, note, negativeRed = true }: { label: string; value: string; strong?: boolean; note?: string; negativeRed?: boolean }) {
    const n = Number(value);
    return (
        <div className={`flex items-baseline justify-between py-1.5 ${strong ? "border-t font-semibold text-slate-900" : "text-sm text-slate-700"}`}>
            <span>{label}{note && <span className="ml-2 text-xs font-normal text-slate-400">({note})</span>}</span>
            <span className={`font-mono ${negativeRed && n < 0 ? "text-red-600" : ""}`}>{formatAmount(value)}</span>
        </div>
    );
}

export default function ProfitAndLossPage() {
    const { token } = useAuth();
    const [from, setFrom] = useState(financialYearStart());
    const [to, setTo] = useState(todayYmd());
    const [data, setData] = useState<ProfitAndLoss | null>(null);
    const [loading, setLoading] = useState(true);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            setData(await accountingFetch<ProfitAndLoss>(token, `/statements/profit-and-loss?from=${from}&to=${to}`));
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

    const ledgerLink = (id: string) => `/app/accounting/books/ledger?ledgerId=${id}&from=${from}&to=${to}`;

    const exportRows = (): Cell[][] => {
        if (!data) return [];
        const s = data.summary;
        const sec = (k: keyof ProfitAndLoss["sections"]) =>
            data.sections[k].groups.flatMap((g) => g.lines.map((l) => [`   ${l.name}`, l.amount] as Cell[]));
        const gp = Number(s.grossProfit), np = Number(s.netProfit);
        return [
            ["Net sales", s.netSales], ...sec("sales"),
            ["Direct incomes", s.directIncome], ...sec("directIncome"),
            ["Opening stock", data.stock.opening.value],
            ["Purchases", data.sections.purchases.total], ...sec("purchases"),
            ["Direct expenses", data.sections.directExpenses.total], ...sec("directExpenses"),
            ["Less: Closing stock", data.stock.closing.value],
            ["Cost of goods sold", s.costOfGoodsSold],
            [gp >= 0 ? "Gross profit" : "Gross loss", s.grossProfit],
            ["Other income", s.otherIncome], ...sec("otherIncome"),
            ["Operating expenses", s.operatingExpenses], ...sec("operatingExpenses"),
            ["Depreciation", s.depreciation],
            ["Interest expenses", s.interest],
            [np >= 0 ? "Net profit" : "Net loss", s.netProfit],
        ];
    };
    const exportCsv = () => data && downloadCsv(`Profit and Loss ${data.from} to ${data.to}`, ["Particulars", "Amount"], exportRows());
    const print = () => {
        if (!data) return;
        const ok = printReport({
            title: "Profit & Loss Account", subtitle: `${formatDate(data.from)} to ${formatDate(data.to)}`,
            headers: ["Particulars", "Amount (₹)"], numeric: [1],
            rows: exportRows().map(([a, b]) => [a, formatAmount(b as string)]),
        });
        if (!ok) toast.error("Allow pop-ups for this site to print");
    };

    const s = data?.summary;
    const gp = Number(s?.grossProfit ?? 0);
    const np = Number(s?.netProfit ?? 0);

    return (
        <div className="space-y-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-end">
                <div className="space-y-1.5">
                    <Label htmlFor="pl-from">From</Label>
                    <Input id="pl-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor="pl-to">To</Label>
                    <Input id="pl-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
                </div>
                <div className="flex gap-2 md:ml-auto">
                    <Button variant="outline" onClick={exportCsv} disabled={!data}><Download className="mr-2 h-4 w-4" /> Excel</Button>
                    <Button variant="outline" onClick={print} disabled={!data}><Printer className="mr-2 h-4 w-4" /> Print</Button>
                </div>
            </div>

            {loading || !data || !s ? (
                <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
                    <Skeleton className="h-96 w-full" />
                    <Skeleton className="h-64 w-full" />
                </div>
            ) : (
                <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
                    <Card>
                        <CardContent className="space-y-1 pt-6">
                            <div className="mb-2 text-sm text-slate-500">{formatDate(data.from)} to {formatDate(data.to)}</div>

                            <StatementSectionBlock section={{ ...data.sections.sales, title: "Net sales" }} ledgerLink={ledgerLink} />
                            <StatementSectionBlock section={data.sections.directIncome} ledgerLink={ledgerLink} />

                            <div className="mt-2 rounded-md bg-slate-50 px-3 py-1">
                                <div className="py-1 text-sm font-semibold text-slate-900">Cost of goods sold</div>
                                <Row label="Opening stock" value={data.stock.opening.value} note={STOCK_SOURCE_LABELS[data.stock.opening.source]} />
                                <StatementSectionBlock section={{ ...data.sections.purchases, title: "Add: Purchases" }} ledgerLink={ledgerLink} />
                                <StatementSectionBlock section={{ ...data.sections.directExpenses, title: "Add: Direct expenses" }} ledgerLink={ledgerLink} />
                                <Row label="Less: Closing stock" value={data.stock.closing.value} note={STOCK_SOURCE_LABELS[data.stock.closing.source]} negativeRed={false} />
                                <Row label="Cost of goods sold" value={s.costOfGoodsSold} strong />
                            </div>
                            {data.stock.closing.source === "ESTIMATE" && (
                                <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
                                    Closing stock for {formatDate(data.to)} is an estimate from today&apos;s stock.{" "}
                                    <Link href="/app/accounting/statements/closing-stock" className="font-medium underline">Enter the counted value</Link> for an exact result.
                                </p>
                            )}

                            <Row label={gp >= 0 ? "Gross profit" : "Gross loss"} value={s.grossProfit} strong />

                            <StatementSectionBlock section={data.sections.otherIncome} ledgerLink={ledgerLink} />
                            <StatementSectionBlock section={data.sections.operatingExpenses} ledgerLink={ledgerLink} />
                            <StatementSectionBlock section={data.sections.depreciation} ledgerLink={ledgerLink} />
                            <StatementSectionBlock section={data.sections.interest} ledgerLink={ledgerLink} />

                            <div className={`mt-2 flex items-baseline justify-between rounded-md px-3 py-2 text-lg font-bold ${np >= 0 ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
                                <span>{np >= 0 ? "Net profit" : "Net loss"}</span>
                                <span className="font-mono">₹{formatAmount(Math.abs(np))}</span>
                            </div>
                        </CardContent>
                    </Card>

                    <Card className="h-fit">
                        <CardContent className="space-y-1 pt-6">
                            <div className="mb-2 text-sm font-semibold text-slate-900">Summary</div>
                            <Row label="Net sales" value={s.netSales} />
                            <Row label="Cost of goods sold" value={s.costOfGoodsSold} />
                            <Row label={gp >= 0 ? "Gross profit" : "Gross loss"} value={s.grossProfit} strong />
                            <Row label="Other income" value={s.otherIncome} />
                            <Row label="Operating expenses" value={s.operatingExpenses} />
                            <Row label="Depreciation" value={s.depreciation} />
                            <Row label="Interest" value={s.interest} />
                            <Row label={np >= 0 ? "Net profit" : "Net loss"} value={s.netProfit} strong />
                            {Number(s.netSales) > 0 && (
                                <p className="pt-2 text-xs text-slate-500">
                                    Gross margin {((gp / Number(s.netSales)) * 100).toFixed(1)}% · Net margin {((np / Number(s.netSales)) * 100).toFixed(1)}%
                                </p>
                            )}
                        </CardContent>
                    </Card>
                </div>
            )}
        </div>
    );
}
