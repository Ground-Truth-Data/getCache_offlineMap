/** The blob engine, app-wide: a pin the planter drops earns its blob while
 * there is signal, or the moment it comes back. One queue, one download at a time. A blob is its
 * pin's spot, not its ground — a pin over an older blob's tiles still earns
 * its own row and photo, fetching nothing. A deleted pin takes its blob, even one deleted while the engine was not watching. */

import type { HostPlace, HostPorts } from "../../lib/shared/hostPorts";
import { getSatImageByKey, isCurrentPhoto, pieceKey } from "../../lib/onPhone/satellite/satelliteImage";
import { BudgetError, isStale } from "./budget";
import { downloadRegion, type Progress, roomFor } from "./download";
import {
	AreaGone,
	checkRegions,
	deleteRegion,
	keepStorage,
	listRegions,
	type Region,
	regionId,
	regionRow,
	touchRegions,
} from "./store";
import { ANCHOR_Z, type Box, boxesIntersect, rangeBox } from "./tiles";

export type BlobEvent =
	| { kind: "start"; at: [number, number]; id: string; photoKey?: string; photoRings?: [number, number][][] }
	| { kind: "progress"; progress: Progress }
	| { kind: "landed"; region: Region }
	| { kind: "failed"; at: [number, number]; error: unknown }
	| { kind: "removed"; id: string }
	| { kind: "pins" };

export interface InFlight {
	at: [number, number];
	progress: Progress | null;
	startedAt: number;
}

interface Ask {
	at: [number, number];
	/** born once in queueBlob; nothing downstream re-derives it from `at` */
	id: string;
	/** the pieces' outer rings this blob photographs; absent for a pin, a line or follow-me */
	rings?: [number, number][][];
	kind?: string;
	/** the row being repaired: its missing tiles are fetched and the row keeps its place */
	keep?: Region;
}

// The only account of what the engine pulled; off unless the debug route turns it on.
let narrate = false;
export function setBlobNarration(on: boolean): void {
	narrate = on;
}
function say(...args: unknown[]): void {
	if (narrate) console.info(...args);
}

const queue: Ask[] = [];
const queued = new Set<string>();
// No signal: one failed GET parks the engine until the browser says it is back or PARK_MS passes, or every pan
// and place change sends each missing blob again.
const PARK_MS = 5 * 60_000;
let parked: ReturnType<typeof setTimeout> | undefined;
let resume: (() => void) | null = null;
const offline = (): boolean => parked !== undefined || (typeof navigator !== "undefined" && navigator.onLine === false);
function unpark(): void {
	clearTimeout(parked);
	parked = undefined;
	resume?.();
}
let draining = false;
let current: InFlight | null = null;
const listeners = new Set<(e: BlobEvent) => void>();

function emit(e: BlobEvent): void {
	for (const fn of listeners) fn(e);
}

export function onBlob(fn: (e: BlobEvent) => void): () => void {
	listeners.add(fn);
	return () => {
		listeners.delete(fn);
	};
}

export function blobBusy(): boolean {
	return draining || queue.length > 0;
}

export function blobInFlight(): InFlight | null {
	return current;
}

// A removed or half-filled row is not on the phone: the planter asking again fetches it.
const whole = async (id: string): Promise<boolean> => {
	const r = await regionRow(id);
	return !!r && !r.removed && !r.filling;
};

/** True when actually queued; false when disk or the queue already has this spot. `rings` for a piece's blob, which bakes its photo; `pin` for one that goes with its place. */
export async function queueBlob(
	lng: number,
	lat: number,
	opts: { rings?: [number, number][][] | null; kind?: string } = {},
): Promise<boolean> {
	const id = regionId(lng, lat);
	if (queued.has(id)) return false;
	if (await whole(id)) return false;
	// A second ask for the same spot can land during the await.
	if (queued.has(id)) return false;
	queued.add(id);
	queue.push({ at: [lng, lat], id, rings: opts.rings ?? undefined, kind: opts.kind });
	void drain();
	return true;
}

/** Fetch what a blob on disk is missing; the row stays where it is. */
export async function repairBlob(r: Region): Promise<boolean> {
	if (queued.has(r.id)) return false;
	queued.add(r.id);
	queue.push({ at: [r.lng, r.lat], id: r.id, kind: r.kind, keep: r });
	void drain();
	return true;
}

/** The id stays queued until the blob is on disk, so a store change mid-download cannot queue it again. */
async function drain(): Promise<void> {
	if (draining) return;
	draining = true;
	try {
		while (queue.length) {
			const ask = queue.shift() as Ask;
			if (!offline() && (ask.keep || !(await whole(ask.id)))) await download(ask);
			queued.delete(ask.id);
		}
	} finally {
		draining = false;
	}
}

