"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageInfo, SortHeader, TablePagination, TableSearch, useServerTable } from "@/components/accounting/server-table";
import { useAuth } from "@/context/auth-context";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Plus, Trash2, Edit2, ShieldAlert, User as UserIcon, Loader2 } from "lucide-react";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { RoleGate } from "@/components/auth/role-gate";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { isAdminLikeRole } from "@/lib/roles";
import { ACCOUNTING_PERMISSION_KEYS, ALL_PERMISSIONS, PERMISSION_LABELS, ROLE_DEFAULTS, type Permission } from "@/lib/permissions";
import { ACCOUNTING_MENU } from "@/components/accounting/accounting-menu";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

interface User {
    id: string;
    username: string;
    name: string;
    role: string;
    canGenerateInvoice: boolean;
    permissions: string[];
    createdAt: string;
}

/** Saved in a per-user list once its Accounting switches are set here (the server then uses this list for Accounting too) */
const ACCOUNTING_CONFIGURED = "acc_configured";

/**
 * Per-user permission switches. Only the permissions this user's role has (Settings → Role Permissions) are listed;
 * turn one off to take it away from this person. An empty list means "same as the role".
 */
function PermissionEditor({ role, permissions, roleMap, onChange }: {
    role: string;
    permissions: string[];
    roleMap: Record<string, string[]>;
    onChange: (next: string[]) => void;
}) {
    const roleList = roleMap[role] ?? ROLE_DEFAULTS[role] ?? [];
    // A list saved before Accounting switches existed takes its Accounting part from the role
    const own = permissions.length === 0
        ? []
        : permissions.includes(ACCOUNTING_CONFIGURED)
            ? permissions
            : [...permissions.filter(p => !ACCOUNTING_PERMISSION_KEYS.includes(p)), ...roleList.filter(p => ACCOUNTING_PERMISSION_KEYS.includes(p)), ACCOUNTING_CONFIGURED];
    const effective = own.length ? own : roleList;
    const toggle = (perm: string) => {
        const base = own.length ? own : [...roleList, ACCOUNTING_CONFIGURED];
        onChange(base.includes(perm) ? base.filter(p => p !== perm) : [...base, perm]);
    };

    const general = ALL_PERMISSIONS.filter(p => roleList.includes(p));
    const accountingGroups = ACCOUNTING_MENU
        .map(group => ({ ...group, items: group.items.filter(item => roleList.includes(item.permission)) }))
        .filter(group => group.items.length > 0);
    const allowed = [...general, ...accountingGroups.flatMap(g => g.items.map(i => i.permission))];
    const onCount = allowed.filter(p => effective.includes(p)).length;

    const row = (perm: string, label: string) => (
        <div key={perm} className="flex items-center justify-between gap-3 py-1">
            <Label className="text-xs font-normal text-slate-600">{label}</Label>
            <Switch checked={effective.includes(perm)} onCheckedChange={() => toggle(perm)} />
        </div>
    );

    if (isAdminLikeRole(role)) {
        return (
            <div className="rounded-lg border bg-slate-50/50 p-4 text-sm text-slate-600">
                <p className="font-medium text-slate-800">Permissions</p>
                <p className="mt-1">Administrators always have full access to every module.</p>
            </div>
        );
    }

    return (
        <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
                <div>
                    <Label className="text-sm font-medium">Permissions</Label>
                    <p className="text-xs text-slate-400">
                        {permissions.length === 0 ? "Same as the role" : "Custom for this user"} · {onCount} of {allowed.length} on
                    </p>
                </div>
                {permissions.length > 0 && (
                    <button type="button" onClick={() => onChange([])} className="text-xs text-blue-600 hover:underline">
                        Use role defaults
                    </button>
                )}
            </div>
            <div className="max-h-[55vh] space-y-3 overflow-y-auto rounded-lg border bg-slate-50/50 p-3">
                {allowed.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500">This role has no permissions turned on. Set them in Settings → Role Permissions.</p>
                ) : (
                    <>
                        {general.length > 0 && (
                            <div className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
                                {general.map(perm => row(perm, PERMISSION_LABELS[perm as Permission].label))}
                            </div>
                        )}
                        {accountingGroups.map(group => (
                            <div key={group.section} className="border-t pt-2">
                                <p className="pb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{group.section}</p>
                                <div className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
                                    {group.items.map(item => row(item.permission, item.label))}
                                </div>
                            </div>
                        ))}
                    </>
                )}
            </div>
            <p className="text-[11px] text-slate-400">Only what this role allows is listed. To give more, change the role in Settings → Role Permissions.</p>
        </div>
    );
}

