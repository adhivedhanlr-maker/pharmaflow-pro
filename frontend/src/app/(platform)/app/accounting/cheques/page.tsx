"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {  } from "lucide-react";
import { PageInfo, SortHeader, TablePagination, TableSearch, useServerTable } from "@/components/accounting/server-table";
import { useAuth } from "@/context/auth-context";
import {
    CHEQUE_STATUS_LABELS, ChequeItem, ChequeStatus, accountingFetch, formatAmount, formatDate, todayYmd,
} from "@/lib/accounting-api";
import { LedgerPicker, PickedLedger } from "@/components/accounting/ledger-picker";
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

type Action = "accept" | "deposit" | "clear" | "bounce" | "cancel";

const STATUS_STYLE: Record<ChequeStatus, string> = {
    PDC: "border-violet-200 bg-violet-50 text-violet-700",
    IN_HAND: "border-amber-200 bg-amber-50 text-amber-800",
    DEPOSITED: "border-blue-200 bg-blue-50 text-blue-700",
    ISSUED: "border-amber-200 bg-amber-50 text-amber-800",
    CLEARED: "border-emerald-200 bg-emerald-50 text-emerald-700",
    BOUNCED: "border-red-200 bg-red-50 text-red-700",
    CANCELLED: "text-slate-500",
};

const ACTION_TEXT: Record<Action, { title: string; button: string; help: string }> = {
    accept: { title: "Accept post-dated cheque", button: "Accept & post", help: "The cheque date has arrived. This posts the receipt / payment and settles the bills chosen earlier." },
    deposit: { title: "Deposit cheque", button: "Mark deposited", help: "Records which bank the cheque was deposited in. The money moves to the bank only when it clears." },
    clear: { title: "Cheque cleared", button: "Mark cleared", help: "For a received cheque this moves the amount from Cheques in Hand to the bank. For an issued cheque it records the clearing date for bank reconciliation." },
    bounce: { title: "Cheque bounced", button: "Mark bounced", help: "The receipt / payment is reversed on this date. The party owes (or is owed) the amount again and their bills reopen." },
    cancel: { title: "Cancel post-dated cheque", button: "Cancel cheque", help: "Nothing was posted for this cheque yet, so nothing needs to be reversed." },
};

/** Which buttons to show for a cheque in its current state. */
function actionsFor(c: ChequeItem): Action[] {
    if (c.status === "PDC") return c.isDue ? ["accept", "cancel"] : ["cancel"];
    if (c.direction === "RECEIVED") {
        if (c.status === "IN_HAND") return ["deposit", "clear", "bounce"];
        if (c.status === "DEPOSITED") return ["clear", "bounce"];
        if (c.status === "CLEARED") return ["bounce"];
    } else {
        if (c.status === "ISSUED") return ["clear", "bounce"];
        if (c.status === "CLEARED") return ["bounce"];
    }
    return [];
}