async function download({ at, id, rings, kind, keep }: Ask): Promise<void> {
	try {
		// Before "start": a refused area must not get its photo baked either.
		await makeRoom(at, id);
	} catch (error) {
		emit({ kind: "failed", at, error });
		return;
	}
	// A repair keeps the photo its row was born with.
	const photoRings = keep ? keep.photoRings : rings;
	const chosen = photoRings ? { photoKey: keep?.photoKey ?? pieceKey(photoRings), photoRings } : undefined;
	current = { at, progress: null, startedAt: performance.now() };
	emit({ kind: "start", at, id, ...chosen });
	try {
		const region = await downloadRegion(
			at[0],
			at[1],
			(p) => {
				const progress = { ...p };
				if (current) current.progress = progress;
				emit({ kind: "progress", progress });
			},
			{ id, ...chosen, kind, keep },
		);
		say(
			`[offlineV10] blob ${region.id}: ${region.fetched} new of ${region.tiles} tiles, ${((region.newBytes ?? 0) / 1048576).toFixed(1)} MB added (${(region.bytes / 1048576).toFixed(1)} MB on the ground), ${region.ms} ms to disk`,
		);
		// Firefox asks with a popup — so ask once there is a map worth keeping, never on first open.
		await keepStorage();
		emit({ kind: "landed", region });
	} catch (error) {
		current = null;
		// Its row went mid-download: whoever removed it already said so.
		if (error instanceof AreaGone) emit({ kind: "removed", id });
		else {
			// fetch rejects with a TypeError only when no answer came back at all.
			if (error instanceof TypeError) parked ??= setTimeout(unpark, PARK_MS);
			// No signal is a pause, not a fault: "online" resumes it. A full phone is an answer: its red line on the dock says so.
			if (error instanceof TypeError && navigator.onLine === false) console.warn("[offlineV10] download paused: no signal");
			else if (!(error instanceof BudgetError)) console.error("[offlineV10] download failed", error);
			emit({ kind: "failed", at, error });
		}
	} finally {
		current = null;
	}
}

/** The LRU stack: removes the least recently touched areas until this one fits, never one on the
 * visible map; refuses only when nothing else may go. */
async function makeRoom(at: [number, number], id: string): Promise<void> {
	const victims = (await listRegions())
		.filter((r) => r.id !== id && !(shown && boxesIntersect(rangeBox(r.range), shown)))
		.sort((a, b) => lastSeen(a) - lastSeen(b));
	for (;;) {
		try {
			return await roomFor(at[0], at[1]);
		} catch (error) {
			const victim = victims.shift();
			if (!(error instanceof BudgetError) || !victim) throw error;
			await removeArea(victim);
		}
	}
}

// What the map shows; an area under it is never evicted.
let shown: Box | null = null;
// lastOpened is written at most hourly; this keeps the order exact between writes.
const seenAt = new Map<string, number>();
const lastSeen = (r: Region): number => seenAt.get(r.id) ?? r.lastOpened ?? r.at;

/** The map just showed this box. Areas under it go to the top of the stack, and one on the phone that is missing a
 * piece gets it again. Zoomed out past a region's own zoom, nothing is "seen". */
export async function viewing(box: Box, zoom: number): Promise<void> {
	shown = zoom >= ANCHOR_Z - 2 ? box : null;
	if (shown) return look(shown);
}

async function look(box: Box): Promise<void> {
	const rows = await listRegions();
	const onScreen = rows.filter((r) => boxesIntersect(rangeBox(r.range), box)).map((r) => r.id);
	for (const id of onScreen) seenAt.set(id, Date.now());
	const touched = new Set(await touchRegions(onScreen));
	// Checked when its hourly touch is due, so panning does not scan the store.
	if (touched.size) {
		const missing = await checkRegions([...touched]);
		const pieces = photoIds();
		for (const r of rows)
			if (touched.has(r.id) && ((missing[r.id] ?? 0) > 0 || (r.photoKey && pieces?.has(r.id) && !isCurrentPhoto(await getSatImageByKey(r.photoKey))))) void repairBlob(r);
	}
}

// The places the planter made this session: one that missed its signal is asked for again when signal returns.
const pinnedHere: HostPlace[] = [];
function queuePlace(p: HostPlace): void {
	p.anchors.forEach(([lng, lat], i) => void queueBlob(lng, lat, { rings: p.rings?.[i], kind: p.kind }));
}

