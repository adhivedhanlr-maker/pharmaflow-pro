"use client";

import { useState, useEffect } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/context/auth-context";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { RoleGate } from "@/components/auth/role-gate";
import { SettingsBreadcrumb } from "@/components/ui/settings-breadcrumb";
import { Save, Loader2, ShieldAlert, RotateCcw } from "lucide-react";
import { ALL_PERMISSIONS, PERMISSION_LABELS, ROLE_DEFAULTS, type Permission } from "@/lib/permissions";
import { ACCOUNTING_MENU } from "@/components/accounting/accounting-menu";
import { toast } from "sonner";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

/** fetch with a 10-second timeout; throws with the server's message when the request fails */
async function request(url: string, init: RequestInit) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
        const res = await fetch(url, { ...init, signal: controller.signal });
        if (!res.ok) {
            const body = await res.json().catch(() => null);
            throw new Error(body?.message ?? `Request failed (${res.status})`);
        }
        return res;
    } catch (e) {
        if ((e as Error).name === "AbortError") throw new Error("The server took too long to respond. Please try again.");
        throw e;
    } finally {
        clearTimeout(timer);
    }
}

const ROLE_LABELS: Record<string, string> = {
    BILLING_OPERATOR: "Billing Operator",
    WAREHOUSE_MANAGER: "Warehouse Manager",
    ACCOUNTANT: "Accountant",
    SALES_REP: "Sales Representative",
};

const EDITABLE_ROLES = ["BILLING_OPERATOR", "WAREHOUSE_MANAGER", "ACCOUNTANT", "SALES_REP"] as const;
type EditableRole = typeof EDITABLE_ROLES[number];

const sameSet = (a: string[] = [], b: string[] = []) => a.length === b.length && a.every(p => b.includes(p));