export default function ChequesPage() {
    const { token } = useAuth();
    const [items, setItems] = useState<ChequeItem[]>([]);
    const [pageInfo, setPageInfo] = useState<PageInfo | null>(null);
    const [loading, setLoading] = useState(true);
    const [direction, setDirection] = useState("RECEIVED");
    const [status, setStatus] = useState("all");

    const [active, setActive] = useState<{ cheque: ChequeItem; action: Action } | null>(null);
    const [date, setDate] = useState(todayYmd());
    const [bank, setBank] = useState<PickedLedger | null>(null);
    const [reason, setReason] = useState("");
    const [busy, setBusy] = useState(false);


    const table = useServerTable<"date" | "number" | "party" | "amount" | "status">({ defaultSort: "date", defaultDir: "desc", resetKey: `${direction}|${status}` });

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const params = new URLSearchParams(table.query);
            params.set("direction", direction);
            if (status !== "all") params.set("status", status);
            const data = await accountingFetch<{ items: ChequeItem[] } & PageInfo>(token, `/cheques?${params}`);
            setItems(data?.items ?? []);
            setPageInfo(data);
        } catch (e) {
            toast.error((e as Error).message);
            setItems([]);
        } finally {
            setLoading(false);
        }
    }, [token, table.query, direction, status]);

    useEffect(() => {
        if (token) load();
    }, [token, load]);

    const open = (cheque: ChequeItem, action: Action) => {
        setActive({ cheque, action });
        setDate(todayYmd());
        setReason("");
        setBank(cheque.bankLedgerId && cheque.bankName ? { id: cheque.bankLedgerId, name: cheque.bankName } : null);
    };

    const needsBank = active && active.cheque.direction === "RECEIVED" && (active.action === "deposit" || (active.action === "clear" && !active.cheque.bankLedgerId));
    const needsReason = active && (active.action === "bounce" || active.action === "cancel");

    const run = async () => {
        if (!active) return;
        if (needsBank && !bank) return toast.error("Choose the bank account");
        if (active.action === "bounce" && !reason.trim()) return toast.error("Enter the bounce reason");
        setBusy(true);
        try {
            await accountingFetch(token, `/cheques/${active.cheque.id}/${active.action}`, {
                method: "POST",
                body: { date, bankLedgerId: bank?.id, reason },
            });
            toast.success(`Cheque ${active.cheque.chequeNumber}: ${ACTION_TEXT[active.action].button.toLowerCase()}`);
            setActive(null);
            load();
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setBusy(false);
        }
    };


    return (
        <div className="space-y-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
                <div className="flex rounded-md border border-slate-200 p-0.5">
                    {(["RECEIVED", "ISSUED"] as const).map((d) => (
                        <button key={d} type="button" onClick={() => setDirection(d)}
                            className={`rounded px-3 py-1.5 text-sm font-medium ${direction === d ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}>
                            {d === "RECEIVED" ? "Received" : "Issued"}
                        </button>
                    ))}
                </div>
                <TableSearch table={table} placeholder="Search cheque no., party, bank" />
                <Select value={status} onValueChange={setStatus}>
                    <SelectTrigger className="lg:w-44"><SelectValue /></SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">All statuses</SelectItem>
                        {(Object.keys(CHEQUE_STATUS_LABELS) as ChequeStatus[])
                            .filter((s) => (direction === "RECEIVED" ? s !== "ISSUED" : s !== "IN_HAND" && s !== "DEPOSITED"))
                            .map((s) => <SelectItem key={s} value={s}>{CHEQUE_STATUS_LABELS[s]}</SelectItem>)}
                    </SelectContent>
                </Select>
                <Button asChild variant="outline"><Link href={`/app/accounting/settlements/new?type=${direction === "RECEIVED" ? "receipt" : "payment"}`}>Record cheque</Link></Button>
            </div>

            <Card>
                <CardContent className="p-0">
                    <div className="acct-scroll">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead><SortHeader table={table} field="number" label="Cheque no." /></TableHead>
                                    <TableHead><SortHeader table={table} field="date" label="Cheque date" /></TableHead>
                                    <TableHead><SortHeader table={table} field="party" label={direction === "RECEIVED" ? "From" : "To"} /></TableHead>
                                    <TableHead className="text-right"><SortHeader table={table} field="amount" label="Amount (₹)" align="right" /></TableHead>
                                    <TableHead>Our bank</TableHead>
                                    <TableHead><SortHeader table={table} field="status" label="Status" /></TableHead>
                                    <TableHead className="text-right">Actions</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {loading ? (
                                    Array.from({ length: 6 }).map((_, i) => (
                                        <TableRow key={i}>{Array.from({ length: 7 }).map((__, j) => <TableCell key={j}><Skeleton className="h-4 w-full" /></TableCell>)}</TableRow>
                                    ))
                                ) : items.length === 0 ? (
                                    <TableRow>
                                        <TableCell colSpan={7} className="py-10 text-center text-slate-500">No {direction === "RECEIVED" ? "received" : "issued"} cheques.</TableCell>
                                    </TableRow>
                                ) : (
                                    items.map((c) => (
                                        <TableRow key={c.id}>
                                            <TableCell className="font-mono text-sm">
                                                {c.chequeNumber}
                                                {c.drawerBank && <div className="font-sans text-xs text-slate-400">{c.drawerBank}</div>}
                                            </TableCell>
                                            <TableCell className="text-sm">
                                                {formatDate(c.chequeDate)}
                                                {c.isDue && <Badge variant="outline" className="ml-2 border-violet-200 text-violet-700">due</Badge>}
                                            </TableCell>
                                            <TableCell className="text-sm font-medium">
                                                {c.partyLedger?.name}
                                                {c.voucherNumber && c.voucherId && (
                                                    <div><Link href={`/app/accounting/vouchers?open=${c.voucherId}`} className="font-mono text-xs text-blue-600 hover:underline">{c.voucherNumber}</Link></div>
                                                )}
                                            </TableCell>
                                            <TableCell className="text-right font-mono text-sm">{formatAmount(c.amount)}</TableCell>
                                            <TableCell className="text-sm">{c.bankName ?? "—"}</TableCell>
                                            <TableCell>
                                                <Badge variant="outline" className={STATUS_STYLE[c.status]}>{CHEQUE_STATUS_LABELS[c.status]}</Badge>
                                                <div className="mt-0.5 text-xs text-slate-400">
                                                    {c.status === "CLEARED" && c.clearedDate && `on ${formatDate(c.clearedDate)}`}
                                                    {c.status === "DEPOSITED" && c.depositDate && `on ${formatDate(c.depositDate)}`}
                                                    {c.status === "BOUNCED" && `${formatDate(c.bouncedDate)} · ${c.bounceReason ?? ""}`}
                                                </div>
                                            </TableCell>
                                            <TableCell className="text-right">
                                                <div className="flex flex-wrap justify-end gap-1">
                                                    {actionsFor(c).map((a) => (
                                                        <Button key={a} size="sm" variant={a === "bounce" || a === "cancel" ? "ghost" : "outline"}
                                                            className={`h-7 text-xs ${a === "bounce" || a === "cancel" ? "text-red-600" : ""}`}
                                                            onClick={() => open(c, a)}>
                                                            {a === "accept" ? "Accept" : a === "deposit" ? "Deposit" : a === "clear" ? "Cleared" : a === "bounce" ? "Bounced" : "Cancel"}
                                                        </Button>
                                                    ))}
                                                </div>
                                            </TableCell>
                                        </TableRow>
                                    ))
                                )}
                            </TableBody>
                        </Table>
                    </div>
                </CardContent>
            </Card>

            <TablePagination table={table} info={pageInfo} loading={loading} noun="cheque" />

            <Dialog open={active !== null} onOpenChange={(o) => { if (!o && !busy) setActive(null); }}>
                <DialogContent className="sm:max-w-md">
                    {active && (
                        <>
                            <DialogHeader>
                                <DialogTitle>{ACTION_TEXT[active.action].title}</DialogTitle>
                                <DialogDescription>
                                    Cheque {active.cheque.chequeNumber} · {active.cheque.partyLedger?.name} · ₹{formatAmount(active.cheque.amount)}
                                </DialogDescription>
                            </DialogHeader>
                            <p className="text-sm text-slate-600">{ACTION_TEXT[active.action].help}</p>
                            {active.action !== "cancel" && (
                                <div className="space-y-1.5">
                                    <Label htmlFor="ch-date">Date</Label>
                                    <Input id="ch-date" type="date" value={date} max={todayYmd()} onChange={(e) => setDate(e.target.value)} className="w-48" />
                                </div>
                            )}
                            {needsBank && (
                                <div className="space-y-1.5">
                                    <Label>Bank account</Label>
                                    <LedgerPicker kind="BANK" value={bank} onChange={setBank} placeholder="Choose bank…" />
                                </div>
                            )}
                            {needsReason && (
                                <div className="space-y-1.5">
                                    <Label htmlFor="ch-reason">Reason</Label>
                                    <Textarea id="ch-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)}
                                        placeholder={active.action === "bounce" ? "e.g. Insufficient funds" : "Optional"} />
                                </div>
                            )}
                            <DialogFooter>
                                <Button variant="outline" onClick={() => setActive(null)} disabled={busy}>Back</Button>
                                <Button variant={active.action === "bounce" || active.action === "cancel" ? "destructive" : "default"} onClick={run} disabled={busy}>
                                    {busy ? "Saving…" : ACTION_TEXT[active.action].button}
                                </Button>
                            </DialogFooter>
                        </>
                    )}
                </DialogContent>
            </Dialog>
        </div>
    );
}
