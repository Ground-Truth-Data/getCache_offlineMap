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
	regionKnown: async (id: string) => disk.some((r) => r.id === id),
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
const soon = () => new Date(Date.now() + 1000).toISOString();
const ago = () => new Date(Date.now() - 1000).toISOString();

function fakePorts(
	places: () => HostPorts["places"] extends () => infer P ? P : never,
) {
	let cb: (() => void) | null = null;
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
	} as unknown as HostPorts;
	return { ports, changed: () => cb?.(), listening: () => cb !== null };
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

describe("blob service", () => {
	it("every pin earns a blob, however old, and a new one queues behind it", async () => {
		const list = [
			{ kind: "pin", anchors: [PENTICTON], lastTouchedAt: ago() },
		];
		const { ports, changed, listening } = fakePorts(() => list);
		const stop = startBlobService(ports);
		expect(keepAsked).toBe(0);
		await tick();
		expect(downloads).toEqual([PENTICTON]);
		list.push({ kind: "pin", anchors: [SPOKANE], lastTouchedAt: soon() });
		changed();
		release?.();
		await tick();
		await tick();
		expect(downloads).toEqual([PENTICTON, SPOKANE]);
		expect(keepAsked).toBe(1);
		release?.();
		await tick();
		stop();
		expect(listening()).toBe(false);
	});

	it("every pin of an imported map earns its blob, not only the one opened first", async () => {
		const pins: [number, number][] = [[-76.2, 45.05], [-76.17, 45.03], [-76.14, 45.01], [-76.11, 44.99], [-76.08, 44.97]];
		const set = { key: "m1", name: "Five pins" };
		const { ports } = fakePorts(() => pins.map((at) => ({ kind: "pin", anchors: [at], set })));
		const stop = startBlobService(ports);
		for (let i = 0; i < pins.length; i++) {
			await tick();
			await tick();
			release?.();
		}
		await tick();
		expect(downloads).toEqual(pins);
		stop();
	});

	it("a shape bakes every anchor, roads only — no photo", async () => {
		const list = [
			{
				kind: "line",
				anchors: [PENTICTON, SPOKANE],
				lastTouchedAt: soon(),

			},
		];
		const { ports } = fakePorts(() => list);
		const stop = startBlobService(ports);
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

	it("a shape drawn before the page opened still bakes, roads only", async () => {
		const list = [{ kind: "pin", anchors: [PENTICTON], lastTouchedAt: ago() }];
		const { ports, listening } = fakePorts(() => list);
		const stop = startBlobService(ports);
		expect(listening()).toBe(true);
		await tick();
		expect(downloads).toEqual([PENTICTON]);
		release?.();
		await tick();
		await tick();
		expect(disk.map((r) => r.photoKey)).toEqual([undefined]);
		stop();
	});

	it("a piece takes a PHOTO keyed by its ring, where a pin of the same age does not", async () => {
		const list = [{ kind: "pin", anchors: [PENTICTON], rings: [[RING]], lastTouchedAt: ago() }];
		const { ports, listening } = fakePorts(() => list);
		const stop = startBlobService(ports);
		expect(listening()).toBe(true);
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
		const { ports, changed } = fakePorts(() => list);
		const stop = startBlobService(ports);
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
		const list = [{ kind: "pin", anchors: [PENTICTON], lastTouchedAt: soon() }];
		const { ports } = fakePorts(() => list);
		const stop = startBlobService(ports);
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

	it("with no signal, a minute of place changes asks once; signal back or a long wait asks again", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		const step = () => vi.advanceTimersByTimeAsync(0);
		const list = [{ kind: "pin", anchors: [PENTICTON], lastTouchedAt: soon() }];
		const { ports, changed } = fakePorts(() => list);
		failNext = true;
		const stop = startBlobService(ports);
		await step();
		for (let s = 0; s < 60; s++) {
			failNext = true;
			changed();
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
		const list = [{ kind: "pin", anchors: [PENTICTON], lastTouchedAt: soon() }];
		const { ports } = fakePorts(() => list);
		const stop = startBlobService(ports);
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
