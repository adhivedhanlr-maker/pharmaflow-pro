"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ChevronRight, FolderTree, Lock, Pencil, Plus } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { AccountGroup, NATURE_LABELS, NATURE_ORDER, accountingFetch } from "@/lib/accounting-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

interface TreeRow {
    group: AccountGroup;
    depth: number;
    totalLedgers: number;
}

function buildTree(groups: AccountGroup[], nature: string): TreeRow[] {
    const children = new Map<string | null, AccountGroup[]>();
    for (const g of groups) {
        const key = g.parentId ?? null;
        children.set(key, [...(children.get(key) ?? []), g]);
    }
    // Ledgers placed directly in this group (matches the Ledgers page filter)
    const countAll = (id: string): number => groups.find((g) => g.id === id)?.ledgerCount ?? 0;

    const rows: TreeRow[] = [];
    const walk = (parentId: string | null, depth: number) => {
        for (const g of children.get(parentId) ?? []) {
            if (depth === 0 && g.nature !== nature) continue;
            rows.push({ group: g, depth, totalLedgers: countAll(g.id) });
            walk(g.id, depth + 1);
        }
    };
    walk(null, 0);
    return rows;
}

export default function ChartOfAccountsPage() {
    const { token } = useAuth();
    const [groups, setGroups] = useState<AccountGroup[]>([]);
    const [loading, setLoading] = useState(true);

    const [dialogOpen, setDialogOpen] = useState(false);
    const [editing, setEditing] = useState<AccountGroup | null>(null);
    const [name, setName] = useState("");
    const [parentId, setParentId] = useState("");
    const [saving, setSaving] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const data = await accountingFetch<AccountGroup[]>(token, "/groups");
            setGroups(data ?? []);
        } catch (error) {
            toast.error((error as Error).message);
        } finally {
            setLoading(false);
        }
    }, [token]);

    useEffect(() => {
        if (token) load();
    }, [token, load]);

    const trees = useMemo(
        () => NATURE_ORDER.map((nature) => ({ nature, rows: buildTree(groups, nature) })),
        [groups],
    );

    const openCreate = (parent?: AccountGroup) => {
        setEditing(null);
        setName("");
        setParentId(parent?.id ?? "");
        setDialogOpen(true);
    };

    const openEdit = (group: AccountGroup) => {
        setEditing(group);
        setName(group.name);
        setParentId(group.parentId ?? "");
        setDialogOpen(true);
    };

    const handleSave = async () => {
        if (!name.trim()) return toast.error("Enter the group name");
        if (!parentId) return toast.error("Choose the parent group");
        setSaving(true);
        try {
            if (editing) {
                await accountingFetch(token, `/groups/${editing.id}`, { method: "PATCH", body: { name, parentId } });
                toast.success("Group updated");
            } else {
                await accountingFetch(token, "/groups", { method: "POST", body: { name, parentId } });
                toast.success("Group created");
            }
            setDialogOpen(false);
            load();
        } catch (error) {
            toast.error((error as Error).message);
        } finally {
            setSaving(false);
        }
    };

    const toggleActive = async (group: AccountGroup) => {
        try {
            await accountingFetch(token, `/groups/${group.id}`, { method: "PATCH", body: { isActive: !group.isActive } });
            toast.success(group.isActive ? "Group deactivated" : "Group reactivated");
            load();
        } catch (error) {
            toast.error((error as Error).message);
        }
    };

    // Parent choices: active groups, same type when editing, and never the group itself
    const editingNature = editing?.nature;
    const parentChoices = trees.flatMap(({ nature, rows }) =>
        rows
            .filter(({ group }) => group.isActive && group.id !== editing?.id && (!editingNature || group.nature === editingNature))
            .map((r) => ({ ...r, nature })),
    );

    return (
        <div className="space-y-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-slate-500">
                    Groups organise your ledgers. Built-in groups <Lock className="inline h-3 w-3" /> are fixed; you can add your own sub-groups under them.
                </p>
                <Button onClick={() => openCreate()}>
                    <Plus className="mr-2 h-4 w-4" /> New Group
                </Button>
            </div>

            {loading ? (
                <div className="grid gap-4 lg:grid-cols-2">
                    {Array.from({ length: 4 }).map((_, i) => (
                        <Card key={i}>
                            <CardHeader><Skeleton className="h-5 w-32" /></CardHeader>
                            <CardContent className="space-y-2">
                                {Array.from({ length: 5 }).map((__, j) => <Skeleton key={j} className="h-4 w-full" />)}
                            </CardContent>
                        </Card>
                    ))}
                </div>
            ) : (
                <div className="grid gap-4 lg:grid-cols-2">
                    {trees.map(({ nature, rows }) => (
                        <Card key={nature}>
                            <CardHeader className="pb-2">
                                <CardTitle className="flex items-center gap-2 text-base">
                                    <FolderTree className="h-4 w-4 text-blue-600" /> {NATURE_LABELS[nature]}
                                </CardTitle>
                            </CardHeader>
                            <CardContent className="p-0 pb-2">
                                <ul className="divide-y divide-slate-100">
                                    {rows.map(({ group, depth, totalLedgers }) => (
                                        <li key={group.id} className={`flex items-center gap-2 px-4 py-2 text-sm ${group.isActive ? "" : "opacity-50"}`}>
                                            <span style={{ paddingLeft: depth * 16 }} className="flex min-w-0 flex-1 items-center gap-1.5">
                                                {depth > 0 && <ChevronRight className="h-3 w-3 shrink-0 text-slate-300" />}
                                                <span className={`truncate ${depth === 0 ? "font-semibold text-slate-900" : "text-slate-700"}`}>{group.name}</span>
                                                {group.isSystem && <Lock className="h-3 w-3 shrink-0 text-slate-400" aria-label="Built-in group" />}
                                                {!group.isActive && <Badge variant="outline">Inactive</Badge>}
                                            </span>
                                            <Link
                                                href={`/app/accounting/ledgers?groupId=${group.id}`}
                                                className="shrink-0 text-xs text-blue-600 hover:underline"
                                            >
                                                {totalLedgers} ledger{totalLedgers === 1 ? "" : "s"}
                                            </Link>
                                            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => openCreate(group)} aria-label={`Add sub-group under ${group.name}`} title="Add sub-group">
                                                <Plus className="h-3.5 w-3.5" />
                                            </Button>
                                            {!group.isSystem && (
                                                <>
                                                    <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => openEdit(group)} aria-label={`Edit ${group.name}`}>
                                                        <Pencil className="h-3.5 w-3.5" />
                                                    </Button>
                                                    <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => toggleActive(group)}>
                                                        {group.isActive ? "Deactivate" : "Activate"}
                                                    </Button>
                                                </>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            </CardContent>
                        </Card>
                    ))}
                </div>
            )}

            <Dialog open={dialogOpen} onOpenChange={(o) => !saving && setDialogOpen(o)}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>{editing ? "Edit Group" : "New Group"}</DialogTitle>
                        <DialogDescription>A new group takes its type (asset, liability, income, expense) from its parent.</DialogDescription>
                    </DialogHeader>
                    <form
                        className="space-y-4"
                        onSubmit={(e) => {
                            e.preventDefault();
                            handleSave();
                        }}
                    >
                        <div className="space-y-1.5">
                            <Label htmlFor="group-name">Group name</Label>
                            <Input id="group-name" value={name} autoFocus onChange={(e) => setName(e.target.value)} placeholder="e.g. Vehicle Expenses" />
                        </div>
                        <div className="space-y-1.5">
                            <Label>Parent group</Label>
                            <Select value={parentId} onValueChange={setParentId}>
                                <SelectTrigger><SelectValue placeholder="Choose parent" /></SelectTrigger>
                                <SelectContent>
                                    {NATURE_ORDER.map((nature) => {
                                        const items = parentChoices.filter((c) => c.nature === nature);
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
                        </div>
                        <DialogFooter>
                            <Button type="button" variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>Cancel</Button>
                            <Button type="submit" disabled={saving}>{saving ? "Saving…" : editing ? "Save changes" : "Create group"}</Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </div>
    );
}
