/** Protomaps' stock dark basemap over the blobs, a few plain layers over the
 * bundled Natural Earth pyramid elsewhere, same tones so the handover is
 * invisible. The region is a gold line and nothing else. */

import { DARK, layers } from "@protomaps/basemaps";
import { m } from "$parent/src/lib/paraglide/messages";
import type {
	ExpressionSpecification,
	LayerSpecification,
	StyleSpecification,
} from "maplibre-gl";
import { HIGHWAY_Z } from "../../lib/route/roadGraph";
import { HELD_EDGE } from "../../lib/onPhone/satellite/mountSatellite";
import { HIGHWAY_TILES, PLANET_TILES } from "./protocol";
import { ANCHOR_Z, MAX_Z, MIN_Z } from "./tiles";

export const PLANET = "planet";
export const BASE = "world-base";
const NAMES = "world-names";
// Lowest is placed first: a city's Natural Earth rank or a country's place by land area, then the most people.
const BY_IMPORTANCE: ExpressionSpecification = ["-", ["*", ["get", "s"], 1e10], ["get", "p"]];
const HIGHWAYS = "highways";
export const REGIONS = "v10-regions";
/** A piece's photo sits over every base fill, water included, so held ground shows no blue; streams, roads and labels stay on top. */
export const PHOTO_INSERT_BEFORE = "water_stream";


// Zoomed in, stock slate water sits at the same value as the road greys, so a creek reads as a track; it turns blue over a zoom span.
const WATER_FAR = DARK.water;
const WATER_NEAR = "#2B3855";
const WATER_SHIFT_Z = 4;
const WATER_SHIFT_SPAN = 9;
const waterColor: ExpressionSpecification = [
	"interpolate",
	["linear"],
	["zoom"],
	WATER_SHIFT_Z,
	WATER_FAR,
	WATER_SHIFT_Z + WATER_SHIFT_SPAN,
	WATER_NEAR,
];

export const legend = () =>
	[
		{ label: m.ofmap_v10_legend_roads(), color: DARK.major, swatch: "line" },
		{ label: m.ofmap_v10_legend_water(), color: DARK.water, swatch: "line" },
		{ label: m.ofmap_v10_legend_saved_edge(), color: HELD_EDGE!["line-color"] as string, swatch: "line" },
	] as const;

const BASE_TILES = "/mobileAssets/worldBase/base/tiles";
const NAME_TILES = "/mobileAssets/worldBase/base/names";
const GLYPHS = "/mobileAssets/worldBase/glyphs/{fontstack}/{range}.pbf";
const SPRITE = "/mobileAssets/offlineV10/dark";
/** The one face bundled for airplane mode; bold/italic map onto it. */
const FONT = "Noto Sans Regular";

function oneFont(layer: LayerSpecification): LayerSpecification {
	const layout = (layer as { layout?: Record<string, unknown> }).layout;
	if (layout && "text-font" in layout) layout["text-font"] = [FONT];
	return layer;
}

// The planet's low tiles carry almost nothing, so the world base shows through until the planet fades in.
export const PLANET_GONE_Z = 6;
export const PLANET_FULL_Z = 7;
const OPACITY_KEYS: Partial<Record<LayerSpecification["type"], string[]>> = {
	fill: ["fill-opacity"],
	line: ["line-opacity"],
	symbol: ["text-opacity", "icon-opacity"],
	circle: ["circle-opacity", "circle-stroke-opacity"],
	"fill-extrusion": ["fill-extrusion-opacity"],
};

type Stops = Array<[number, number]>;
const RAMP: Stops = [
	[PLANET_GONE_Z, 0],
	[PLANET_FULL_Z, 1],
];

function stopsOf(v: unknown): Stops | null {
	if (
		!Array.isArray(v) ||
		v[0] !== "interpolate" ||
		JSON.stringify(v[2]) !== '["zoom"]'
	)
		return null;
	const out: Stops = [];
	for (let i = 3; i < v.length; i += 2) {
		if (typeof v[i] !== "number" || typeof v[i + 1] !== "number") return null;
		out.push([v[i], v[i + 1]]);
	}
	return out;
}

function valueAt(stops: Stops, z: number): number {
	if (z <= stops[0][0]) return stops[0][1];
	for (let i = 1; i < stops.length; i++) {
		const [z0, v0] = stops[i - 1];
		const [z1, v1] = stops[i];
		if (z <= z1) return v0 + ((v1 - v0) * (z - z0)) / (z1 - z0);
	}
	return stops[stops.length - 1][1];
}

