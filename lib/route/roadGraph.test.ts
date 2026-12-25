import { openSync, readSync } from "node:fs";
import { PMTiles } from "pmtiles";
import { describe, expect, it } from "vitest";
import type { LngLat } from "../shared/kmGeo";
import { decodeRoads, findRoute, gapReader, type RoadLine, ROUTE_Z, type TileId, toLngLat, toWorld } from "./roadGraph";

const ORIGIN: LngLat = [136.8, -13.8];
const [OX, OY] = toWorld(ORIGIN);
// ~1.17 m per world unit at this latitude; offsets below are in metres.
const M = 1 / 1.165;
const pt = (east: number, south: number): [number, number] => [OX + east * M, OY + south * M];
const at = (east: number, south: number): LngLat => toLngLat(...pt(east, south));
const road = (cost: number, ...pts: Array<[number, number]>): RoadLine => ({ pts: pts.map(([e, s]) => pt(e, s)), cost });

/** Each line lives in the tile of its first point; `missing` = every other tile is absent from the pack. */
function reader(lines: RoadLine[], missing = false) {
	const home = (l: RoadLine) => `${Math.floor(l.pts[0][0] / 4096)}/${Math.floor(l.pts[0][1] / 4096)}`;
	return async (t: TileId): Promise<RoadLine[] | null> => {
		const mine = lines.filter((l) => home(l) === `${t.x}/${t.y}`);
		return mine.length || !missing ? mine : null;
	};
}

