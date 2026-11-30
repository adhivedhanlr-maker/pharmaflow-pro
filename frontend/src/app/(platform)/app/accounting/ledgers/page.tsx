"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Copy, Lock, Pencil, Plus } from "lucide-react";
import { PageInfo, SortHeader, TablePagination, TableSearch, useServerTable } from "@/components/accounting/server-table";
import { useAuth } from "@/context/auth-context";
import { isAdminLikeRole } from "@/lib/roles";
import {
    AccountGroup, DrCr, KIND_LABELS, Ledger, NATURE_LABELS, NATURE_ORDER,
    accountingFetch, formatAmount, isValidAmount,
} from "@/lib/accounting-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";


interface OpeningSummary {
    totalDebit: string;
    totalCredit: string;
    difference: string;
    differenceSide: DrCr | null;
}

interface LedgerForm {
    name: string;
    code: string;
    groupId: string;
    openingBalance: string;
    openingType: DrCr;
    bankName: string;
    accountNumber: string;
    ifsc: string;
    branch: string;
    gstin: string;
    creditDays: string;
    notes: string;
}

const EMPTY_FORM: LedgerForm = {
    name: "", code: "", groupId: "", openingBalance: "", openingType: "DR",
    bankName: "", accountNumber: "", ifsc: "", branch: "", gstin: "", creditDays: "", notes: "",
};

/** Orders groups as a tree (parents before children) and records each group's depth. */
function flattenGroups(groups: AccountGroup[]) {
    const byParent = new Map<string | null, AccountGroup[]>();
    for (const g of groups) {
        const key = g.parentId ?? null;
        byParent.set(key, [...(byParent.get(key) ?? []), g]);
    }
    const out: { group: AccountGroup; depth: number }[] = [];
    const walk = (parentId: string | null, depth: number) => {
        for (const g of byParent.get(parentId) ?? []) {
            out.push({ group: g, depth });
            walk(g.id, depth + 1);
        }
    };
    for (const nature of NATURE_ORDER) {
        for (const root of (byParent.get(null) ?? []).filter((g) => g.nature === nature)) {
            out.push({ group: root, depth: 0 });
            walk(root.id, 1);
        }
    }
    return out;
}

function subtreeIds(groups: AccountGroup[], systemKey: string): Set<string> {
    const root = groups.find((g) => g.systemKey === systemKey);
    const ids = new Set<string>(root ? [root.id] : []);
    let grew = true;
    while (grew) {
        grew = false;
        for (const g of groups) {
            if (g.parentId && ids.has(g.parentId) && !ids.has(g.id)) {
                ids.add(g.id);
                grew = true;
            }
        }
    }
    return ids;
}

