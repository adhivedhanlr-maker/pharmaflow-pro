"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, Plus, Undo2, Send } from "lucide-react";
import { PageInfo, SortHeader, TablePagination, TableSearch, useServerTable } from "@/components/accounting/server-table";
import { useAuth } from "@/context/auth-context";
import {
    VOUCHER_TYPE_LABELS, VoucherListItem, VoucherStatus, VoucherType, VoucherView,
    accountingFetch, formatAmount, formatDate,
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


const STATUS_STYLE: Record<VoucherStatus, string> = {
    DRAFT: "bg-amber-100 text-amber-800 border-amber-200",
    POSTED: "bg-emerald-100 text-emerald-800 border-emerald-200",
    CANCELLED: "bg-slate-100 text-slate-500 border-slate-200 line-through",
};

function StatusBadge({ status }: { status: VoucherStatus }) {
    return <Badge variant="outline" className={STATUS_STYLE[status]}>{status === "POSTED" ? "Posted" : status === "DRAFT" ? "Draft" : "Cancelled"}</Badge>;
}

export default function VouchersPage() {
    const { token } = useAuth();
    const router = useRouter();

    const [items, setItems] = useState<VoucherListItem[]>([]);
    const [pageInfo, setPageInfo] = useState<PageInfo | null>(null);
    const [loading, setLoading] = useState(true);
    const [type, setType] = useState("all");
    const [status, setStatus] = useState("all");
    const [from, setFrom] = useState("");
    const [to, setTo] = useState("");

    const [detail, setDetail] = useState<VoucherView | null>(null);
    const [detailLoading, setDetailLoading] = useState(false);
    const [cancelOpen, setCancelOpen] = useState(false);
    const [cancelReason, setCancelReason] = useState("");
    const [busy, setBusy] = useState(false);


    const table = useServerTable<"date" | "number" | "type" | "amount" | "status">({ defaultSort: "date", defaultDir: "desc", resetKey: `${type}|${status}|${from}|${to}` });

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const params = new URLSearchParams(table.query);
            if (type !== "all") params.set("type", type);
            if (status !== "all") params.set("status", status);
            if (from) params.set("from", from);
            if (to) params.set("to", to);
            const data = await accountingFetch<{ items: VoucherListItem[] } & PageInfo>(token, `/vouchers?${params}`);
            setItems(data?.items ?? []);
            setPageInfo(data);
        } catch (e) {
            toast.error((e as Error).message);
            setItems([]);
            setPageInfo(null);
        } finally {
            setLoading(false);
        }
    }, [token, table.query, type, status, from, to]);

    useEffect(() => {
        if (token) load();
    }, [token, load]);

    const openDetail = useCallback(async (id: string) => {
        setDetailLoading(true);
        setDetail(null);
        try {
            setDetail(await accountingFetch<VoucherView>(token, `/vouchers/${id}`));
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setDetailLoading(false);
        }
    }, [token]);

    // After saving on the entry page we land here with ?open=<id>
    useEffect(() => {
        if (!token) return;
        const id = new URLSearchParams(window.location.search).get("open");
        if (id) {
            openDetail(id);
            window.history.replaceState(null, "", "/app/accounting/vouchers");
        }
    }, [token, openDetail]);

    const postDraft = async () => {
        if (!detail) return;
        setBusy(true);
        try {
            const v = await accountingFetch<VoucherView>(token, `/vouchers/${detail.id}/post`, { method: "POST" });
            toast.success(`Posted ${v?.number ?? ""}`);
            setDetail(v);
            load();
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setBusy(false);
        }
    };

    const confirmCancel = async () => {
        if (!detail) return;
        if (detail.status === "POSTED" && !cancelReason.trim()) return toast.error("Enter a reason");
        setBusy(true);
        try {
            const v = await accountingFetch<VoucherView>(token, `/vouchers/${detail.id}/cancel`, { method: "POST", body: { reason: cancelReason } });
            toast.success(v?.reversedBy?.number ? `Cancelled. Reversal ${v.reversedBy.number} posted.` : "Draft cancelled");
            setDetail(v);
            setCancelOpen(false);
            setCancelReason("");
            load();
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setBusy(false);
        }
    };

    const particulars = (v: VoucherListItem) => {
        const names = [...new Set(v.lines.map((l) => l.ledger.name))];
        const more = v._count.lines - v.lines.length;
        return `${names.join(", ")}${more > 0 ? ` +${more} more` : ""}`;
    };

    return (
        <div className="space-y-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
                <TableSearch table={table} placeholder="Search number, ledger, narration, reference" />
                <div className="grid grid-cols-2 gap-2 sm:flex">
                    <Select value={type} onValueChange={setType}>
                        <SelectTrigger className="sm:w-44"><SelectValue placeholder="All types" /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All types</SelectItem>
                            {(Object.keys(VOUCHER_TYPE_LABELS) as VoucherType[]).map((t) => (
                                <SelectItem key={t} value={t}>{VOUCHER_TYPE_LABELS[t]}</SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    <Select value={status} onValueChange={setStatus}>
                        <SelectTrigger className="sm:w-36"><SelectValue /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All statuses</SelectItem>
                            <SelectItem value="DRAFT">Draft</SelectItem>
                            <SelectItem value="POSTED">Posted</SelectItem>
                            <SelectItem value="CANCELLED">Cancelled</SelectItem>
                        </SelectContent>
                    </Select>
                    <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" className="sm:w-40" />
                    <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" className="sm:w-40" />
                </div>
                <Button asChild>
                    <Link href="/app/accounting/vouchers/new"><Plus className="mr-2 h-4 w-4" /> New Voucher</Link>
                </Button>
            </div>

            <Card>
                <CardContent className="p-0">
                    <div className="acct-scroll">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead className="w-28"><SortHeader table={table} field="date" label="Date" /></TableHead>
                                    <TableHead className="w-40"><SortHeader table={table} field="number" label="Voucher No." /></TableHead>
                                    <TableHead className="w-36"><SortHeader table={table} field="type" label="Type" /></TableHead>
                                    <TableHead>Particulars</TableHead>
                                    <TableHead className="text-right"><SortHeader table={table} field="amount" label="Amount (₹)" align="right" /></TableHead>
                                    <TableHead className="w-28"><SortHeader table={table} field="status" label="Status" /></TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {loading ? (
                                    Array.from({ length: 8 }).map((_, i) => (
                                        <TableRow key={i}>
                                            {Array.from({ length: 6 }).map((__, j) => <TableCell key={j}><Skeleton className="h-4 w-full" /></TableCell>)}
                                        </TableRow>
                                    ))
                                ) : items.length === 0 ? (
                                    <TableRow>
                                        <TableCell colSpan={6} className="py-10 text-center text-slate-500">
                                            No vouchers yet. Click <strong>New Voucher</strong> to record a receipt, payment or journal.
                                        </TableCell>
                                    </TableRow>
                                ) : (
                                    items.map((v) => (
                                        <TableRow key={v.id} className="cursor-pointer hover:bg-slate-50" onClick={() => openDetail(v.id)}>
                                            <TableCell className="text-sm">{formatDate(v.date)}</TableCell>
                                            <TableCell className="font-mono text-xs">
                                                {v.number ?? <span className="text-slate-400">Draft</span>}
                                                {v.reversalOfId && <div className="text-[10px] text-slate-400">reversal</div>}
                                            </TableCell>
                                            <TableCell className="text-sm">{VOUCHER_TYPE_LABELS[v.type]}</TableCell>
                                            <TableCell className="max-w-xs">
                                                <div className="truncate text-sm text-slate-800">{particulars(v)}</div>
                                                {v.narration && <div className="truncate text-xs text-slate-400">{v.narration}</div>}
                                            </TableCell>
                                            <TableCell className="text-right font-mono text-sm">{formatAmount(v.totalAmount)}</TableCell>
                                            <TableCell><StatusBadge status={v.status} /></TableCell>
                                        </TableRow>
                                    ))
                                )}
                            </TableBody>
                        </Table>
                    </div>
                </CardContent>
            </Card>

            <TablePagination table={table} info={pageInfo} loading={loading} noun="voucher" />

            {/* Voucher detail */}
            <Dialog open={detailLoading || detail !== null} onOpenChange={(o) => { if (!o && !busy) setDetail(null); }}>
                <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
                    {detailLoading || !detail ? (
                        <div className="space-y-3 py-4">
                            <DialogTitle className="sr-only">Loading voucher</DialogTitle>
                            <Skeleton className="h-6 w-48" />
                            <Skeleton className="h-32 w-full" />
                        </div>
                    ) : (
                        <>
                            <DialogHeader>
                                <DialogTitle className="flex flex-wrap items-center gap-2">
                                    {VOUCHER_TYPE_LABELS[detail.type]} {detail.number ?? "(Draft)"} <StatusBadge status={detail.status} />
                                </DialogTitle>
                                <DialogDescription>
                                    Dated {formatDate(detail.date)}{detail.reference ? ` · Ref ${detail.reference}` : ""}
                                </DialogDescription>
                            </DialogHeader>

                            <div className="acct-scroll">
                                <table className="w-full text-sm">
                                    <thead>
                                        <tr className="border-b text-left text-xs uppercase text-slate-500">
                                            <th className="py-2">Ledger</th>
                                            <th className="py-2 text-right">Debit (₹)</th>
                                            <th className="py-2 text-right">Credit (₹)</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {(detail.lines ?? []).map((l) => (
                                            <tr key={l.id} className="border-b last:border-0">
                                                <td className="py-2">{Number(l.credit) > 0 && <span className="mr-2 text-slate-400">To</span>}{l.ledger?.name}</td>
                                                <td className="py-2 text-right font-mono">{Number(l.debit) ? formatAmount(l.debit) : ""}</td>
                                                <td className="py-2 text-right font-mono">{Number(l.credit) ? formatAmount(l.credit) : ""}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                    <tfoot>
                                        <tr className="border-t-2 font-semibold">
                                            <td className="py-2">Total</td>
                                            <td className="py-2 text-right font-mono">{formatAmount(detail.totalAmount)}</td>
                                            <td className="py-2 text-right font-mono">{formatAmount(detail.totalAmount)}</td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>

                            {detail.narration && <p className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-700">{detail.narration}</p>}

                            <div className="space-y-1 text-xs text-slate-500">
                                <div>Created {new Date(detail.createdAt).toLocaleString("en-IN")}{detail.createdByName ? ` by ${detail.createdByName}` : ""}</div>
                                {detail.postedAt && <div>Posted {new Date(detail.postedAt).toLocaleString("en-IN")}{detail.postedByName ? ` by ${detail.postedByName}` : ""}</div>}
                                {detail.cancelledAt && (
                                    <div className="text-red-600">
                                        Cancelled {new Date(detail.cancelledAt).toLocaleString("en-IN")}{detail.cancelledByName ? ` by ${detail.cancelledByName}` : ""}
                                        {detail.cancelReason ? ` — ${detail.cancelReason}` : ""}
                                    </div>
                                )}
                                {detail.reversedBy && (
                                    <div>Reversed by <button className="text-blue-600 hover:underline" onClick={() => openDetail(detail.reversedBy!.id)}>{detail.reversedBy.number}</button></div>
                                )}
                                {detail.reversalOf && (
                                    <div>Reversal of <button className="text-blue-600 hover:underline" onClick={() => openDetail(detail.reversalOf!.id)}>{detail.reversalOf.number}</button></div>
                                )}
                                {detail.sourceType && <div>Created automatically from {detail.sourceType.toLowerCase().replace(/_/g, " ")}</div>}
                            </div>

                            <DialogFooter className="gap-2 sm:gap-2">
                                {detail.status === "DRAFT" && (
                                    <>
                                        <Button variant="outline" onClick={() => setCancelOpen(true)} disabled={busy}>Discard draft</Button>
                                        <Button variant="outline" onClick={() => router.push(`/app/accounting/vouchers/new?id=${detail.id}`)} disabled={busy}>
                                            <Pencil className="mr-2 h-4 w-4" /> Edit
                                        </Button>
                                        <Button onClick={postDraft} disabled={busy}><Send className="mr-2 h-4 w-4" /> {busy ? "Posting…" : "Post"}</Button>
                                    </>
                                )}
                                {detail.sourceType === "SETTLEMENT" && detail.status === "POSTED" && !detail.reversalOf && (
                                    <Button variant="outline" asChild><Link href="/app/accounting/settlements">Manage in Receipts &amp; Payments</Link></Button>
                                )}
                                {detail.status === "POSTED" && !detail.reversalOf && !(detail.sourceType && ["SALES", "PURCHASE", "SALES_RETURN", "PURCHASE_RETURN"].includes(detail.type))
                                    && !(detail.sourceType && ["SETTLEMENT", "CHEQUE_CLEAR"].includes(detail.sourceType)) && (
                                    <Button variant="outline" className="text-red-600" onClick={() => setCancelOpen(true)} disabled={busy}>
                                        <Undo2 className="mr-2 h-4 w-4" /> Cancel voucher
                                    </Button>
                                )}
                            </DialogFooter>
                        </>
                    )}
                </DialogContent>
            </Dialog>

            {/* Cancel confirmation */}
            <Dialog open={cancelOpen} onOpenChange={(o) => !busy && setCancelOpen(o)}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>{detail?.status === "DRAFT" ? "Discard this draft?" : `Cancel ${detail?.number ?? "voucher"}?`}</DialogTitle>
                        <DialogDescription>
                            {detail?.status === "DRAFT"
                                ? "The draft was never posted, so the books are not affected. It will be kept as cancelled for the record."
                                : "The voucher is not deleted. A reversal voucher with the debits and credits swapped is posted on the same date, so the books return to how they were. Both stay visible in the audit trail."}
                        </DialogDescription>
                    </DialogHeader>
                    {detail?.status === "POSTED" && (
                        <div className="space-y-1.5">
                            <Label htmlFor="cancel-reason">Reason</Label>
                            <Textarea id="cancel-reason" rows={2} value={cancelReason} autoFocus onChange={(e) => setCancelReason(e.target.value)} placeholder="e.g. Wrong amount entered" />
                        </div>
                    )}
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setCancelOpen(false)} disabled={busy}>Keep it</Button>
                        <Button variant="destructive" onClick={confirmCancel} disabled={busy}>{busy ? "Working…" : detail?.status === "DRAFT" ? "Discard draft" : "Cancel & reverse"}</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