/** One zoom curve per expression, so a layer's own curve is sampled at every stop of either and multiplied into the ramp. */
function foldRamp(own: unknown): ExpressionSpecification {
	const base = typeof own === "number" ? ([[0, own]] as Stops) : stopsOf(own);
	const stops = base ?? ([[0, 1]] as Stops);
	const zs = [...new Set([...RAMP, ...stops].map(([z]) => z))].sort(
		(a, b) => a - b,
	);
	const expr: unknown[] = ["interpolate", ["linear"], ["zoom"]];
	for (const z of zs) expr.push(z, valueAt(stops, z) * valueAt(RAMP, z));
	return expr as ExpressionSpecification;
}

function fadeIn(layer: LayerSpecification): LayerSpecification {
	const l = layer as { paint?: Record<string, unknown> };
	const paint = l.paint ?? {};
	l.paint = paint;
	for (const key of OPACITY_KEYS[layer.type] ?? [])
		paint[key] = foldRamp(paint[key]);
	// A name at no opacity still claims its spot, and hid the base map's own Vancouver.
	if (layer.type === "symbol") layer.minzoom = Math.max(layer.minzoom ?? 0, PLANET_GONE_Z);
	return layer;
}

const PARK_KINDS = ["park", "forest", "garden"];
const PARK_TEXT_FACTOR = 0.4;

/** Park names are the loudest label on a dark map: dim them at every stop of the (already folded) zoom curve. */
function fadeParkNames(layer: LayerSpecification): LayerSpecification {
	if (layer.id !== "pois") return layer;
	const paint = (layer as { paint?: Record<string, unknown> }).paint;
	const expr = paint?.["text-opacity"];
	if (!Array.isArray(expr)) return layer;
	const isPark = ["in", ["get", "kind"], ["literal", PARK_KINDS]];
	for (let i = 4; i < expr.length; i += 2)
		expr[i] = ["case", isPark, (expr[i] as number) * PARK_TEXT_FACTOR, expr[i]];
	return layer;
}

/** Override flavor colours, never patch layers per kind — stock DARK hides
 * the ground. Keep each `_a`/`_b` pair EQUAL: the stock style cross-fades
 * between them across a zoom. GROUND_LIFT: 0 = stock DARK, 1 = below. */
export const GROUND_LIFT = 1;
const GROUND: Record<string, string> = {
	wood_a: "#26312a",
	wood_b: "#26312a",
	park_a: "#24302b",
	park_b: "#24302b",
	scrub_a: "#2a3029",
	scrub_b: "#2a3029",
	sand: "#2b2924",
	beach: "#2d2b25",
	glacier: "#2a2c2e",
	industrial: "#232323",
	hospital: "#272425",
	school: "#252426",
	zoo: "#253029",
	military: "#282725",
	aerodrome: "#222222",
	pedestrian: "#242424",
};