export default function LedgersPage() {
    const { token, user } = useAuth();
    const isAdmin = isAdminLikeRole(user?.role);

    const [groups, setGroups] = useState<AccountGroup[]>([]);
    const [ledgers, setLedgers] = useState<Ledger[]>([]);
    const [pageInfo, setPageInfo] = useState<PageInfo | null>(null);
    const [summary, setSummary] = useState<OpeningSummary | null>(null);
    const [loading, setLoading] = useState(true);

    // A link like /app/accounting/ledgers?groupId=... (from the chart of accounts) opens with that group selected.
    // Read it before the first load, so an unfiltered list is never requested first.
    const [groupFilter, setGroupFilter] = useState<string | null>(null);
    useEffect(() => {
        setGroupFilter(new URLSearchParams(window.location.search).get("groupId") || "all");
    }, []);
    const [showInactive, setShowInactive] = useState(false);
    const table = useServerTable<"name" | "code" | "group" | "kind" | "openingBalance">({ defaultSort: "name", resetKey: `${groupFilter ?? "all"}|${showInactive}` });

    const [dialogOpen, setDialogOpen] = useState(false);
    const [editing, setEditing] = useState<Ledger | null>(null);
    const [form, setForm] = useState<LedgerForm>(EMPTY_FORM);
    const [saving, setSaving] = useState(false);

    const [fillConfirmOpen, setFillConfirmOpen] = useState(false);
    const [filling, setFilling] = useState(false);


    const flatGroups = useMemo(() => flattenGroups(groups), [groups]);
    const bankGroupIds = useMemo(() => subtreeIds(groups, "BANK_ACCOUNTS"), [groups]);
    const partyGroupIds = useMemo(
        () => new Set([...subtreeIds(groups, "SUNDRY_DEBTORS"), ...subtreeIds(groups, "SUNDRY_CREDITORS")]),
        [groups],
    );

    const loadGroups = useCallback(async () => {
        try {
            setGroups(await accountingFetch<AccountGroup[]>(token, "/groups"));
        } catch (error) {
            toast.error((error as Error).message);
        }
    }, [token]);

    const loadSummary = useCallback(async () => {
        try {
            setSummary(await accountingFetch<OpeningSummary>(token, "/ledgers/opening-summary"));
        } catch {
            setSummary(null);
        }
    }, [token]);

    // Only the newest request may update the table (an older, slower answer must not overwrite it)
    const requestSeq = useRef(0);
    const loadLedgers = useCallback(async () => {
        if (groupFilter === null) return; // wait until the link's group has been read
        const seq = ++requestSeq.current;
        setLoading(true);
        try {
            const params = new URLSearchParams(table.query);
            if (groupFilter !== "all") params.set("groupId", groupFilter);
            params.set("status", showInactive ? "inactive" : "active");
            const data = await accountingFetch<{ items: Ledger[] } & PageInfo>(token, `/ledgers?${params}`);
            if (seq !== requestSeq.current) return;
            setLedgers(data?.items ?? []);
            setPageInfo(data);
        } catch (error) {
            if (seq !== requestSeq.current) return;
            toast.error((error as Error).message);
            setLedgers([]);
            setPageInfo(null);
        } finally {
            if (seq === requestSeq.current) setLoading(false);
        }
    }, [token, table.query, groupFilter, showInactive]);

    useEffect(() => {
        if (!token) return;
        loadGroups();
        loadSummary();
    }, [token, loadGroups, loadSummary]);

    useEffect(() => {
        if (token) loadLedgers();
    }, [token, loadLedgers]);

    const openCreate = () => {
        setEditing(null);
        setForm(EMPTY_FORM);
        setDialogOpen(true);
    };

    const openEdit = (ledger: Ledger) => {
        setEditing(ledger);
        setForm({
            name: ledger.name,
            code: ledger.code ?? "",
            groupId: ledger.groupId,
            openingBalance: Number(ledger.openingBalance) === 0 ? "" : ledger.openingBalance,
            openingType: ledger.openingType,
            bankName: ledger.bankName ?? "",
            accountNumber: ledger.accountNumber ?? "",
            ifsc: ledger.ifsc ?? "",
            branch: ledger.branch ?? "",
            gstin: ledger.gstin ?? "",
            creditDays: ledger.creditDays?.toString() ?? "",
            notes: ledger.notes ?? "",
        });
        setDialogOpen(true);
    };

    const isParty = Boolean(editing?.customerId || editing?.supplierId);
    const groupLocked = Boolean(editing && (editing.isSystem || isParty));
    const isBank = bankGroupIds.has(form.groupId);
    const showCreditDays = isParty;

    const handleSave = async () => {
        if (!form.name.trim()) return toast.error("Enter the ledger name");
        if (!form.groupId) return toast.error("Choose the account group");
        if (!isValidAmount(form.openingBalance)) return toast.error("Opening balance must be a number with up to 2 decimals");
        if (form.creditDays && !/^\d{1,3}$/.test(form.creditDays)) return toast.error("Credit days must be a whole number");

        const body: Record<string, unknown> = {
            code: form.code,
            openingBalance: form.openingBalance.trim() || "0",
            openingType: form.openingType,
            notes: form.notes,
        };
        if (!isParty) {
            body.name = form.name;
            body.gstin = form.gstin;
        }
        if (!groupLocked) body.groupId = form.groupId;
        if (isBank) Object.assign(body, { bankName: form.bankName, accountNumber: form.accountNumber, ifsc: form.ifsc, branch: form.branch });
        if (showCreditDays) body.creditDays = form.creditDays === "" ? null : Number(form.creditDays);

        setSaving(true);
        try {
            if (editing) {
                await accountingFetch(token, `/ledgers/${editing.id}`, { method: "PUT", body });
                toast.success("Ledger updated");
            } else {
                await accountingFetch(token, "/ledgers", { method: "POST", body });
                toast.success("Ledger created");
            }
            setDialogOpen(false);
            loadLedgers();
            loadSummary();
            loadGroups();
        } catch (error) {
            toast.error((error as Error).message);
        } finally {
            setSaving(false);
        }
    };

    const toggleActive = async (ledger: Ledger) => {
        try {
            await accountingFetch(token, `/ledgers/${ledger.id}/active`, { method: "PATCH", body: { isActive: !ledger.isActive } });
            toast.success(ledger.isActive ? "Ledger deactivated" : "Ledger reactivated");
            loadLedgers();
        } catch (error) {
            toast.error((error as Error).message);
        }
    };

    const handleFillOpenings = async () => {
        setFilling(true);
        try {
            const res = await accountingFetch<{ updated: number }>(token, "/ledgers/fill-party-openings", { method: "POST" });
            toast.success(`Opening balances filled for ${res?.updated ?? 0} customer/supplier ledger(s)`);
            setFillConfirmOpen(false);
            loadLedgers();
            loadSummary();
        } catch (error) {
            toast.error((error as Error).message);
        } finally {
            setFilling(false);
        }
    };

    const selectableGroups = flatGroups.filter(({ group }) =>
        group.isActive && (groupLocked || !partyGroupIds.has(group.id)) || group.id === form.groupId,
    );

    return (
        <div className="space-y-4">
            {summary && (
                summary.differenceSide === null ? (
                    <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>Opening balances are balanced: Debit ₹{formatAmount(summary.totalDebit)} = Credit ₹{formatAmount(summary.totalCredit)}.</span>
                    </div>
                ) : (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>
                            Opening balances differ by <strong>₹{formatAmount(summary.difference)} ({summary.differenceSide === "DR" ? "more Debit" : "more Credit"})</strong>.
                            Debit ₹{formatAmount(summary.totalDebit)} · Credit ₹{formatAmount(summary.totalCredit)}.
                            Enter the missing balances (for example capital, bank, stock) until both sides match.
                        </span>
                    </div>
                )
            )}

            <div className="flex flex-col gap-3 md:flex-row md:items-center">
                <TableSearch table={table} placeholder="Search by name, code or GSTIN" />
                <Select value={groupFilter ?? "all"} onValueChange={setGroupFilter}>
                    <SelectTrigger className="w-full md:w-64">
                        <SelectValue placeholder="All groups" />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">All groups</SelectItem>
                        {flatGroups.map(({ group, depth }) => (
                            <SelectItem key={group.id} value={group.id}>
                                <span style={{ paddingLeft: depth * 12 }}>{group.name}</span>
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                <label className="flex items-center gap-2 text-sm text-slate-600">
                    <Switch checked={showInactive} onCheckedChange={setShowInactive} />
                    Show inactive
                </label>
                <div className="flex gap-2">
                    {isAdmin && (
                        <Button variant="outline" onClick={() => setFillConfirmOpen(true)} title="Use each customer/supplier's current balance as their opening balance">
                            <Copy className="mr-2 h-4 w-4" /> Party balances
                        </Button>
                    )}
                    <Button onClick={openCreate}>
                        <Plus className="mr-2 h-4 w-4" /> New Ledger
                    </Button>
                </div>
            </div>

            <Card>
                <CardContent className="p-0">
                    <div className="acct-scroll">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead className="w-20"><SortHeader table={table} field="code" label="Code" /></TableHead>
                                    <TableHead><SortHeader table={table} field="name" label="Ledger Name" /></TableHead>
                                    <TableHead><SortHeader table={table} field="group" label="Group" /></TableHead>
                                    <TableHead><SortHeader table={table} field="kind" label="Type" /></TableHead>
                                    <TableHead className="text-right"><SortHeader table={table} field="openingBalance" label="Opening Balance" align="right" /></TableHead>
                                    <TableHead className="w-28 text-right">Actions</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {loading ? (
                                    Array.from({ length: 8 }).map((_, i) => (
                                        <TableRow key={i}>
                                            {Array.from({ length: 6 }).map((__, j) => (
                                                <TableCell key={j}><Skeleton className="h-4 w-full" /></TableCell>
                                            ))}
                                        </TableRow>
                                    ))
                                ) : ledgers.length === 0 ? (
                                    <TableRow>
                                        <TableCell colSpan={6} className="py-10 text-center text-slate-500">
                                            No ledgers found.
                                        </TableCell>
                                    </TableRow>
                                ) : (
                                    ledgers.map((l) => (
                                        <TableRow key={l.id} className={l.isActive ? "" : "opacity-50"}>
                                            <TableCell className="font-mono text-xs text-slate-500">{l.code ?? "—"}</TableCell>
                                            <TableCell>
                                                <div className="flex items-center gap-2 font-medium text-slate-900">
                                                    {l.name}
                                                    {l.isSystem && <Lock className="h-3 w-3 text-slate-400" aria-label="Used by automatic posting" />}
                                                    {!l.isActive && <Badge variant="outline">Inactive</Badge>}
                                                </div>
                                                {l.gstin && <div className="font-mono text-xs text-slate-400">{l.gstin}</div>}
                                            </TableCell>
                                            <TableCell className="text-sm text-slate-600">{l.group?.name ?? "—"}</TableCell>
                                            <TableCell><Badge variant="secondary">{KIND_LABELS[l.kind] ?? l.kind}</Badge></TableCell>
                                            <TableCell className="text-right font-mono text-sm">
                                                {Number(l.openingBalance) === 0 ? (
                                                    <span className="text-slate-400">—</span>
                                                ) : (
                                                    <>₹{formatAmount(l.openingBalance)} <span className="text-xs text-slate-500">{l.openingType === "DR" ? "Dr" : "Cr"}</span></>
                                                )}
                                            </TableCell>
                                            <TableCell className="text-right">
                                                <div className="flex justify-end gap-1">
                                                    <Button size="icon" variant="ghost" onClick={() => openEdit(l)} aria-label={`Edit ${l.name}`}>
                                                        <Pencil className="h-4 w-4" />
                                                    </Button>
                                                    {!l.isSystem && (
                                                        <Button size="sm" variant="ghost" className="text-xs" onClick={() => toggleActive(l)}>
                                                            {l.isActive ? "Deactivate" : "Activate"}
                                                        </Button>
                                                    )}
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

            <TablePagination table={table} info={pageInfo} loading={loading} noun="ledger" />

            {/* Create / edit ledger */}
            <Dialog open={dialogOpen} onOpenChange={(o) => !saving && setDialogOpen(o)}>
                <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
                    <DialogHeader>
                        <DialogTitle>{editing ? "Edit Ledger" : "New Ledger"}</DialogTitle>
                        <DialogDescription>
                            {isParty
                                ? "Name and GSTIN come from the Parties page. You can set the opening balance and credit days here."
                                : "Customer and supplier ledgers are created automatically from Parties."}
                        </DialogDescription>
                    </DialogHeader>

                    <form
                        className="space-y-4"
                        onSubmit={(e) => {
                            e.preventDefault();
                            handleSave();
                        }}
                    >
                        <div className="grid grid-cols-3 gap-3">
                            <div className="col-span-2 space-y-1.5">
                                <Label htmlFor="ledger-name">Ledger name</Label>
                                <Input id="ledger-name" value={form.name} disabled={isParty} autoFocus
                                    onChange={(e) => setForm({ ...form, name: e.target.value })} />
                            </div>
                            <div className="space-y-1.5">
                                <Label htmlFor="ledger-code">Code</Label>
                                <Input id="ledger-code" value={form.code} placeholder="Optional"
                                    onChange={(e) => setForm({ ...form, code: e.target.value })} />
                            </div>
                        </div>

                        <div className="space-y-1.5">
                            <Label>Account group</Label>
                            <Select value={form.groupId} disabled={groupLocked} onValueChange={(v) => setForm({ ...form, groupId: v })}>
                                <SelectTrigger><SelectValue placeholder="Choose a group" /></SelectTrigger>
                                <SelectContent>
                                    {NATURE_ORDER.map((nature) => {
                                        const items = selectableGroups.filter(({ group }) => group.nature === nature);
                                        if (!items.length) return null;
                                        return [
                                            <div key={`h-${nature}`} className="px-2 pb-1 pt-2 text-xs font-semibold uppercase text-slate-400">{NATURE_LABELS[nature]}</div>,
                                            ...items.map(({ group, depth }) => (
                                                <SelectItem key={group.id} value={group.id}>
                                                    <span style={{ paddingLeft: depth * 12 }}>{group.name}</span>
                                                </SelectItem>
                                            )),
                                        ];
                                    })}
                                </SelectContent>
                            </Select>
                            {groupLocked && <p className="text-xs text-slate-500">This ledger is used by automatic posting, so its group is fixed.</p>}
                        </div>

                        <div className="grid grid-cols-3 gap-3">
                            <div className="col-span-2 space-y-1.5">
                                <Label htmlFor="ledger-opening">Opening balance (₹)</Label>
                                <Input id="ledger-opening" inputMode="decimal" value={form.openingBalance} placeholder="0.00"
                                    onChange={(e) => setForm({ ...form, openingBalance: e.target.value })} />
                            </div>
                            <div className="space-y-1.5">
                                <Label>Dr / Cr</Label>
                                <Select value={form.openingType} onValueChange={(v) => setForm({ ...form, openingType: v as DrCr })}>
                                    <SelectTrigger><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="DR">Debit (Dr)</SelectItem>
                                        <SelectItem value="CR">Credit (Cr)</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                        </div>
                        <p className="-mt-2 text-xs text-slate-500">
                            Dr = we own it or someone owes us (cash, bank, customers). Cr = we owe it (suppliers, loans, capital).
                        </p>

                        {isBank && (
                            <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 p-3">
                                <div className="space-y-1.5">
                                    <Label htmlFor="bank-name">Bank name</Label>
                                    <Input id="bank-name" value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} />
                                </div>
                                <div className="space-y-1.5">
                                    <Label htmlFor="bank-acc">Account number</Label>
                                    <Input id="bank-acc" value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value })} />
                                </div>
                                <div className="space-y-1.5">
                                    <Label htmlFor="bank-ifsc">IFSC</Label>
                                    <Input id="bank-ifsc" value={form.ifsc} onChange={(e) => setForm({ ...form, ifsc: e.target.value.toUpperCase() })} />
                                </div>
                                <div className="space-y-1.5">
                                    <Label htmlFor="bank-branch">Branch</Label>
                                    <Input id="bank-branch" value={form.branch} onChange={(e) => setForm({ ...form, branch: e.target.value })} />
                                </div>
                            </div>
                        )}

                        <div className="grid grid-cols-2 gap-3">
                            {!isParty && (
                                <div className="space-y-1.5">
                                    <Label htmlFor="ledger-gstin">GSTIN</Label>
                                    <Input id="ledger-gstin" value={form.gstin} placeholder="Optional"
                                        onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })} />
                                </div>
                            )}
                            {showCreditDays && (
                                <div className="space-y-1.5">
                                    <Label htmlFor="ledger-days">Credit days</Label>
                                    <Input id="ledger-days" inputMode="numeric" value={form.creditDays} placeholder="e.g. 30"
                                        onChange={(e) => setForm({ ...form, creditDays: e.target.value })} />
                                </div>
                            )}
                        </div>

                        <div className="space-y-1.5">
                            <Label htmlFor="ledger-notes">Notes</Label>
                            <Textarea id="ledger-notes" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
                        </div>

                        <DialogFooter>
                            <Button type="button" variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>Cancel</Button>
                            <Button type="submit" disabled={saving}>{saving ? "Saving…" : editing ? "Save changes" : "Create ledger"}</Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            {/* Confirm: copy party balances */}
            <Dialog open={fillConfirmOpen} onOpenChange={(o) => !filling && setFillConfirmOpen(o)}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Use party balances as opening balances?</DialogTitle>
                        <DialogDescription>
                            For every customer and supplier whose ledger opening balance is still ₹0, this copies the balance shown on the
                            Parties page into the ledger. Ledgers you have already filled in are not touched. Review the amounts afterwards —
                            past balances may have been reset by hand.
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setFillConfirmOpen(false)} disabled={filling}>Cancel</Button>
                        <Button onClick={handleFillOpenings} disabled={filling}>{filling ? "Copying…" : "Copy balances"}</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