export default function RolePermissionsPage() {
    const { token } = useAuth();
    // What is on screen (may have unsaved changes) and what the server last saved, per role
    const [rolePermissions, setRolePermissions] = useState<Record<string, string[]>>({ ...ROLE_DEFAULTS });
    const [savedPermissions, setSavedPermissions] = useState<Record<string, string[]>>({ ...ROLE_DEFAULTS });
    const [selectedRole, setSelectedRole] = useState<EditableRole>("BILLING_OPERATOR");
    const [loading, setLoading] = useState(true);
    const [savingPerms, setSavingPerms] = useState(false);

    useEffect(() => {
        if (!token) return;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        let cancelled = false;
        fetch(`${API_BASE}/permissions/roles`, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal })
            .then(r => {
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                return r.json();
            })
            .then(data => {
                if (cancelled || !data || typeof data !== "object") return;
                setRolePermissions(data);
                setSavedPermissions(data);
            })
            .catch(() => { if (!cancelled) toast.error("Could not load role permissions — showing built-in defaults"); })
            .finally(() => {
                clearTimeout(timer);
                if (!cancelled) setLoading(false);
            });
        return () => { cancelled = true; clearTimeout(timer); controller.abort(); };
    }, [token]);

    const isChanged = (role: string) => !sameSet(rolePermissions[role], savedPermissions[role]);

    const toggleRolePermission = (role: string, perm: string) => {
        setRolePermissions(prev => {
            const current = prev[role] ?? [];
            const next = current.includes(perm) ? current.filter(p => p !== perm) : [...current, perm];
            return { ...prev, [role]: next };
        });
    };

    const saveRolePermissions = async (role: string) => {
        setSavingPerms(true);
        try {
            await request(`${API_BASE}/permissions/roles/${role}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                body: JSON.stringify({ permissions: rolePermissions[role] ?? [] }),
            });
            setSavedPermissions(prev => ({ ...prev, [role]: rolePermissions[role] ?? [] }));
            toast.success(`${ROLE_LABELS[role] ?? role} permissions saved. Users with this role see the change after they refresh or log in again.`);
        } catch (e) {
            toast.error(`Could not save: ${(e as Error).message}`);
        } finally {
            setSavingPerms(false);
        }
    };

    const resetRolePermissions = async (role: string) => {
        try {
            await request(`${API_BASE}/permissions/roles/${role}`, {
                method: "DELETE",
                headers: { Authorization: `Bearer ${token}` },
            });
            const defaults = ROLE_DEFAULTS[role] ?? [];
            setRolePermissions(prev => ({ ...prev, [role]: defaults }));
            setSavedPermissions(prev => ({ ...prev, [role]: defaults }));
            toast.success(`${ROLE_LABELS[role] ?? role} reset to default permissions.`);
        } catch (e) {
            toast.error(`Could not reset: ${(e as Error).message}`);
        }
    };

    const perms = rolePermissions[selectedRole] ?? ROLE_DEFAULTS[selectedRole] ?? [];
    const allKeys = [...ALL_PERMISSIONS, ...ACCOUNTING_MENU.flatMap(g => g.items.map(i => i.permission))];
    const onCount = (role: string) => allKeys.filter(p => (rolePermissions[role] ?? []).includes(p)).length;

    const row = (perm: string, label: string) => (
        <div key={perm} className="flex items-center justify-between gap-3 rounded-md px-2 py-1.5 hover:bg-slate-50">
            <Label className="cursor-pointer text-sm font-normal text-slate-700">{label}</Label>
            <Switch checked={perms.includes(perm)} onCheckedChange={() => toggleRolePermission(selectedRole, perm)} />
        </div>
    );

    return (
        <RoleGate
            allowedRoles={["ADMIN"]}
            fallback={
                <div className="flex flex-col items-center justify-center h-[60vh] space-y-4 text-center">
                    <div className="bg-red-50 p-6 rounded-full">
                        <ShieldAlert className="h-16 w-16 text-red-500" />
                    </div>
                    <h1 className="text-2xl font-bold">Access Denied</h1>
                    <p className="text-slate-500 max-w-sm">Only administrators can manage role permissions.</p>
                    <Button variant="outline" onClick={() => window.location.href = "/app"}>Back to Dashboard</Button>
                </div>
            }
        >
            <div className="space-y-6 max-w-4xl">
                <SettingsBreadcrumb crumbs={[
                    { label: "Settings", href: "/app/settings" },
                    { label: "Role Permissions" },
                ]} />

                <div>
                    <h1 className="text-2xl font-bold tracking-tight">Role Permissions</h1>
                    <p className="text-muted-foreground">Choose a role to see and change what it can access. Individual users can be adjusted on the Users page.</p>
                </div>

                {/* Role picker: one role at a time */}
                <div className="flex flex-wrap gap-2" role="tablist" aria-label="Roles">
                    {EDITABLE_ROLES.map(role => {
                        const active = role === selectedRole;
                        return (
                            <button
                                key={role}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                onClick={() => setSelectedRole(role)}
                                className={`flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium transition-colors ${active ? "border-indigo-600 bg-indigo-600 text-white shadow-sm" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}
                            >
                                {ROLE_LABELS[role]}
                                <span className={`rounded-full px-2 py-0.5 text-[11px] ${active ? "bg-white/20 text-white" : "bg-slate-100 text-slate-500"}`}>
                                    {loading ? "…" : `${onCount(role)} on`}
                                </span>
                                {isChanged(role) && <span className={`h-2 w-2 rounded-full ${active ? "bg-amber-300" : "bg-amber-500"}`} title="Unsaved changes" />}
                            </button>
                        );
                    })}
                </div>

                <Card>
                    <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between space-y-0">
                        <div>
                            <CardTitle>{ROLE_LABELS[selectedRole]}</CardTitle>
                            <CardDescription>
                                {loading ? "Loading…" : `${onCount(selectedRole)} of ${allKeys.length} permissions on`}
                                {isChanged(selectedRole) && <span className="ml-2 font-medium text-amber-600">· Unsaved changes</span>}
                            </CardDescription>
                        </div>
                        <div className="flex gap-2">
                            <Button size="sm" variant="ghost" className="text-slate-500" disabled={loading || savingPerms} onClick={() => resetRolePermissions(selectedRole)}>
                                <RotateCcw className="mr-1 h-3.5 w-3.5" /> Reset defaults
                            </Button>
                            <Button size="sm" className="bg-indigo-600 hover:bg-indigo-700" disabled={loading || savingPerms || !isChanged(selectedRole)} onClick={() => saveRolePermissions(selectedRole)}>
                                {savingPerms ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1 h-3.5 w-3.5" />}
                                Save
                            </Button>
                        </div>
                    </CardHeader>
                    <CardContent className="space-y-6">
                        {loading ? (
                            <div className="space-y-3">
                                {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}
                            </div>
                        ) : (
                            <>
                                <section>
                                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">General</h3>
                                    <div className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
                                        {ALL_PERMISSIONS.map(perm => row(perm, PERMISSION_LABELS[perm as Permission].label))}
                                    </div>
                                </section>

                                {/* Accounting: one switch per Accounting page, grouped like the sidebar */}
                                <section className="border-t pt-5">
                                    <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Accounting</h3>
                                    <div className="space-y-4">
                                        {ACCOUNTING_MENU.map(group => (
                                            <div key={group.section}>
                                                <div className="pb-1 pl-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{group.section}</div>
                                                <div className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
                                                    {group.items.map(item => row(item.permission, item.label))}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </section>
                            </>
                        )}
                    </CardContent>
                </Card>
                <p className="text-xs text-slate-500">Changes are kept while you switch between roles; press Save on each role you changed. A dot on a role means it has unsaved changes.</p>
            </div>
        </RoleGate>
    );
}
