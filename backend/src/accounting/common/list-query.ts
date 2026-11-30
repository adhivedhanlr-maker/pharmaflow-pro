import { cleanText } from './accounting.utils';

/** Page sizes offered on every accounting table. */
export const PAGE_SIZES = [10, 25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 25;
/** Most rows returned when a report is exported or printed (pageSize=all). */
export const EXPORT_LIMIT = 10000;

export type SortDir = 'asc' | 'desc';

/** Raw query-string values for a paged, sorted, searchable list. */
export interface ListQueryInput {
    page?: string | number;
    pageSize?: string | number;
    sortBy?: string;
    sortDir?: string;
    search?: string;
    /** Older callers (e.g. the ledger search dropdown) send take/skip instead of page/pageSize. */
    take?: string | number;
    skip?: string | number;
}

export interface ListQuery<S extends string> {
    page: number;
    pageSize: number;
    skip: number;
    take: number;
    sortBy: S;
    sortDir: SortDir;
    search: string | null;
}

const toInt = (v: unknown) => {
    const n = typeof v === 'number' ? v : parseInt(String(v ?? ''), 10);
    return Number.isFinite(n) ? n : NaN;
};

/**
 * Normalises paging / sorting / search. Only whitelisted sort fields are accepted, page size is one of
 * 10 / 25 / 50 / 100 (default 25), and the page number is at least 1.
 */
export function parseListQuery<S extends string>(q: ListQueryInput, allowedSort: readonly S[], defaultSort: S, defaultDir: SortDir = 'asc'): ListQuery<S> {
    let pageSize = toInt(q.pageSize);
    let page = toInt(q.page);
    let skip: number;

    if (q.pageSize === 'all') {
        // Excel export / print: every matching row in one go (capped for safety)
        pageSize = EXPORT_LIMIT;
        page = 1;
        skip = 0;
    } else if (!Number.isNaN(pageSize) || Number.isNaN(toInt(q.take))) {
        pageSize = (PAGE_SIZES as readonly number[]).includes(pageSize) ? pageSize : DEFAULT_PAGE_SIZE;
        page = Number.isNaN(page) || page < 1 ? 1 : page;
        skip = (page - 1) * pageSize;
    } else {
        // Legacy take/skip (search dropdowns): allow up to 100 rows
        pageSize = Math.min(Math.max(toInt(q.take), 1), 100);
        skip = Math.max(Number.isNaN(toInt(q.skip)) ? 0 : toInt(q.skip), 0);
        page = Math.floor(skip / pageSize) + 1;
    }

    const sortBy = (allowedSort as readonly string[]).includes(q.sortBy ?? '') ? (q.sortBy as S) : defaultSort;
    const sortDir: SortDir = q.sortDir === 'asc' ? 'asc' : q.sortDir === 'desc' ? 'desc' : defaultDir;
    return { page, pageSize, skip, take: pageSize, sortBy, sortDir, search: cleanText(q.search, 100) };
}

/** Paging metadata returned with every list. */
export function pageMeta<S extends string>(lq: ListQuery<S>, total: number) {
    return { total, page: lq.page, pageSize: lq.pageSize, pageCount: Math.max(1, Math.ceil(total / lq.pageSize)), sortBy: lq.sortBy, sortDir: lq.sortDir };
}

/**
 * Sorts rows already worked out on the server (statements, ageing, etc.) and returns one page.
 * `keys` maps each sort field to the value to compare (numbers, strings, or Decimal-like strings).
 */
export function sortAndPage<T, S extends string>(rows: T[], lq: ListQuery<S>, keys: Record<S, (row: T) => string | number | null>) {
    const key = keys[lq.sortBy];
    const factor = lq.sortDir === 'asc' ? 1 : -1;
    const sorted = [...rows].sort((a, b) => {
        const x = key(a);
        const y = key(b);
        if (x === y) return 0;
        if (x === null) return 1;
        if (y === null) return -1;
        if (typeof x === 'number' && typeof y === 'number') return (x - y) * factor;
        return String(x).localeCompare(String(y), 'en-IN', { numeric: true, sensitivity: 'base' }) * factor;
    });
    return { items: sorted.slice(lq.skip, lq.skip + lq.take), ...pageMeta(lq, rows.length) };
}

/** Case-insensitive "contains" across several text values. */
export function matches(search: string | null, ...values: (string | null | undefined)[]) {
    if (!search) return true;
    const s = search.toLowerCase();
    return values.some((v) => v?.toLowerCase().includes(s));
}

/** Picks only the paging / sorting / search values from a request's query string. */
export function listParams(q: Record<string, unknown> | undefined): ListQueryInput {
    const s = (v: unknown) => (typeof v === 'string' ? v : undefined);
    return {
        page: s(q?.page), pageSize: s(q?.pageSize), sortBy: s(q?.sortBy), sortDir: s(q?.sortDir),
        search: s(q?.search), take: s(q?.take), skip: s(q?.skip),
    };
}
