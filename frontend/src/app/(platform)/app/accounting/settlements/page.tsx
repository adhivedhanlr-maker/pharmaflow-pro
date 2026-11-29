"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowDownLeft, ArrowUpRight, Undo2 } from "lucide-react";
import { PageInfo, SortHeader, TablePagination, TableSearch, useServerTable } from "@/components/accounting/server-table";
import { useAuth } from "@/context/auth-context";
import {
    CHEQUE_STATUS_LABELS, SettlementListItem, accountingFetch, formatAmount, formatDate,
} from "@/lib/accounting-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const MODE_LABEL = { CASH: "Cash", BANK: "Bank", CHEQUE: "Cheque" } as const;

export default function SettlementsPage() {
    const { token } = useAuth();
    const [items, setItems] = useState<SettlementListItem[]>([]);
    const [pageInfo, setPageInfo] = useState<PageInfo | null>(null);
    const [loading, setLoading] = useState(true);
    const [direction, setDirection] = useState("all");
    const [from, setFrom] = useState("");
    const [to, setTo] = useState("");
    const [cancelling, setCancelling] = useState<SettlementListItem | null>(null);
    const [reason, setReason] = useState("");
    const [busy, setBusy] = useState(false);


    const table = useServerTable<"date" | "number" | "type" | "amount">({ defaultSort: "date", defaultDir: "desc", resetKey: `${direction}|${from}|${to}` });

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const params = new URLSearchParams(table.query);
            if (direction !== "all") params.set("direction", direction);
            if (from) params.set("from", from);
            if (to) params.set("to", to);
            const data = await accountingFetch<{ items: SettlementListItem[] } & PageInfo>(token, `/settlements?${params}`);
            setItems(data?.items ?? []);
            setPageInfo(data);
        } catch (e) {
            toast.error((e as Error).message);
            setItems([]);
        } finally {
            setLoading(false);
        }
    }, [token, table.query, direction, from, to]);

    useEffect(() => {
        if (token) load();
    }, [token, load]);

    const confirmCancel = async () => {
        if (!cancelling) return;
        if (!reason.trim()) return toast.error("Enter a reason");
        setBusy(true);
        try {
            await accountingFetch(token, `/settlements/${cancelling.id}/cancel`, { method: "POST", body: { reason } });
            toast.success(`${cancelling.number} cancelled. The bills it settled are open again.`);
            setCancelling(null);
            setReason("");
            load();
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setBusy(false);
        }
    };


    return (
        <div className="space-y-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
                <TableSearch table={table} placeholder="Search party, number, reference" />
                <div className="grid grid-cols-3 gap-2 sm:flex">
                    <Select value={direction} onValueChange={setDirection}>
                        <SelectTrigger className="sm:w-36"><SelectValue /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All</SelectItem>
                            <SelectItem value="RECEIPT">Receipts</SelectItem>
                            <SelectItem value="PAYMENT">Payments</SelectItem>
                        </SelectContent>
                    </Select>
                    <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" className="sm:w-40" />
                    <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" className="sm:w-40" />
                </div>
                <div className="flex gap-2">
                    <Button asChild><Link href="/app/accounting/settlements/new?type=receipt"><ArrowDownLeft className="mr-2 h-4 w-4" /> New Receipt</Link></Button>
                    <Button asChild variant="outline"><Link href="/app/accounting/settlements/new?type=payment"><ArrowUpRight className="mr-2 h-4 w-4" /> New Payment</Link></Button>
                </div>
            </div>

            <Card>
                <CardContent className="p-0">
                    <div className="acct-scroll">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead className="w-28"><SortHeader table={table} field="date" label="Date" /></TableHead>
                                    <TableHead className="w-36"><SortHeader table={table} field="number" label="Number" /></TableHead>
                                    <TableHead>Party</TableHead>
                                    <TableHead>Mode</TableHead>
                                    <TableHead className="text-right"><SortHeader table={table} field="amount" label="Amount (₹)" align="right" /></TableHead>
                                    <TableHead className="text-right">Against bills (₹)</TableHead>
                                    <TableHead className="w-28">Status</TableHead>
                                    <TableHead className="w-12" />
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {loading ? (
                                    Array.from({ length: 6 }).map((_, i) => (
                                        <TableRow key={i}>{Array.from({ length: 8 }).map((__, j) => <TableCell key={j}><Skeleton className="h-4 w-full" /></TableCell>)}</TableRow>
                                    ))
                                ) : items.length === 0 ? (
                                    <TableRow>
                                        <TableCell colSpan={8} className="py-10 text-center text-slate-500">
                                            No receipts or payments yet. Use <strong>New Receipt</strong> when a customer pays.
                                        </TableCell>
                                    </TableRow>
                                ) : (
                                    items.map((s) => (
                                        <TableRow key={s.id} className={s.status === "CANCELLED" ? "opacity-50" : ""}>
                                            <TableCell className="text-sm">{formatDate(s.date)}</TableCell>
                                            <TableCell className="font-mono text-xs">
                                                <Link href={`/app/accounting/vouchers?open=${s.id}`} className="text-blue-600 hover:underline">{s.number}</Link>
                                            </TableCell>
                                            <TableCell>
                                                <div className="flex items-center gap-1.5 text-sm font-medium">
                                                    {s.type === "RECEIPT"
                                                        ? <ArrowDownLeft className="h-3.5 w-3.5 text-emerald-600" aria-label="Receipt" />
                                                        : <ArrowUpRight className="h-3.5 w-3.5 text-orange-600" aria-label="Payment" />}
                                                    {s.party?.name ?? "—"}
                                                </div>
                                                {s.reference && <div className="text-xs text-slate-400">Ref {s.reference}</div>}
                                            </TableCell>
                                            <TableCell className="text-sm">
                                                {MODE_LABEL[s.mode]}
                                                {s.cheque && (
                                                    <div className="text-xs text-slate-500">No. {s.cheque.chequeNumber} · {CHEQUE_STATUS_LABELS[s.cheque.status]}</div>
                                                )}
                                                {!s.cheque && s.account && <div className="text-xs text-slate-500">{s.account}</div>}
                                            </TableCell>
                                            <TableCell className="text-right font-mono text-sm">{formatAmount(s.amount)}</TableCell>
                                            <TableCell className="text-right font-mono text-sm">
                                                {formatAmount(s.allocated)}
                                                <div className="text-xs text-slate-400">{s.billCount} bill{s.billCount === 1 ? "" : "s"}</div>
                                            </TableCell>
                                            <TableCell>
                                                <Badge variant="outline" className={s.status === "POSTED" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "text-slate-500"}>
                                                    {s.status === "POSTED" ? "Posted" : "Cancelled"}
                                                </Badge>
                                            </TableCell>
                                            <TableCell>
                                                {s.status === "POSTED" && s.cheque?.status !== "BOUNCED" && (
                                                    <Button size="icon" variant="ghost" className="text-red-600" title="Cancel" aria-label={`Cancel ${s.number}`}
                                                        onClick={() => { setCancelling(s); setReason(""); }}>
                                                        <Undo2 className="h-4 w-4" />
                                                    </Button>
                                                )}
                                            </TableCell>
                                        </TableRow>
                                    ))
                                )}
                            </TableBody>
                        </Table>
                    </div>
                </CardContent>
            </Card>

            <TablePagination table={table} info={pageInfo} loading={loading} noun="entry" plural="entries" />

            <Dialog open={cancelling !== null} onOpenChange={(o) => { if (!o && !busy) setCancelling(null); }}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Cancel {cancelling?.number}?</DialogTitle>
                        <DialogDescription>
                            The entry is reversed (not deleted). The bills it settled become unpaid again
                            {cancelling?.cheque ? ", and the cheque is marked cancelled" : ""}. For a cheque that bounced, use the Cheques tab instead.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-1.5">
                        <Label htmlFor="cx-reason">Reason</Label>
                        <Textarea id="cx-reason" rows={2} value={reason} autoFocus onChange={(e) => setReason(e.target.value)} placeholder="e.g. Entered against wrong customer" />
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setCancelling(null)} disabled={busy}>Keep it</Button>
                        <Button variant="destructive" onClick={confirmCancel} disabled={busy}>{busy ? "Cancelling…" : "Cancel & reverse"}</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
