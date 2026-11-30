"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Download, Printer } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { CashFlowSection, CashFlowStatement, accountingFetch, financialYearStart, formatAmount, formatDate, todayYmd } from "@/lib/accounting-api";
import { Cell, downloadCsv, printReport } from "@/lib/report-export";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";

const TITLES = { operating: "Cash flow from operating activities", investing: "Cash flow from investing activities", financing: "Cash flow from financing activities" } as const;

function Section({ title, section }: { title: string; section: CashFlowSection }) {
    return (
        <div className="py-2">
            <div className="text-sm font-semibold text-slate-900">{title}</div>
            {section.lines.length === 0 ? <div className="pl-3 text-sm text-slate-400">No movement</div> : section.lines.map((l) => (
                <div key={l.label} className="flex justify-between py-0.5 pl-3 text-sm text-slate-700">
                    <span>{l.label}</span>
                    <span className={`font-mono ${Number(l.amount) < 0 ? "text-red-600" : "text-emerald-700"}`}>{formatAmount(l.amount)}</span>
                </div>
            ))}
            <div className="flex justify-between border-t pt-1 text-sm font-semibold">
                <span>Net cash from {title.split(" from ")[1]}</span>
                <span className="font-mono">{formatAmount(section.net)}</span>
            </div>
        </div>
    );
}

export default function CashFlowPage() {
    const { token } = useAuth();
    const [from, setFrom] = useState(financialYearStart());
    const [to, setTo] = useState(todayYmd());
    const [data, setData] = useState<CashFlowStatement | null>(null);
    const [loading, setLoading] = useState(true);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            setData(await accountingFetch<CashFlowStatement>(token, `/cash-flow?from=${from}&to=${to}`));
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

    const rows = (): Cell[][] => {
        if (!data) return [];
        const sec = (k: keyof typeof TITLES) => [[TITLES[k], ""], ...data[k].lines.map((l) => [`   ${l.label}`, l.amount]), [`Net cash from ${TITLES[k].split(" from ")[1]}`, data[k].net]];
        return [
            ["Cash & bank at the start", data.openingCash],
            ...sec("operating"), ...sec("investing"), ...sec("financing"),
            ["Net increase / (decrease) in cash", data.netChange],
            ["Cash & bank at the end", data.closingCash],
        ];
    };
    const exportCsv = () => data && downloadCsv(`Cash Flow ${data.from} to ${data.to}`, ["Particulars", "Amount"], rows());
    const print = () => {
        if (!data) return;
        const ok = printReport({ title: "Cash Flow Statement", subtitle: `${formatDate(data.from)} to ${formatDate(data.to)}`, headers: ["Particulars", "Amount (₹)"], numeric: [1], rows: rows().map(([a, b]) => [a, b ? formatAmount(b as string) : ""]) });
        if (!ok) toast.error("Allow pop-ups for this site to print");
    };

    return (
        <div className="space-y-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-end">
                <div className="space-y-1.5"><Label htmlFor="cf-from">From</Label><Input id="cf-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
                <div className="space-y-1.5"><Label htmlFor="cf-to">To</Label><Input id="cf-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
                <div className="flex gap-2 md:ml-auto">
                    <Button variant="outline" onClick={exportCsv} disabled={!data}><Download className="mr-2 h-4 w-4" /> Excel</Button>
                    <Button variant="outline" onClick={print} disabled={!data}><Printer className="mr-2 h-4 w-4" /> Print</Button>
                </div>
            </div>

            {loading || !data ? <Skeleton className="h-96 w-full" /> : (
                <Card className="max-w-3xl">
                    <CardContent className="space-y-1 pt-6">
                        <div className="flex justify-between text-sm font-medium"><span>Cash &amp; bank at {formatDate(data.from)}</span><span className="font-mono">{formatAmount(data.openingCash)}</span></div>
                        <Section title={TITLES.operating} section={data.operating} />
                        <Section title={TITLES.investing} section={data.investing} />
                        <Section title={TITLES.financing} section={data.financing} />
                        <div className="flex justify-between border-t-2 pt-2 text-sm font-semibold">
                            <span>Net {Number(data.netChange) >= 0 ? "increase" : "decrease"} in cash</span>
                            <span className="font-mono">{formatAmount(data.netChange)}</span>
                        </div>
                        <div className="flex justify-between text-base font-bold"><span>Cash &amp; bank at {formatDate(data.to)}</span><span className="font-mono">₹{formatAmount(data.closingCash)}</span></div>
                        {!data.reconciles && (
                            <p className="flex items-center gap-2 rounded bg-amber-50 px-3 py-2 text-xs text-amber-800"><AlertTriangle className="h-3 w-3" /> Opening + net change does not equal closing — please report this.</p>
                        )}
                        <p className="pt-2 text-xs text-slate-500">Direct method from actual cash and bank entries. Transfers between cash and bank are not counted. Cheques count when they clear.</p>
                    </CardContent>
                </Card>
            )}
        </div>
    );
}
