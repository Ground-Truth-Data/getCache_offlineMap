import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HostPlace, HostPorts } from "../../lib/shared/hostPorts";
import type { DownloadOpts } from "./download";
import type { Region } from "./store";
import { regionRange } from "./tiles";

const disk: Region[] = [];
const downloads: Array<[number, number]> = [];
const photosDropped: string[] = [];
let release: (() => void) | null = null;
/** true throws the no-answer TypeError; a function throws what it returns. */
let failNext: boolean | (() => Error) = false;
vi.stubGlobal("window", new EventTarget());

let keepAsked = 0;
vi.mock("./store", () => ({
	AreaGone: class AreaGone extends Error {},
	regionsSnapshot: () => ({ version: 0, regions: Promise.resolve([...disk]) }),
	regionRow: async (id: string) => disk.find((r) => r.id === id),
	listRegions: async () => [...disk],
	keepStorage: async () => {
		keepAsked++;
		return "kept";
	},
	regionId: (lng: number, lat: number) => `${lat.toFixed(5)},${lng.toFixed(5)}`,
	deleteRegion: async (id: string) => {
		const i = disk.findIndex((r) => r.id === id);
		if (i < 0) return null;
		const [r] = disk.splice(i, 1);
		if (r.photoKey) photosDropped.push(r.photoKey);
		return 1;
	},
}));
vi.mock("./download", () => ({
	roomFor: async () => undefined,
	downloadRegion: async (
		lng: number,
		lat: number,
		_p: unknown,
		opts: DownloadOpts,
	) => {
		downloads.push([lng, lat]);
		if (failNext) {
			const fail = failNext;
			failNext = false;
			throw fail === true ? new TypeError("Failed to fetch") : fail();
		}
		await new Promise<void>((r) => {
			release = r;
		});
		const region: Region = {
			id: opts.id,
			lng,
			lat,
			range: regionRange(lng, lat),
			at: Date.now(),
			tiles: 1,
			fetched: 1,
			bytes: 1,
			ms: 1,
		};
		if (opts.photoKey) {
			region.photoKey = opts.photoKey;
			region.photoRings = opts.photoRings;
		}
		if (opts.kind) region.kind = opts.kind;
		disk.push(region);
		return region;
	},
}));

const { blobBusy, onBlob, queueBlob, startBlobService } = await import(
	"./blobService"
);
const { pieceKey } = await import("../../lib/onPhone/satellite/satelliteImage");

const PENTICTON: [number, number] = [-119.5937, 49.4991];
const SPOKANE: [number, number] = [-117.426, 47.6588];
const RING: [number, number][] = [[-119.6, 49.49], [-119.59, 49.49], [-119.59, 49.5], [-119.6, 49.49]];
const tick = () => new Promise((r) => setTimeout(r, 0));

function fakePorts(
	places: () => HostPorts["places"] extends () => infer P ? P : never,
) {
	let cb: (() => void) | null = null;
	let made: ((p: HostPlace) => void) | null = null;
	let open: ((p: HostPlace) => void) | null = null;
	const ports = {
		places,
		ready: () => true,
		onPlacesChanged: (fn: () => void) => {
			cb = fn;
			fn();
			return () => {
				cb = null;
			};
		},
		placed: (fn: (p: HostPlace) => void) => {
			made = fn;
			return () => {
				made = null;
			};
		},
		opened: (fn: (p: HostPlace) => void) => {
			open = fn;
			return () => {
				open = null;
			};
		},
	} as unknown as HostPorts;
	return { ports, changed: () => cb?.(), listening: () => cb !== null, pin: (p: HostPlace) => made?.(p), open: (p: HostPlace) => open?.(p) };
}

beforeEach(async () => {
	// The queue is module state; a test that ends mid-download leaves a spot queued for the next.
	for (let i = 0; i < 20 && blobBusy(); i++) {
		release?.();
		await new Promise((r) => setTimeout(r, 0));
	}
	disk.length = 0;
	downloads.length = 0;
	photosDropped.length = 0;
	release = null;
});

/** Lets every queued download land, one at a time. */
async function drainAll(): Promise<void> {
	for (let i = 0; i < 40 && blobBusy(); i++) {
		release?.();
		await tick();
	}
}