async function removeBlob(id: string): Promise<void> {
	const tiles = await deleteRegion(id);
	if (tiles === null) return;
	say(
		`[offlineV10] pin gone — blob ${id} removed, ${tiles} tiles freed`,
	);
	emit({ kind: "removed", id });
}

/** Removes an area and its photo, keeping the row so the engine leaves the pin alone. */
export async function removeArea(r: Region): Promise<void> {
	await deleteRegion(r.id, true);
	emit({ kind: "removed", id: r.id });
}

/** Areas the map has not shown for STALE_AREA_MONTHS; no prompt, the tiles can be fetched again. */
export async function removeStaleAreas(now = Date.now()): Promise<Region[]> {
	const stale = (await listRegions()).filter((r) => isStale(r, now));
	for (const r of stale) await removeArea(r);
	if (stale.length) console.info(`[offlineV10] ${stale.length} offline area(s) unopened for a year removed`);
	return stale;
}

let stop: (() => void) | null = null;
let host: HostPorts | null = null;

/** A phone holding no area yet (new device, fresh install) fetches this many blocks, the most recently touched first. */
export const FIRST_LOAD_BLOCKS = 10;

/** Chris, 7 Dec 2026: never every old block; on first load the most recent ones, so the field opens offline. */
export function firstLoadBlocks(places: readonly HostPlace[]): HostPlace[] {
	return places
		.filter((p) => p.kind === "block" && p.touchedAt)
		.sort((a, b) => b.touchedAt!.localeCompare(a.touchedAt!))
		.slice(0, FIRST_LOAD_BLOCKS);
}

/** The blobs a photo may bake for: a piece the host lists now, under the photo cap. Null until the host has read its maps. */
export function photoIds(): Set<string> | null {
	if (!host?.ready()) return null;
	const ids = new Set<string>();
	for (const p of host.places()) p.anchors.forEach(([lng, lat], i) => p.rings?.[i] && ids.add(regionId(lng, lat)));
	return ids;
}

/** A place the planter makes, or a block the planter opens, earns a blob at each anchor; only a piece's also bakes a
 * photo. A sign-in, restore or import that fills the list downloads nothing (Chris, 1 Dec 2026: 5M tile calls a day),
 * except a phone with no area yet, which fetches its FIRST_LOAD_BLOCKS most recent blocks once. */
export function startBlobService(ports: HostPorts): () => void {
	if (stop)
		return () => {
			/* the first start's stop owns shutdown */
		};
	host = ports;
	say("[offlineV10] blob engine on — a place the planter makes earns a blob");
	void removeStaleAreas().catch((e) => console.error("[offlineV10] stale sweep failed", e));
	// A spot that leaves this set was deleted or moved while watched. The first ready read only sets it: a fresh file
	// before its refill reads empty, and judging disk against that deleted every saved area (10 Nov). An area whose pin
	// went while the app was shut is left to the LRU and the stale sweep.
	let seen: Set<string> | null = null;
	let firstLoad = true;
	const ids = (): Set<string> | null =>
		ports.ready() ? new Set(ports.places().flatMap((p) => p.anchors.map(([lng, lat]) => regionId(lng, lat)))) : null;
	const keep = (p: HostPlace): void => {
		pinnedHere.push(p);
		queuePlace(p);
	};
	const offPlaced = ports.placed(keep);
	const offOpened = ports.opened((p) => {
		if (p.kind === "block") keep(p);
	});
	const off = ports.onPlacesChanged(() => {
		const now = ids();
		if (!now) return;
		emit({ kind: "pins" });
		// The map's first look can land before the pins load, and an import lands under a still camera.
		if (shown) void look(shown);
		// Only a place change deletes; a reconnect never does.
		const before = seen;
		seen = now;
		// A fresh file reads empty before its refill, so the first list that holds a block decides, once.
		const recent = firstLoad ? firstLoadBlocks(ports.places()) : [];
		if (recent.length) {
			firstLoad = false;
			void listRegions().then((held) => held.length || recent.forEach(keep));
		}
		for (const id of before ?? []) if (!now.has(id)) void removeBlob(id);
	});
	resume = () => pinnedHere.forEach(queuePlace);
	window.addEventListener("online", unpark);
	stop = () => {
		off();
		offPlaced();
		offOpened();
		pinnedHere.length = 0;
		window.removeEventListener("online", unpark);
		clearTimeout(parked);
		parked = undefined;
		resume = null;
		stop = null;
		host = null;
		shown = null;
		seenAt.clear();
	};
	return stop;
}
