/** The fire pass, app-wide: every centre the app hands over gets a fire disc. Runs on a centre landing, coming back online, coming to the front — never a clock. A dead feed pauses the pass, never the map. */

import {
    fireCentresWorthFetching,
    fireDiscCentres,
    needsFireDisc,
} from "../../lib/shared/liveAnchor";
import { passQueue } from "../../lib/shared/passQueue";
import { fetchAreaFires } from "../../lib/worker/fires/fireFetch";
import {
    fireCoverage,
    isCoverageFresh,
    isFresh,
    readFireCache,
    writeFireCache,
} from "./fireCache";

export const FIRE_RETRY_MS = 60_000;

type LngLat = readonly [number, number];

const listeners = new Set<() => void>();

export function onFires(fn: () => void): () => void {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
}

export function fireKey(lng: number, lat: number): string {
    return `${lng.toFixed(4)},${lat.toFixed(4)}`;
}

let pausedUntil = 0;

// Centres ride the queue as their cache keys: primitives, so a re-ask dedupes.
const askQueue = passQueue<string>((keys) =>
    pass(keys.map((k) => k.split(",").map(Number) as unknown as LngLat)),
);

/** Fetch a fire disc for every centre no fresh disc covers; returns how many landed. */
export function refreshFires(centres: readonly LngLat[]): Promise<number> {
    return askQueue(centres.map(([lng, lat]) => fireKey(lng, lat)));
}

async function pass(centres: readonly LngLat[]): Promise<number> {
    if (typeof navigator !== "undefined" && navigator.onLine === false)
        return 0;
    if (Date.now() < pausedUntil) return 0;
    let landed = 0;
    const fetched: FireFetchLog[] = [];
    for (const [lng, lat] of fireDiscCentres(
        fireCentresWorthFetching(centres, here?.() ?? []),
    )) {
        const key = fireKey(lng, lat);
        const prev = await readFireCache(key);
        if (prev && isFresh(prev)) continue;
        const fresh = (await fireCoverage())
            .filter((c) => isCoverageFresh(c));
        if (!needsFireDisc([lng, lat], fresh)) continue;
        try {
            const r = await fetchAreaFires(lng, lat);
            await writeFireCache(key, {
                fetchedAt: r.fetchedAt,
                center: [lng, lat],
                radiusKm: r.radiusKm,
                sourcesOk: r.sourcesOk,
                hotspots: [...r.hotspots],
                outlines: r.outlines,
            });
            landed++;
            fetched.push({
                at: `${lat.toFixed(4)},${lng.toFixed(4)}`,
                fires: r.hotspots.filter((h) => h.n !== undefined).length,
                hotspots: r.hotspots.filter((h) => h.n === undefined).length,
                km: r.radiusKm,
                jsonKB: Number((r.bytes / 1024).toFixed(1)),
                satellites: `${r.sourcesOk}/3`,
            });
            for (const fn of listeners) fn();
        } catch (error) {
            pausedUntil = Date.now() + FIRE_RETRY_MS;
            console.warn(
                `[fires] feed failed at ${lat.toFixed(4)},${lng.toFixed(4)} — pass paused ${FIRE_RETRY_MS / 1000}s, cached hotspots kept`,
                error,
            );
            break;
        }
    }
    reportPass(fetched);
    return landed;
}

interface FireFetchLog {
    at: string;
    fires: number;
    /** the individual ones sent near the centre */
    hotspots: number;
    km: number;
    /** decompressed; the download is ~1/13th of it */
    jsonKB: number;
    satellites: string;
}

/** One line per pass, so a quiet pass and a runaway one look different. */
function reportPass(fetched: readonly FireFetchLog[]): void {
    if (fetched.length === 0) return;
    const fires = fetched.reduce((n, f) => n + f.fires, 0);
    const hotspots = fetched.reduce((n, f) => n + f.hotspots, 0);
    // Streamed gzip carries no Content-Length: uncompressed is all this side can measure.
    const kb = fetched.reduce((n, f) => n + f.jsonKB, 0);
    const degraded = fetched.filter((f) => f.satellites !== "3/3").length;
    console.info(
        `[fires] ${fetched.length} disc${fetched.length === 1 ? "" : "s"}, ${fires} fires + ${hotspots} hotspots near the centre, ${kb.toFixed(1)} KB uncompressed (~${(kb / 13).toFixed(0)} KB downloaded)${degraded > 0 ? ` — ${degraded} on partial satellite coverage` : ""}`,
    );
}

export interface FireServiceOptions {
    centres: () => Promise<readonly LngLat[]> | readonly LngLat[];
    /** Ground far from these earns no disc. Omitted → every centre is fetched. */
    here?: () => readonly LngLat[];
    /** The app's signal a centre landed; call `refresh` with it, return the unsubscribe. */
    onCentresChanged?: (
        refresh: (centres?: readonly LngLat[]) => void,
    ) => () => void;
}

let stop: (() => void) | null = null;
let here: (() => readonly LngLat[]) | null = null;

export function startFireService(opts: FireServiceOptions): () => void {
    if (stop)
        return () => {
            /* the first start's stop owns shutdown */
        };
    here = opts.here ?? null;
    let pending: LngLat[] = [];
    const active = new Set<string>();
    let readingAll = false;
    let readAll = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let refreshing = false;
    let stopped = false;

    async function flush(): Promise<void> {
        refreshing = true;
        try {
            readingAll = readAll;
            readAll = false;
            const current = readingAll ? await opts.centres() : [];
            if (stopped) return;
            const centres = [...current, ...pending];
            pending = [];
            for (const [lng, lat] of centres) active.add(fireKey(lng, lat));
            await refreshFires(centres);
        } catch (error) {
            console.warn("[fires] refresh failed", error);
        } finally {
            active.clear();
            readingAll = false;
            refreshing = false;
            if (!stopped && (readAll || pending.length > 0)) schedule();
        }
    }

    function schedule(): void {
        if (refreshing || timer !== undefined || stopped) return;
        // Startup, a visible page and the first landed regions can all signal the same discs.
        timer = setTimeout(() => {
            timer = undefined;
            void flush();
        }, 150);
    }

    const refresh = (centres?: readonly LngLat[]): void => {
        if (centres === undefined) {
            if (!readingAll) readAll = true;
        } else {
            pending.push(...centres.filter(([lng, lat]) => !active.has(fireKey(lng, lat))));
        }
        schedule();
    };
    const all = (): void => refresh();
    // No timer: a backgrounded app is normal, and an interval downloads all day for nobody.
    const visible = (): void => {
        if (document.visibilityState === "visible") all();
    };
    const offCentres = opts.onCentresChanged?.(refresh) ?? (() => undefined);
    window.addEventListener("online", all);
    document.addEventListener("visibilitychange", visible);
    all();
    stop = () => {
        stopped = true;
        clearTimeout(timer);
        offCentres();
        window.removeEventListener("online", all);
        document.removeEventListener("visibilitychange", visible);
        here = null;
        stop = null;
    };
    return stop;
}