describe("findRoute", () => {
	const main = road(1, [0, 0], [2000, 0]);

	it("joins a side road whose junction vertex Protomaps dropped", async () => {
		// The side road stops 1 m short of the main road's mid-segment — no shared vertex.
		const side = road(1.3, [1000, 1], [1000, 800]);
		const r = await findRoute([at(1000, 800), at(2000, 0)], reader([main, side]));
		expect(r.ok).toBe(true);
		if (r.ok) expect(r.km).toBeCloseTo(1.8, 1);
	});

	it("answers no road when the two ends are on separate networks", async () => {
		const island = road(1, [0, 5000], [2000, 5000]);
		const r = await findRoute([at(0, 0), at(0, 5000)], reader([main, island]));
		expect(r).toMatchObject({ ok: false, reason: "no-road" });
	});

	it("says which tiles were missing when it cannot route", async () => {
		const r = await findRoute([at(0, 0), at(0, 5000)], reader([main], true));
		expect(r.ok).toBe(false);
		if (!r.ok) expect(r.missing).toBeGreaterThan(0);
	});

	it("answers no road for a stop kilometres from any road", async () => {
		const r = await findRoute([at(0, 0), at(1000, 9000)], reader([main]));
		expect(r).toMatchObject({ ok: false, reason: "no-road" });
	});

	it("takes the track over a footpath of the same length", async () => {
		const track = road(1.6, [0, 0], [1000, 600], [2000, 0]);
		const foot = road(5, [0, 0], [1000, -600], [2000, 0]);
		const r = await findRoute([at(0, 0), at(2000, 0)], reader([track, foot]));
		expect(r.ok && r.line.some(([, lat]) => lat < ORIGIN[1] - 0.004)).toBe(true);
	});

	it("takes the shorter road, not the one drawn with fewer bends", async () => {
		const winding = road(1, ...Array.from({ length: 21 }, (_, i): [number, number] => [i * 100, 0]));
		// Two straight pieces through a corner 500 m north: fewer edges, 560 m longer.
		const dogleg = road(1, [0, 0], [2000, -500], [2000, 0]);
		const r = await findRoute([at(0, 0), at(2000, 0)], reader([winding, dogleg]));
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(r.km).toBeCloseTo(2, 1);
		expect(Math.max(...r.line.map(([, lat]) => lat))).toBeCloseTo(at(0, 0)[1], 5);
	});

	it("routes through a waypoint and ends each leg on its stop", async () => {
		const loop = [main, road(1, [2000, 0], [2000, 1000], [0, 1000], [0, 0])];
		const r = await findRoute([at(0, 0), at(1000, 1000), at(2000, 0)], reader(loop));
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(r.legEnds).toHaveLength(2);
		expect(r.km).toBeCloseTo(4, 1);
	});

	it("widens the search when the only road swings far outside the straight line", async () => {
		// Two spurs joined only 6 km south — past the first box's 3 km pad, inside the widened 7.5 km one.
		const lines = [road(1, [0, 0], [0, 6000]), road(1, [10000, 0], [10000, 6000]), road(1, [500, 6000], [0, 6000], [10000, 6000])];
		const r = await findRoute([at(0, 0), at(10000, 0)], reader(lines));
		expect(r.ok).toBe(true);
		if (r.ok) expect(r.km).toBeCloseTo(22, 0);
	});

	it("draws a dashed walk from a stop that sits off the road", async () => {
		const r = await findRoute([at(500, 200), at(2000, 0)], reader([main]));
		expect(r.ok && r.offRoad.length).toBe(1);
	});

	it("leaves the highway up a block's downloaded road to a stop no highway reaches", async () => {
		const highway = road(1, [0, 0], [60_000, 0]);
		const highways = async (t: TileId) => (t.x === Math.floor(highway.pts[0][0] / 131_072) && t.y === Math.floor(highway.pts[0][1] / 131_072) ? [highway] : []);
		// 3.6 km off the highway, past the 3 km a stop may walk to a road, so the block is routed in a 12 km square.
		const block = at(50_000, 3600);
		// The pack's street copy of the highway stops inside that square: only an entry join at its edge reaches it.
		const pack = [road(1, [38_800, 0], [50_000, 0], [61_200, 0]), road(1.6, [50_000, 0], [50_000, 3600])];
		expect((await findRoute([at(0, 0), block], async () => null, highways)).ok).toBe(false);
		const r = await findRoute([at(0, 0), block], reader(pack), highways);
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(r.line.at(-1)).toEqual(block);
		expect(r.km).toBeCloseTo(53.6, 0);
	});

	it("joins the highway to more downloaded roads than one call can take as arguments", async () => {
		const highway = road(1, [0, 0], [60_000, 0]);
		const highways = async (t: TileId) => (t.x === Math.floor(highway.pts[0][0] / 131_072) && t.y === Math.floor(highway.pts[0][1] / 131_072) ? [highway] : []);
		const pack = [road(1, [38_800, 0], [50_000, 0], [61_200, 0]), road(1.6, [50_000, 0], [50_000, 3600])];
		const crowd = Array.from({ length: 200_000 }, () => road(1, [50_000, 2000], [50_010, 2000]));
		expect((await findRoute([at(0, 0), at(50_000, 3600)], reader([...pack, ...crowd]), highways)).ok).toBe(true);
	}, 30_000);

	it("refuses a request too big to be a drive", async () => {
		const far: LngLat = [ORIGIN[0] + 10, ORIGIN[1]];
		const r = await findRoute([ORIGIN, far], reader([]));
		expect(r).toMatchObject({ ok: false, reason: "too-far" });
		expect(ROUTE_Z).toBe(13);
	});

});

describe("a blob that lands after the route is drawn", () => {
	// The only road to the stop lives in the stop's own tile, which the blob brings.
	const main = road(1, [0, 0], [2000, 0]);
	const side = road(1, [1000, 6000], [1000, 0]);
	const pack = new Map<string, RoadLine[]>();
	const tileOf = (l: RoadLine) => `${ROUTE_Z}/${Math.floor(l.pts[0][0] / 4096)}/${Math.floor(l.pts[0][1] / 4096)}`;
	const gaps = gapReader(async (key: string) => pack.get(key));
	const read = async (t: TileId) => (await gaps.read(`${t.z}/${t.x}/${t.y}`)) ?? [];
	const trip = [at(0, 0), at(1000, 6000)];

	it("re-solves onto the blob's roads, and only when the blob held a tile the route asked for", async () => {
		pack.set(tileOf(main), [main]);
		expect((await findRoute(trip, read)).ok).toBe(false);
		expect(await gaps.gained()).toBe(false);

		pack.set("13/0/0", []);
		expect(await gaps.gained()).toBe(false);

		pack.set(tileOf(side), [side]);
		expect(await gaps.gained()).toBe(true);
		const r = await findRoute(trip, read);
		expect(r.ok && r.km).toBeCloseTo(7, 0);
		expect(await gaps.gained()).toBe(false);
	});
});

