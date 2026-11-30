"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/context/auth-context";
import { isAdminLikeRole } from "@/lib/roles";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

// One request per login session, shared by every component that asks
const cache = new Map<string, Promise<string[]>>();

function fetchMyPermissions(token: string): Promise<string[]> {
    let pending = cache.get(token);
    if (!pending) {
        pending = (async () => {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 10000);
            try {
                const res = await fetch(`${API_BASE}/permissions/me`, {
                    headers: { Authorization: `Bearer ${token}` },
                    signal: controller.signal,
                });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const data = await res.json();
                return Array.isArray(data?.permissions) ? (data.permissions as string[]) : [];
            } finally {
                clearTimeout(timer);
            }
        })();
        pending.catch(() => cache.delete(token)); // allow a retry after a failure
        cache.set(token, pending);
    }
    return pending;
}

/**
 * The signed-in user's effective permissions (Settings → Role Permissions, or their own list from the Users page).
 * Admin/Developer always have everything. `permissions` is null while loading.
 */
export function useMyPermissions() {
    const { token, user } = useAuth();
    const adminLike = isAdminLikeRole(user?.role);
    const [loaded, setLoaded] = useState<{ token: string; permissions: string[] } | null>(null);

    useEffect(() => {
        if (!token || adminLike) return;
        let active = true;
        fetchMyPermissions(token)
            .then((permissions) => { if (active) setLoaded({ token, permissions }); })
            .catch(() => { if (active) setLoaded({ token, permissions: [] }); });
        return () => { active = false; };
    }, [token, adminLike]);

    const permissions = !user ? null : adminLike ? null : loaded?.token === token ? loaded.permissions : null;
    const loading = Boolean(user) && !adminLike && permissions === null;
    const can = (permission: string) => adminLike || (permissions?.includes(permission) ?? false);
    const canAny = (list: readonly string[]) => adminLike || list.some((p) => permissions?.includes(p));
    return { loading, can, canAny };
}