describe("a new device's offline tiles", () => {
	// Twelve blocks touched a day apart, block 0 the oldest, plus a pin that never counts.
	const at = (i: number): [number, number] => [-120 + i * 0.5, 50];
	const blocks: HostPlace[] = Array.from({ length: 12 }, (_, i) => ({
		kind: "block",
		anchors: [at(i)],
		touchedAt: new Date(Date.UTC(2026, 10, 1 + i)).toISOString(),
	}));
	const pin: HostPlace = { kind: "pin", anchors: [[-100, 40]], touchedAt: "2026-12-31T00:00:00.000Z" };

	it("first load fetches the 10 most recently touched blocks, newest first, and never every old block", async () => {
		const { ports, changed } = fakePorts(() => [pin, ...blocks]);
		const stop = startBlobService(ports);
		await tick();
		await drainAll();
		expect(downloads).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2].map(at));
		changed();
		await drainAll();
		expect(downloads, "a later list change fetches nothing more").toHaveLength(10);
		stop();
	});

	it("a phone that already holds an area fetches nothing on load", async () => {
		disk.push({ id: "held", lng: 0, lat: 0, range: regionRange(0, 0), at: 1, tiles: 1, fetched: 1, bytes: 1, ms: 1 });
		const { ports } = fakePorts(() => blocks);
		const stop = startBlobService(ports);
		await tick();
		await drainAll();
		expect(downloads).toEqual([]);
		stop();
	});

	it("opening a block downloads and keeps its area; opening a pin downloads nothing", async () => {
		disk.push({ id: "held", lng: 0, lat: 0, range: regionRange(0, 0), at: 1, tiles: 1, fetched: 1, bytes: 1, ms: 1 });
		const { ports, open } = fakePorts(() => blocks);
		const stop = startBlobService(ports);
		await tick();
		open(pin);
		open(blocks[0]!);
		await tick();
		await drainAll();
		expect(downloads).toEqual([at(0)]);
		expect(disk.some((r) => r.lng === at(0)[0]), "kept on the phone").toBe(true);
		stop();
	});
});