describe("findRoute between downloaded areas", () => {
	// Built, not committed: `node scripts/build-world-highways.mjs` in getCache. Missing, this throws — never a silent pass.
	const fd = openSync(new URL("../../../getCache/scripts/.cache/highways.pmtiles", import.meta.url), "r");
	const archive = new PMTiles({
		getKey: () => "highways.pmtiles",
		getBytes: async (offset: number, length: number) => {
			const data = new Uint8Array(length);
			readSync(fd, data, 0, length, offset);
			return { data: data.buffer };
		},
	});
	// Each tile is read and decoded once for the whole file: the trips share most of BC.
	const decoded = new Map<string, Promise<RoadLine[] | null>>();
	const highways = (t: TileId) => {
		const key = `${t.z}/${t.x}/${t.y}`;
		if (!decoded.has(key)) decoded.set(key, archive.getZxy(t.z, t.x, t.y).then((got) => (got ? decodeRoads(t, got.data) : null)));
		return decoded.get(key)!;
	};
	/** Within ~10 km of a town on the way. */
	const via = (line: readonly LngLat[], [lng, lat]: LngLat) => line.some(([x, y]) => Math.abs(x - lng) < 0.14 && Math.abs(y - lat) < 0.09);
	const nothingDownloaded = async (): Promise<RoadLine[] | null> => null;
	const VANCOUVER: LngLat = [-123.1, 49.265];
	const CLEARWATER: LngLat = [-120.04, 51.65];
	const VALEMOUNT: LngLat = [-119.27, 52.83];
	const KAMLOOPS: LngLat = [-120.33, 50.675];

	it("drives Vancouver to Kelowna over the Coquihalla, through Merritt", async () => {
		const r = await findRoute([VANCOUVER, [-119.49, 49.885]], nothingDownloaded, highways);
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(r.km).toBeGreaterThan(370);
		expect(r.km).toBeLessThan(400);
		expect(Math.max(...r.line.map(([, lat]) => lat))).toBeGreaterThan(50);
	});

	it("drives Vancouver to Penticton", async () => {
		expect((await findRoute([VANCOUVER, [-119.59, 49.49]], nothingDownloaded, highways)).ok).toBe(true);
	});

	// The junction and route-choice trips start near them: a whole-province corridor costs 150+ ms of routing per test.
	it("drives through a town Natural Earth draws no road across (Quesnel to Vanderhoof: 97 meets 16 at Prince George)", async () => {
		const r = await findRoute([[-122.49, 52.98], [-124.0, 54.015]], nothingDownloaded, highways);
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(via(r.line, [-122.75, 53.917])).toBe(true);
	});

	it("drives Kamloops to Valemount on Highway 5, up the North Thompson", async () => {
		const r = await findRoute([KAMLOOPS, VALEMOUNT], nothingDownloaded, highways);
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(via(r.line, CLEARWATER)).toBe(true);
		expect(r.km).toBeGreaterThan(310);
		expect(r.km).toBeLessThan(350);
	});

	it("drives Kamloops to Jasper on Highway 5 through Valemount, not round by Banff", async () => {
		const r = await findRoute([KAMLOOPS, [-118.0814, 52.8737]], nothingDownloaded, highways);
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(via(r.line, VALEMOUNT)).toBe(true);
		expect(Math.max(...r.line.map(([lng]) => lng))).toBeLessThan(-117.9);
		expect(r.km).toBeGreaterThan(435);
		expect(r.km).toBeLessThan(485);
	});

	it("drives a trip small enough for street tiles over the highways when none are downloaded (Kamloops to Kelowna)", async () => {
		const r = await findRoute([KAMLOOPS, [-119.49, 49.885]], nothingDownloaded, highways);
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(r.km).toBeGreaterThan(150);
		expect(r.km).toBeLessThan(190);
	});

	it("never drives across water", async () => {
		const r = await findRoute([VANCOUVER, [-123.365, 48.428]], nothingDownloaded, highways);
		expect(r.ok).toBe(false);
	});
});
