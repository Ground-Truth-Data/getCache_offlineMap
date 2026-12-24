import {
	createPropertyExpression,
	latest,
} from "@maplibre/maplibre-gl-style-spec";
import { DARK, layers } from "@protomaps/basemaps";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
	buildStyle,
	groundFlavor,
	PLANET,
	PLANET_FULL_Z,
	PLANET_GONE_Z,
} from "./style";

const GROUND_LAYER = new Set<string>();

const OPACITY = /-opacity$/;

function at(
	value: unknown,
	layerType: string,
	key: string,
	zoom: number,
): number {
	const spec = (latest as unknown as Record<string, Record<string, unknown>>)[
		`paint_${layerType}`
	][key];
	const r = createPropertyExpression(value, key, spec as never);
	if (r.result !== "success")
		throw new Error(r.value.map((e) => e.message).join());
	return r.value.evaluate({ zoom }, {} as never) as number;
}

describe("planet fade", () => {
	const planet = buildStyle("http://x")
		.layers.filter((l) => "source" in l && l.source === PLANET)
		.map(
			(l) => l as { id: string; type: string; paint?: Record<string, unknown> },
		);

	const own = new Map(
		layers(PLANET, DARK, { lang: "en" }).map((l) => [
			l.id,
			(l as { paint?: Record<string, unknown> }).paint ?? {},
		]),
	);

	it("every planet layer has an opacity that is 0 below PLANET_GONE_Z", () => {
		expect(planet.length).toBeGreaterThan(50);
		for (const l of planet) {
			const keys = Object.keys(l.paint ?? {}).filter((k) => OPACITY.test(k));
			expect(keys.length, `${l.type} layer without opacity`).toBeGreaterThan(0);
			for (const k of keys) {
				expect(at(l.paint?.[k], l.type, k, PLANET_GONE_Z - 1)).toBe(0);
				expect(at(l.paint?.[k], l.type, k, 2)).toBe(0);
			}
		}
	});

	it("is fully there from PLANET_FULL_Z, keeping each layer's own opacity", () => {
		const z = PLANET_FULL_Z + 2;
		for (const l of planet)
			for (const k of Object.keys(l.paint ?? {}).filter((kk) =>
				OPACITY.test(kk),
			)) {
				if (GROUND_LAYER.has(l.id) && k === "fill-opacity") continue;
				expect(at(l.paint?.[k], l.type, k, z), `${l.id} ${k}`).toBeCloseTo(
					at(own.get(l.id)?.[k] ?? 1, l.type, k, z),
					6,
				);
			}
	});

	// A curve that folds down to zero stops throws "Out of bounds" below its own ramp and takes the whole map with it.
	it("every planet layer evaluates across the whole zoom range", () => {
		for (const l of planet)
			for (const k of Object.keys(l.paint ?? {}).filter((kk) =>
				OPACITY.test(kk),
			))
				for (const z of [0, 1, 2.59, 4, 6, 6.5, 7, 9, 11, 14, 18, 22])
					expect(
						() => at(l.paint?.[k], l.type, k, z),
						`${l.id} ${k} at z${z}`,
					).not.toThrow();
	});

	// A translucent fill doubles its paint where polygons meet and draws a grid of seams.
	it("leaves every landuse fill but the wood one opaque", () => {
		const others = planet.filter(
			(l) =>
				l.id.startsWith("landuse_") && l.type === "fill" && !GROUND_LAYER.has(l.id),
		);
		expect(others.length).toBeGreaterThan(5);
		for (const l of others)
			expect(
				at(l.paint?.["fill-opacity"], l.type, "fill-opacity", PLANET_FULL_Z + 5),
				`${l.id} must keep its stock opacity`,
			).toBeCloseTo(
				at(own.get(l.id)?.["fill-opacity"] ?? 1, l.type, "fill-opacity", PLANET_FULL_Z + 5),
				6,
			);
	});

	it("lifts the ground clear of bare earth", () => {
		const lum = (h: string) => {
			const c = [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
			return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
		};
		const flavor = groundFlavor({ ...DARK });
		const earth = lum(DARK.earth as string);
		for (const key of ["wood_a", "wood_b", "park_a", "park_b"] as const)
			expect(
				Math.abs(lum(flavor[key] as string) - earth),
				`${key} must read as different ground`,
			).toBeGreaterThan(10);
	});

	it("keeps each _a/_b pair equal", () => {
		const flavor = groundFlavor({ ...DARK });
		for (const base of ["wood", "park", "scrub"] as const)
			expect(flavor[`${base}_a`], `${base} must not drift`).toBe(
				flavor[`${base}_b`],
			);
	});

	it("returns stock colours when the lift is zero", () => {
		const zero = groundFlavor({ ...DARK }, 0);
		for (const key of ["wood_a", "park_b", "sand", "industrial"] as const)
			expect(zero[key]).toBe(DARK[key]);
	});

	it("is halfway between the two", () => {
		const land = planet.find((l) => l.type === "fill");
		const mid = at(
			land?.paint?.["fill-opacity"],
			"fill",
			"fill-opacity",
			(PLANET_GONE_Z + PLANET_FULL_Z) / 2,
		);
		expect(mid).toBeGreaterThan(0.2);
		expect(mid).toBeLessThan(0.8);
	});
});

// Wilsons Prom's walking tracks come down at z12–13 as roads kind=path; stock DARK drew them in the bush's own grey.
describe("walking tracks", () => {
	const all = buildStyle("http://x").layers as Array<{
		id: string;
		paint?: Record<string, unknown>;
	}>;
	const byId = (id: string) => all.find((l) => l.id === id)!;
	const lum = (c: { r: number; g: number; b: number }) =>
		255 * (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b);
	const hex = (h: string) => {
		const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255);
		return { r, g, b };
	};
	const flavor = groundFlavor({ ...DARK });
	const ink = (id: string, z: number) => {
		const p = byId(id).paint ?? {};
		const dash = p["line-dasharray"] as number[] | undefined;
		const on = dash ? dash[0] / (dash[0] + dash[1]) : 1;
		const contrast = lum(at(p["line-color"], "line", "line-color", z) as never) - lum(hex(DARK.earth as string));
		return at(p["line-width"], "line", "line-width", z) * on * contrast;
	};

	it("draws them dashed, clear of every ground they cross", () => {
		const p = byId("roads_other").paint ?? {};
		expect(p["line-dasharray"]).toBeDefined();
		const track = lum(at(p["line-color"], "line", "line-color", 13) as never);
		for (const g of ["earth", "wood_b", "park_b", "scrub_b"] as const)
			expect(track - lum(hex(flavor[g] as string)), `track on ${g}`).toBeGreaterThan(30);
	});

	it("never louder than a minor road", () => {
		for (const z of [13, 14, 15, 16, 18])
			expect(ink("roads_other", z), `z${z}`).toBeLessThanOrEqual(ink("roads_minor", z));
	});
});

describe("the names zoomed out", () => {
	const names = (tile: string, layer: string) => {
		const file = new URL(`../../../getCache/static/mobileAssets/worldBase/base/names/${tile}.pbf`, import.meta.url);
		const read = new VectorTile(new Pbf(readFileSync(fileURLToPath(file))) as unknown as ConstructorParameters<typeof VectorTile>[0]).layers[layer];
		return read ? Array.from({ length: read.length }, (_, i) => read.feature(i).properties.n) : [];
	};

	it("the whole world holds countries and no town; a province holds its cities", () => {
		expect(names("0/0/0", "countries")).toEqual(expect.arrayContaining(["Canada", "India", "Brazil"]));
		expect(names("0/0/0", "places")).toEqual([]);
		expect(names("3/1/2", "places")).toEqual(expect.arrayContaining(["Vancouver", "Edmonton"]));
	});

	it("no planet name claims a spot while it is still invisible", () => {
		const hidden = buildStyle("").layers.filter((l) => l.type === "symbol" && l.source === PLANET && (l.minzoom ?? 0) < PLANET_GONE_Z);
		expect(hidden.map((l) => l.id)).toEqual([]);
	});
});