export function groundFlavor<T extends Record<string, unknown>>(
	flavor: T,
	lift: number = GROUND_LIFT,
): T {
	const t = Math.max(0, Math.min(1, lift));
	const chan = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
	const out: Record<string, unknown> = { ...flavor };
	for (const [key, lifted] of Object.entries(GROUND)) {
		const stock = flavor[key];
		if (typeof stock !== "string" || !/^#[0-9a-f]{6}$/i.test(stock)) continue;
		out[key] =
			"#" +
			[0, 1, 2]
				.map((i) =>
					Math.round(chan(stock, i) + (chan(lifted, i) - chan(stock, i)) * t)
						.toString(16)
						.padStart(2, "0"),
				)
				.join("");
	}
	return out as T;
}

// Stock DARK draws paths and tracks in the bush's own grey; lighter, but dashed and thin so a minor road still outweighs it.
const TRACK_LAYERS = new Set(["roads_other", "roads_bridges_other"]);
const TRACK_PAINT = {
	"line-color": "#615d55",
	"line-dasharray": [3, 3],
	"line-width": ["interpolate", ["linear"], ["zoom"], 12, 0.45, 14, 0.75, 18, 2],
};

function drawTracks(layer: LayerSpecification): LayerSpecification {
	if (!TRACK_LAYERS.has(layer.id)) return layer;
	const l = layer as { paint?: Record<string, unknown> };
	l.paint = { ...l.paint, ...TRACK_PAINT };
	return layer;
}

export function buildStyle(origin: string): StyleSpecification {
	const flavor = groundFlavor({ ...DARK, regular: FONT, bold: FONT, italic: FONT });
	const planet = layers(PLANET, flavor, { lang: "en" })
		.filter((l) => l.type !== "background")
		// Admin borders read as roads on a dark basemap.
		.filter((l) => (l as { "source-layer"?: string })["source-layer"] !== "boundaries")
		.map((l) => {
			if ((l as { "source-layer"?: string })["source-layer"] !== "water") return l;
			if (l.type !== "fill" && l.type !== "line") return l;
			const paint = (l as { paint?: Record<string, unknown> }).paint ?? {};
			paint[l.type === "fill" ? "fill-color" : "line-color"] = waterColor;
			(l as { paint?: Record<string, unknown> }).paint = paint;
			return l;
		})
		.map(oneFont)
		.map(drawTracks)
		.map(fadeIn)
		.map(fadeParkNames);

	const base: LayerSpecification[] = [
		{
			id: "bg",
			type: "background",
			paint: { "background-color": DARK.background },
		},
		{
			id: "base-land",
			type: "fill",
			source: BASE,
			"source-layer": "land",
			paint: { "fill-color": DARK.earth },
		},
		{
			id: "base-lakes",
			type: "fill",
			source: BASE,
			"source-layer": "lakes",
			paint: { "fill-color": DARK.water },
		},
		{
			id: "base-roads",
			type: "line",
			source: HIGHWAYS,
			"source-layer": "highways",
			// "ne" and "join" are routing's stitches, a few hundred metres off the road.
			filter: [
				"all",
				["==", ["get", "k"], "road"],
				[">=", ["zoom"], ["match", ["get", "d"], "motorway", 3, "trunk", 5, 6]],
			],
			paint: {
				"line-color": DARK.major,
				"line-width": [
					"interpolate",
					["linear"],
					["zoom"],
					4,
					["match", ["get", "d"], "primary", 0.8, 1.2],
					9,
					["match", ["get", "d"], "primary", 1.2, 2],
				],
			},
		},
		{
			id: "base-rivers",
			type: "line",
			source: BASE,
			"source-layer": "rivers",
			paint: { "line-color": DARK.water, "line-width": 0.8 },
		},
		{
			id: "base-places",
			type: "symbol",
			source: NAMES,
			"source-layer": "places",
			maxzoom: ANCHOR_Z,
			layout: {
				"text-field": ["get", "n"],
				"text-font": [FONT],
				"text-size": 11,
				"symbol-sort-key": BY_IMPORTANCE,
			},
			paint: {
				"text-color": DARK.city_label,
				"text-halo-color": DARK.city_label_halo,
				"text-halo-width": 1,
			},
		},
		{
			// Above the cities, so a country keeps its name where the two collide.
			id: "base-countries",
			type: "symbol",
			source: NAMES,
			"source-layer": "countries",
			maxzoom: 6,
			layout: {
				"text-field": ["get", "n"],
				"text-font": [FONT],
				"text-size": 12,
				"text-variable-anchor": ["center", "top", "bottom"],
				"symbol-sort-key": BY_IMPORTANCE,
			},
			paint: {
				"text-color": DARK.city_label,
				"text-halo-color": DARK.city_label_halo,
				"text-halo-width": 1,
			},
		},
	];

	// At every zoom: inside a blob the data ends at a cliff, and the line is the only thing that says so. Grey, never the
	// photo edge's gold: a blob is cut on the z10 grid, so in gold it reads as a photo block kilometres wide.
	const regions: LayerSpecification[] = [
		{
			id: "regions-line",
			type: "line",
			source: REGIONS,
			paint: { "line-color": DARK.city_label, "line-opacity": 0.5, "line-width": 0.5 },
		},
	];

	return {
		version: 8,
		glyphs: origin + GLYPHS,
		sprite: origin + SPRITE,
		sources: {
			[BASE]: {
				type: "vector",
				tiles: [`${origin}${BASE_TILES}/{z}/{x}/{y}.pbf`],
				minzoom: 0,
				maxzoom: 6,
			},
			[NAMES]: {
				type: "vector",
				tiles: [`${origin}${NAME_TILES}/{z}/{x}/{y}.pbf`],
				minzoom: 0,
				maxzoom: 6,
			},
			[HIGHWAYS]: {
				type: "vector",
				tiles: [HIGHWAY_TILES],
				minzoom: 3,
				maxzoom: HIGHWAY_Z,
			},
			[PLANET]: {
				type: "vector",
				tiles: [PLANET_TILES],
				minzoom: MIN_Z,
				maxzoom: MAX_Z,
				// ODbL: the credit and its link are owed wherever the data shows.
				// Letter for letter the tail of MapTiler's credit, so MapLibre drops this one while a MapTiler photo is up.
				attribution: '<a href="https://www.openstreetmap.org/copyright" target="_blank">&copy; OpenStreetMap</a>',
			},
			[REGIONS]: {
				type: "geojson",
				data: { type: "FeatureCollection", features: [] },
			},
		},
		layers: [...base, ...planet, ...regions],
	};
}