export default function UsersPage() {
    const [users, setUsers] = useState<User[]>([]);
    const [loading, setLoading] = useState(true);
    const [isDialogOpen, setIsDialogOpen] = useState(false);
    const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
    const [isCreating, setIsCreating] = useState(false);
    const [isUpdating, setIsUpdating] = useState(false);
    const [editingUserId, setEditingUserId] = useState<string | null>(null);
    const { token, user: currentUser } = useAuth();
    // Each role's permissions (Settings → Role Permissions), shown when a user has no custom list
    const [roleMap, setRoleMap] = useState<Record<string, string[]>>({});

    // Form state
    const [formData, setFormData] = useState({
        username: "",
        password: "",
        name: "",
        role: "BILLING_OPERATOR",
        canGenerateInvoice: false,
        permissions: [] as string[],
    });

    const [editFormData, setEditFormData] = useState({
        username: "",
        password: "",
        name: "",
        role: "BILLING_OPERATOR",
        canGenerateInvoice: false,
        permissions: [] as string[],
    });

    const isAdmin = isAdminLikeRole(currentUser?.role);

    // Server-side table: page, page size (10/25/50/100), sorting and search
    const table = useServerTable<"name" | "username" | "role" | "createdAt">({ defaultSort: "createdAt", defaultDir: "desc" });
    const [pageInfo, setPageInfo] = useState<PageInfo | null>(null);
    const requestSeq = useRef(0); // only the newest request may fill the table

    const fetchUsers = useCallback(async () => {
        if (!token) return;
        const seq = ++requestSeq.current;
        setLoading(true);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
            const response = await fetch(`${API_BASE}/users?${table.query}`, {
                headers: { Authorization: `Bearer ${token}` },
                signal: controller.signal,
            });
            if (!response.ok) throw new Error(`Could not load users (${response.status})`);
            const data = await response.json();
            if (seq !== requestSeq.current) return;
            setUsers(Array.isArray(data?.items) ? data.items : []);
            setPageInfo(data);
        } catch (error) {
            if (seq !== requestSeq.current) return;
            toast.error((error as Error).name === "AbortError" ? "Loading users took too long. Please try again." : (error as Error).message);
        } finally {
            clearTimeout(timer);
            if (seq === requestSeq.current) setLoading(false);
        }
    }, [token, table.query]);

    useEffect(() => {
        if (isAdmin) void fetchUsers();
    }, [isAdmin, fetchUsers]);

    useEffect(() => {
        if (!token || !isAdmin) return;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        let cancelled = false; // the page re-ran this load itself — not an error
        fetch(`${API_BASE}/permissions/roles`, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal })
            .then(r => {
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                return r.json();
            })
            .then(data => { if (!cancelled && data && typeof data === "object") setRoleMap(data); })
            .catch(() => { if (!cancelled) toast.error("Could not load role permissions — showing built-in defaults"); })
            .finally(() => clearTimeout(timer));
        return () => { cancelled = true; clearTimeout(timer); controller.abort(); };
    }, [token, isAdmin]);

    const handleCreateUser = async (e: React.FormEvent) => {
        e.preventDefault();
        setIsCreating(true);
        console.log("Attempting to create user with data:", formData);
        
        try {
            const response = await fetch(`${API_BASE}/users`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify(formData),
            });
            
            console.log("Response status:", response.status);
            const result = await response.json();
            console.log("Response JSON:", result);

            if (response.ok) {
                toast.success("User created successfully");
                setIsDialogOpen(false);
                setFormData({ username: "", password: "", name: "", role: "BILLING_OPERATOR", canGenerateInvoice: false, permissions: [] });
                fetchUsers();
            } else {
                const message = result.message || "Failed to create user";
                toast.error(message);
                console.error("Create user failed:", message);
                
                if (response.status === 409) {
                    toast.error("Tip: This username is already taken. Please try another one.");
                }
            }
        } catch (error) {
            toast.error("Network error. Please check if backend is running.");
            console.error("Failed to create user (exception):", error);
        } finally {
            setIsCreating(false);
        }
    };

    const handleDeleteUser = async (id: string) => {
        if (!confirm("Are you sure you want to delete this user?")) return;
        try {
            const response = await fetch(`${API_BASE}/users/${id}`, {
                method: "DELETE",
                headers: { Authorization: `Bearer ${token}` },
            });
            if (response.ok) {
                toast.success("User deleted successfully");
                fetchUsers();
            } else {
                toast.error("Failed to delete user");
            }
        } catch (error) {
            console.error("Failed to delete user:", error);
        }
    };

    const openEditDialog = (user: User) => {
        setEditingUserId(user.id);
        setEditFormData({
            username: user.username,
            password: "",
            name: user.name,
            role: user.role,
            canGenerateInvoice: user.canGenerateInvoice,
            permissions: user.permissions ?? [],
        });
        setIsEditDialogOpen(true);
    };

    const handleUpdateUser = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!editingUserId) return;

        setIsUpdating(true);
        try {
            const payload = {
                username: editFormData.username,
                name: editFormData.name,
                role: editFormData.role,
                canGenerateInvoice: editFormData.role === "SALES_REP" ? editFormData.canGenerateInvoice : false,
                permissions: editFormData.permissions,
                ...(editFormData.password ? { password: editFormData.password } : {}),
            };

            const response = await fetch(`${API_BASE}/users/${editingUserId}`, {
                method: "PATCH",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify(payload),
            });

            const result = await response.json().catch(() => ({}));

            if (response.ok) {
                toast.success("User updated successfully");
                setIsEditDialogOpen(false);
                setEditingUserId(null);
                fetchUsers();
            } else {
                toast.error(result.message || "Failed to update user");
            }
        } catch (error) {
            toast.error("Network error. Please check if backend is running.");
            console.error("Failed to update user:", error);
        } finally {
            setIsUpdating(false);
        }
    };

    const getRoleBadge = (role: string) => {
        switch (role) {
            case "ADMIN": return <Badge variant="default" className="bg-purple-600">Admin</Badge>;
            case "DEVELOPER": return <Badge variant="default" className="bg-slate-900">Developer</Badge>;
            case "BILLING_OPERATOR": return <Badge variant="secondary">Billing</Badge>;
            case "WAREHOUSE_MANAGER": return <Badge variant="outline">Warehouse</Badge>;
            case "ACCOUNTANT": return <Badge variant="secondary" className="bg-emerald-100 text-emerald-700 border-emerald-200">Accountant</Badge>;
            case "SALES_REP": return <Badge variant="secondary" className="bg-blue-100 text-blue-700">Sales Rep</Badge>;
            default: return <Badge variant="outline">{role}</Badge>;
        }
    };

    return (
        <RoleGate
            allowedRoles={["ADMIN"]}
            fallback={
                <div className="flex flex-col items-center justify-center h-[60vh] space-y-4 text-center">
                    <div className="bg-red-50 p-6 rounded-full">
                        <ShieldAlert className="h-16 w-16 text-red-500" />
                    </div>
                    <h1 className="text-2xl font-bold">Access Denied</h1>
                    <p className="text-slate-500 max-w-sm">
                        You don't have permission to view this page. Please contact your system administrator if you believe this is an error.
                    </p>
                    <Button variant="outline" onClick={() => window.location.href = "/"}>Back to Dashboard</Button>
                </div>
            }
        >
            <div className="space-y-6 pb-24 md:pb-0">
                <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3">
                    <div>
                        <h1 className="text-2xl font-bold tracking-tight text-slate-900 font-medium">User Management</h1>
                        <p className="text-slate-500 text-sm">Create and manage staff access levels</p>
                    </div>
                    <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
                        <DialogTrigger asChild>
                            <Button className="gap-2 bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm border-0">
                                <Plus className="h-4 w-4" /> Add User
                            </Button>
                        </DialogTrigger>
                        <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto">
                            <DialogHeader>
                                <DialogTitle>Create New User</DialogTitle>
                            </DialogHeader>
                            <form onSubmit={handleCreateUser} className="pt-2">
                                <div className="grid gap-6 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
                                <div className="space-y-4">
                                <div className="space-y-1.5">
                                    <Label className="text-sm font-medium">Full Name</Label>
                                    <Input
                                        placeholder="Enter full name"
                                        value={formData.name}
                                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                        required
                                        className="h-10"
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <Label className="text-sm font-medium">Username</Label>
                                    <Input
                                        placeholder="Choose a unique username"
                                        value={formData.username}
                                        onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                                        required
                                        className="h-10"
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <Label className="text-sm font-medium">Password</Label>
                                    <Input
                                        type="password"
                                        placeholder="Enter password"
                                        value={formData.password}
                                        onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                                        required
                                        className="h-10"
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <Label className="text-sm font-medium">Access Role</Label>
                                    <Select
                                        value={formData.role}
                                        onValueChange={(val) => setFormData({ ...formData, role: val })}
                                    >
                                        <SelectTrigger className="h-10 w-full">
                                            <SelectValue placeholder="Select a role" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="ADMIN">System Administrator</SelectItem>
                                            <SelectItem value="DEVELOPER">Developer</SelectItem>
                                            <SelectItem value="BILLING_OPERATOR">Billing Operator</SelectItem>
                                            <SelectItem value="WAREHOUSE_MANAGER">Warehouse Manager</SelectItem>
                                            <SelectItem value="ACCOUNTANT">Accountant</SelectItem>
                                            <SelectItem value="SALES_REP">Sales Representative</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>

                                {formData.role === "SALES_REP" && (
                                    <div className="flex items-center justify-between p-3 border rounded-lg bg-slate-50/50">
                                        <div className="space-y-0.5">
                                            <Label className="text-sm font-medium">Invoice Permission</Label>
                                            <p className="text-xs text-slate-500">Allow this user to generate invoices</p>
                                        </div>
                                        <Switch
                                            checked={formData.canGenerateInvoice}
                                            onCheckedChange={(checked) => setFormData({ ...formData, canGenerateInvoice: checked })}
                                        />
                                    </div>
                                )}

                                </div>

                                {/* Per-user permission overrides */}
                                <PermissionEditor
                                    role={formData.role}
                                    permissions={formData.permissions}
                                    roleMap={roleMap}
                                    onChange={(next) => setFormData(prev => ({ ...prev, permissions: next }))}
                                />
                                </div>

                                <div className="mt-6 flex justify-end gap-2 border-t pt-4">
                                <Button type="button" variant="outline" className="h-10" onClick={() => setIsDialogOpen(false)}>Cancel</Button>
                                <Button type="submit" className="h-10 px-6 bg-indigo-600 hover:bg-indigo-700" disabled={isCreating}>
                                    {isCreating ? (
                                        <>
                                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                            Creating...
                                        </>
                                    ) : "Create Account"}
                                </Button>
                                </div>
                            </form>
                        </DialogContent>
                    </Dialog>
                    <Dialog open={isEditDialogOpen} onOpenChange={setIsEditDialogOpen}>
                        <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto">
                            <DialogHeader>
                                <DialogTitle>Edit User</DialogTitle>
                            </DialogHeader>
                            <form onSubmit={handleUpdateUser} className="pt-2">
                                <div className="grid gap-6 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
                                <div className="space-y-4">
                                <div className="space-y-1.5">
                                    <Label className="text-sm font-medium">Full Name</Label>
                                    <Input
                                        placeholder="Enter full name"
                                        value={editFormData.name}
                                        onChange={(e) => setEditFormData({ ...editFormData, name: e.target.value })}
                                        required
                                        className="h-10"
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <Label className="text-sm font-medium">Username</Label>
                                    <Input
                                        placeholder="Choose a unique username"
                                        value={editFormData.username}
                                        onChange={(e) => setEditFormData({ ...editFormData, username: e.target.value })}
                                        required
                                        className="h-10"
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <Label className="text-sm font-medium">New Password</Label>
                                    <Input
                                        type="password"
                                        placeholder="Leave blank to keep current password"
                                        value={editFormData.password}
                                        onChange={(e) => setEditFormData({ ...editFormData, password: e.target.value })}
                                        className="h-10"
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <Label className="text-sm font-medium">Access Role</Label>
                                    <Select
                                        value={editFormData.role}
                                        onValueChange={(val) => setEditFormData({
                                            ...editFormData,
                                            role: val,
                                            canGenerateInvoice: val === "SALES_REP" ? editFormData.canGenerateInvoice : false,
                                        })}
                                    >
                                        <SelectTrigger className="h-10 w-full">
                                            <SelectValue placeholder="Select a role" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="ADMIN">System Administrator</SelectItem>
                                            <SelectItem value="DEVELOPER">Developer</SelectItem>
                                            <SelectItem value="BILLING_OPERATOR">Billing Operator</SelectItem>
                                            <SelectItem value="WAREHOUSE_MANAGER">Warehouse Manager</SelectItem>
                                            <SelectItem value="ACCOUNTANT">Accountant</SelectItem>
                                            <SelectItem value="SALES_REP">Sales Representative</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>

                                {editFormData.role === "SALES_REP" && (
                                    <div className="flex items-center justify-between p-3 border rounded-lg bg-slate-50/50">
                                        <div className="space-y-0.5">
                                            <Label className="text-sm font-medium">Invoice Permission</Label>
                                            <p className="text-xs text-slate-500">Allow this user to generate invoices</p>
                                        </div>
                                        <Switch
                                            checked={editFormData.canGenerateInvoice}
                                            onCheckedChange={(checked) => setEditFormData({ ...editFormData, canGenerateInvoice: checked })}
                                        />
                                    </div>
                                )}

                                </div>

                                {/* Per-user permission overrides */}
                                <PermissionEditor
                                    role={editFormData.role}
                                    permissions={editFormData.permissions}
                                    roleMap={roleMap}
                                    onChange={(next) => setEditFormData(prev => ({ ...prev, permissions: next }))}
                                />
                                </div>

                                <div className="mt-6 flex justify-end gap-2 border-t pt-4">
                                <Button type="button" variant="outline" className="h-10" onClick={() => setIsEditDialogOpen(false)}>Cancel</Button>
                                <Button type="submit" className="h-10 px-6 bg-indigo-600 hover:bg-indigo-700" disabled={isUpdating}>
                                    {isUpdating ? (
                                        <>
                                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                            Saving...
                                        </>
                                    ) : "Save Changes"}
                                </Button>
                                </div>
                            </form>
                        </DialogContent>
                    </Dialog>
                </div>

                <Card className="shadow-sm border-slate-200">
                    <div className="bg-slate-50/50 border-b border-slate-100 py-3 px-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <p className="text-base font-semibold text-slate-800">System Users</p>
                        <TableSearch table={table} placeholder="Search name or username" className="sm:max-w-xs" />
                    </div>
                    <CardContent className="p-0">
                        {/* Same scrolling as the Accounting tables: both scrollbars, column headings stay in view */}
                        <div className="acct-scroll">
                        <Table className="min-w-[600px]">
                            <TableHeader className="bg-slate-50">
                                <TableRow>
                                    <TableHead className="px-6"><SortHeader table={table} field="name" label="Name" /></TableHead>
                                    <TableHead><SortHeader table={table} field="username" label="Username" /></TableHead>
                                    <TableHead><SortHeader table={table} field="role" label="Role" /></TableHead>
                                    <TableHead><SortHeader table={table} field="createdAt" label="Joined Date" /></TableHead>
                                    <TableHead className="text-right px-6">Actions</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {loading ? (
                                    Array.from({ length: 6 }).map((_, i) => (
                                        <TableRow key={i}>
                                            <TableCell colSpan={5} className="px-6 py-3"><Skeleton className="h-8 w-full" /></TableCell>
                                        </TableRow>
                                    ))
                                ) : users.length === 0 ? (
                                    <TableRow>
                                        <TableCell colSpan={5} className="text-center py-16 text-slate-500">
                                            <div className="bg-slate-50 rounded-full h-12 w-12 flex items-center justify-center mx-auto mb-3 text-slate-400">
                                                <UserIcon className="h-6 w-6" />
                                            </div>
                                            {table.debouncedSearch ? (
                                                <p className="font-medium text-slate-600">No users match &quot;{table.debouncedSearch}&quot;</p>
                                            ) : (
                                                <>
                                                    <p className="font-medium text-slate-600">No users found</p>
                                                    <p className="text-sm">Click &quot;Add User&quot; to create your first team member.</p>
                                                </>
                                            )}
                                        </TableCell>
                                    </TableRow>
                                ) : (
                                    users.map((u) => (
                                        <TableRow key={u.id} className="hover:bg-indigo-50/30 transition-colors">
                                            <TableCell className="px-6">
                                                <div className="flex items-center gap-3">
                                                    <div className="h-9 w-9 rounded-full bg-indigo-100 flex items-center justify-center ring-2 ring-white">
                                                        <UserIcon className="h-4 w-4 text-indigo-600" />
                                                    </div>
                                                    <div className="flex flex-col">
                                                        <span className="font-semibold text-slate-900">{u.name}</span>
                                                        <span className="text-[10px] text-indigo-600 font-medium uppercase tracking-wider">{u.id.substring(0, 8)}</span>
                                                    </div>
                                                </div>
                                            </TableCell>
                                            <TableCell className="text-slate-600 font-medium">{u.username}</TableCell>
                                            <TableCell>
                                                <div className="flex flex-col items-start gap-1.5">
                                                    {getRoleBadge(u.role)}
                                                    {u.role === "SALES_REP" && (
                                                        <Badge variant="outline" className={`text-[10px] py-0 h-4 border-0 font-bold ${u.canGenerateInvoice ? "text-emerald-600" : "text-slate-400 italic font-medium"}`}>
                                                            {u.canGenerateInvoice ? "• INVOICING ALLOWED" : "ORDERING ONLY"}
                                                        </Badge>
                                                    )}
                                                </div>
                                            </TableCell>
                                            <TableCell className="text-slate-500 text-xs tabular-nums">
                                                {new Date(u.createdAt).toLocaleDateString(undefined, {
                                                    day: '2-digit',
                                                    month: 'short',
                                                    year: 'numeric'
                                                })}
                                            </TableCell>
                                            <TableCell className="text-right px-6">
                                                <div className="flex justify-end gap-1">
                                                    <Button
                                                        variant="ghost"
                                                        size="icon"
                                                        className="h-8 w-8 text-slate-400 hover:text-indigo-600 hover:bg-white shadow-none transition-all"
                                                        onClick={() => openEditDialog(u)}
                                                    >
                                                        <Edit2 className="h-4 w-4" />
                                                    </Button>
                                                    <Button
                                                        variant="ghost"
                                                        size="icon"
                                                        className="h-8 w-8 text-slate-400 hover:text-red-500 hover:bg-white shadow-none transition-all"
                                                        onClick={() => handleDeleteUser(u.id)}
                                                        disabled={u.id === currentUser?.id}
                                                    >
                                                        <Trash2 className="h-4 w-4" />
                                                    </Button>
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
                <TablePagination table={table} info={pageInfo} loading={loading} noun="user" />
            </div>
        </RoleGate>
    );
}
