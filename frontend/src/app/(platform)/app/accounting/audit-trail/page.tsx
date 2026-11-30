"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Download } from "lucide-react";
import { SortHeader, TablePagination, TableSearch, allRowsQuery, useServerTable } from "@/components/accounting/server-table";
import { useAuth } from "@/context/auth-context";
import { AuditTrail, accountingFetch } from "@/lib/accounting-api";
import { downloadCsv } from "@/lib/report-export";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";


/** Shows the useful parts of an audit record's details as short "key: value" text. */
function summarise(details: unknown): string {
    if (!details || typeof details !== "object") return "";
    return Object.entries(details as Record<string, unknown>)
        .filter(([, v]) => v !== null && v !== undefined && v !== "" && typeof v !== "object")
        .slice(0, 6)
        .map(([k, v]) => `${k}: ${String(v)}`)
        .join(" · ");
}

export default function AuditTrailPage() {
    const { token } = useAuth();
    const [from, setFrom] = useState("");
    const [to, setTo] = useState("");
    const [action, setAction] = useState("all");
    const [userId, setUserId] = useState("all");
    const [data, setData] = useState<AuditTrail | null>(null);
    const [loading, setLoading] = useState(true);

    const table = useServerTable<"at" | "action">({ defaultSort: "at", defaultDir: "desc", resetKey: `${from}|${to}|${action}|${userId}` });
    const withFilters = (params: URLSearchParams) => {
        if (from) params.set("from", from);
        if (to) params.set("to", to);
        if (action !== "all") params.set("action", action);
        if (userId !== "all") params.set("userId", userId);
        return params;
    };

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const params = withFilters(new URLSearchParams(table.query));
            setData(await accountingFetch<AuditTrail>(token, `/audit-trail?${params}`));
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setLoading(false);
        }
    }, [token, from, to, action, userId, table.query]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (token) load();
    }, [token, load]);

    const exportCsv = async () => {
        try {
            const d = await accountingFetch<AuditTrail>(token, `/audit-trail?${withFilters(allRowsQuery(table))}`);
            downloadCsv("Accounting audit trail", ["When", "User", "Role", "Action", "Record", "Details", "IP"], d.items.map((i) => [new Date(i.at).toLocaleString("en-IN"), i.user.name, i.user.role ?? "", i.actionLabel, `${i.entity ?? ""} ${i.entityId ?? ""}`, summarise(i.details), i.ipAddress ?? ""]));
        } catch (e) {
            toast.error((e as Error).message);
        }
    };


    return (
        <div className="space-y-4">
            <div className="grid gap-2 sm:grid-cols-2 lg:flex lg:items-center">
                <TableSearch table={table} placeholder="Search record or details" className="lg:max-w-xs" />
                <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" className="lg:w-40" />
                <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" className="lg:w-40" />
                <Select value={action} onValueChange={setAction}>
                    <SelectTrigger className="lg:w-64"><SelectValue placeholder="All actions" /></SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">All actions</SelectItem>
                        {data?.actions.map((a) => <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>)}
                    </SelectContent>
                </Select>
                <Select value={userId} onValueChange={setUserId}>
                    <SelectTrigger className="lg:w-48"><SelectValue placeholder="All users" /></SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">All users</SelectItem>
                        {data?.users.map((u) => <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>)}
                    </SelectContent>
                </Select>
                <Button variant="outline" onClick={exportCsv} disabled={!data} className="lg:ml-auto"><Download className="mr-2 h-4 w-4" /> Excel</Button>
            </div>

            <Card>
                <CardContent className="p-0">
                    <div className="acct-scroll">
                        <table className="w-full min-w-[760px] text-sm">
                            <thead className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500">
                                <tr>
                                    <th className="px-3 py-2"><SortHeader table={table} field="at" label="When" /></th>
                                    <th className="px-3 py-2">User</th>
                                    <th className="px-3 py-2"><SortHeader table={table} field="action" label="Action" /></th>
                                    <th className="px-3 py-2">Details</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading || !data ? (
                                    Array.from({ length: 8 }).map((_, i) => <tr key={i}><td colSpan={4} className="px-3 py-2"><Skeleton className="h-4 w-full" /></td></tr>)
                                ) : data.items.length === 0 ? (
                                    <tr><td colSpan={4} className="py-10 text-center text-slate-500">No accounting activity for these filters.</td></tr>
                                ) : data.items.map((i) => (
                                    <tr key={i.id} className="border-b border-slate-100 align-top">
                                        <td className="whitespace-nowrap px-3 py-2 text-slate-600">{new Date(i.at).toLocaleString("en-IN")}</td>
                                        <td className="px-3 py-2">{i.user.name}<div className="text-xs text-slate-400">{i.user.role}</div></td>
                                        <td className="px-3 py-2 font-medium">{i.actionLabel}<div className="text-xs font-normal text-slate-400">{i.entity}</div></td>
                                        <td className="max-w-md px-3 py-2 text-xs text-slate-600">{summarise(i.details) || "—"}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </CardContent>
            </Card>

            <TablePagination table={table} info={data} loading={loading} noun="record" />
            <p className="text-xs text-slate-500">Audit records cannot be edited or deleted.</p>
        </div>
    );
}