describe("blob service", () => {
	// Tiles come down when the planter pins an area, never because a sign-in, restore or import filled the list.
	it("a sign-in or restore that fills the list downloads nothing; a place the planter makes downloads its area", async () => {
		const list: HostPlace[] = [];
		const { ports, changed, pin } = fakePorts(() => list);
		const stop = startBlobService(ports);
		list.push({ kind: "pin", anchors: [PENTICTON] }, { kind: "block", anchors: [SPOKANE], rings: [[RING]] });
		changed();
		await tick();
		await tick();
		expect(downloads).toEqual([]);
		pin({ kind: "pin", anchors: [SPOKANE] });
		await tick();
		expect(downloads).toEqual([SPOKANE]);
		release?.();
		await tick();
		stop();
	});

	it("each place the planter makes earns a blob, queued behind the one before", async () => {
		const { ports, pin, listening } = fakePorts(() => []);
		const stop = startBlobService(ports);
		const kept = keepAsked;
		pin({ kind: "pin", anchors: [PENTICTON] });
		await tick();
		expect(downloads).toEqual([PENTICTON]);
		pin({ kind: "pin", anchors: [SPOKANE] });
		release?.();
		await tick();
		await tick();
		expect(downloads).toEqual([PENTICTON, SPOKANE]);
		expect(keepAsked).toBe(kept + 1);
		release?.();
		await tick();
		stop();
		expect(listening()).toBe(false);
	});

	it("a shape bakes every anchor, roads only — no photo", async () => {
		const { ports, pin } = fakePorts(() => []);
		const stop = startBlobService(ports);
		pin({ kind: "line", anchors: [PENTICTON, SPOKANE] });
		await tick();
		expect(downloads).toEqual([PENTICTON]);
		release?.();
		await tick();
		await tick();
		expect(downloads).toEqual([PENTICTON, SPOKANE]);
		release?.();
		await tick();
		await tick();
		expect(disk.map((r) => r.photoKey)).toEqual([undefined, undefined]);
		stop();
	});

	it("a piece takes a PHOTO keyed by its ring, where a pin does not", async () => {
		const { ports, pin } = fakePorts(() => []);
		const stop = startBlobService(ports);
		pin({ kind: "block", anchors: [PENTICTON], rings: [[RING]] });
		await tick();
		expect(downloads).toEqual([PENTICTON]);
		release?.();
		await tick();
		await tick();
		expect(disk.map((r) => [r.photoKey, r.photoRings])).toEqual([[pieceKey([RING]), [RING]]]);
		stop();
	});

	it("one download at a time, in order; the same spot is never queued twice; disk wins", async () => {
		const events: string[] = [];
		const off = onBlob((e) => events.push(e.kind));
		expect(await queueBlob(...PENTICTON)).toBe(true);
		expect(await queueBlob(...PENTICTON)).toBe(false);
		expect(await queueBlob(...SPOKANE)).toBe(true);
		expect(blobBusy()).toBe(true);
		await tick();
		expect(downloads).toEqual([PENTICTON]);
		release?.();
		await tick();
		await tick();
		expect(downloads).toEqual([PENTICTON, SPOKANE]);
		release?.();
		await tick();
		await tick();
		expect(blobBusy()).toBe(false);
		expect(events).toEqual(["start", "landed", "start", "landed"]);
		expect(await queueBlob(...PENTICTON)).toBe(false);
		off();
	});

	it("a deleted piece takes its blob and its photo; a place with no blob takes nothing", async () => {
		const events: string[] = [];
		const off = onBlob((e) => events.push(e.kind));
		const list: HostPlace[] = [
			{ kind: "pin", anchors: [PENTICTON], rings: [[RING]] },
			{ kind: "pin", anchors: [SPOKANE] },
		];
		const { ports, changed, pin } = fakePorts(() => list);
		const stop = startBlobService(ports);
		pin(list[0]!);
		await tick();
		release?.();
		await tick();
		await tick();
		expect(disk.map((r) => r.id)).toEqual([
			`${PENTICTON[1].toFixed(5)},${PENTICTON[0].toFixed(5)}`,
		]);
		list.splice(1, 1);
		changed();
		await tick();
		expect(disk.length).toBe(1);
		expect(photosDropped).toEqual([]);
		list.splice(0, 1);
		changed();
		await tick();
		await tick();
		expect(disk).toEqual([]);
		expect(photosDropped).toEqual([pieceKey([RING])]);
		expect(events.at(-1)).toBe("removed");
		stop();
		off();
	});

	it("a blob with no ring lands with no photo; a piece's blob carries its ring", async () => {
		expect(await queueBlob(...PENTICTON)).toBe(true);
		await tick();
		release?.();
		await tick();
		await tick();
		expect(await queueBlob(...SPOKANE, { rings: [RING] })).toBe(true);
		await tick();
		release?.();
		await tick();
		await tick();
		expect(disk.map((r) => r.photoKey)).toEqual([undefined, pieceKey([RING])]);
	});

	it("a pin dropped with no signal earns its blob when signal returns; a reconnect deletes nothing", async () => {
		failNext = true;
		const events: string[] = [];
		const off = onBlob((e) => events.push(e.kind));
		const { ports, pin } = fakePorts(() => []);
		const stop = startBlobService(ports);
		pin({ kind: "pin", anchors: [PENTICTON] });
		await tick();
		await tick();
		expect(events).toEqual(["pins", "start", "failed"]);
		expect(blobBusy()).toBe(false);
		window.dispatchEvent(new Event("online"));
		await tick();
		expect(downloads).toEqual([PENTICTON, PENTICTON]);
		release?.();
		await tick();
		await tick();
		expect(disk.length).toBe(1);
		window.dispatchEvent(new Event("online"));
		await tick();
		await tick();
		expect(downloads.length).toBe(2);
		expect(disk.length).toBe(1);
		expect(events).toEqual(["pins", "start", "failed", "start", "landed"]);
		stop();
		window.dispatchEvent(new Event("online"));
		await tick();
		expect(downloads.length).toBe(2);
		off();
	});

	it("with no signal, a minute of pins at one spot asks once; signal back or a long wait asks again", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		const step = () => vi.advanceTimersByTimeAsync(0);
		const { ports, pin } = fakePorts(() => []);
		failNext = true;
		const stop = startBlobService(ports);
		pin({ kind: "pin", anchors: [PENTICTON] });
		await step();
		for (let s = 0; s < 60; s++) {
			failNext = true;
			pin({ kind: "pin", anchors: [PENTICTON] });
			await vi.advanceTimersByTimeAsync(1000);
		}
		expect(downloads).toEqual([PENTICTON]);
		window.dispatchEvent(new Event("online"));
		await step();
		expect(downloads).toEqual([PENTICTON, PENTICTON]);
		await vi.advanceTimersByTimeAsync(10 * 60_000);
		expect(downloads.length).toBe(3);
		failNext = false;
		stop();
		vi.useRealTimers();
	});

	it("losing signal mid-download pauses quietly and resumes online; a failure with signal still errors", async () => {
		const net = { onLine: true };
		vi.stubGlobal("navigator", net);
		const errors = vi.spyOn(console, "error").mockImplementation(() => {});
		const warns = vi.spyOn(console, "warn").mockImplementation(() => {});
		failNext = () => {
			net.onLine = false;
			return new TypeError("Failed to fetch");
		};
		const { ports, pin } = fakePorts(() => []);
		const stop = startBlobService(ports);
		pin({ kind: "pin", anchors: [PENTICTON] });
		try {
			await tick();
			await tick();
			expect(errors).not.toHaveBeenCalled();
			expect(warns).toHaveBeenCalledTimes(1);
			net.onLine = true;
			window.dispatchEvent(new Event("online"));
			await tick();
			expect(downloads).toEqual([PENTICTON, PENTICTON]);
			release?.();
			await tick();
			expect(disk.length).toBe(1);
			failNext = () => new Error("tile https://tiles/13/1/1.pbf: HTTP 500");
			expect(await queueBlob(...SPOKANE)).toBe(true);
			await tick();
			await tick();
			expect(errors).toHaveBeenCalledTimes(1);
		} finally {
			net.onLine = true;
			window.dispatchEvent(new Event("online"));
			stop();
			errors.mockRestore();
			warns.mockRestore();
		}
	});

	it("a pin inside an older blob's ground still earns its own blob", async () => {
		expect(await queueBlob(...PENTICTON)).toBe(true);
		await tick();
		release?.();
		await tick();
		await tick();
		const nextDoor: [number, number] = [PENTICTON[0] + 0.001, PENTICTON[1]];
		expect(await queueBlob(...nextDoor)).toBe(true);
		await tick();
		release?.();
		await tick();
		await tick();
		expect(downloads).toEqual([PENTICTON, nextDoor]);
		expect(await queueBlob(...nextDoor)).toBe(false);
	});
});
