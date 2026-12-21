// One list for every icon in the app: add a row here, never a second file.

import pdfMapsIcon from "../assets/pdf_maps_icon.webp";
import backupIcon from "../assets/backup_icon.webp";
import tracksIcon from "$gc/assets/tracks_goldV3.webp";
import cacheIconUrl from "$gc/assets/cache_icon.webp";
import defaultPinUrl from "$gc/assets/pin-gold.webp";
import cacheGoldUrl from "$gc/assets/cache-gold.webp";
import bagsBlackUrl from "$gc/assets/bags_icon_black.webp";
import bagsGoldUrl from "$gc/assets/bags_icon_gold.webp";
import boxGoldUrl from "$gc/assets/treeBox_gold.webp";

const DIR = "/mobileAssets";

// Imported, never a leading-slash URL, so the bundler emits it under whichever tier serves the page.
const PIN_LIBRARY = "../assets/pin_library_small";
const PIN_URLS = import.meta.glob("../assets/pin_library_small/*.webp", {
    eager: true,
    query: "?url",
    import: "default",
}) as Record<string, string>;

/** Throws at module init on a name not on disk — a typo must not become a 404 in front of a user. */
export function pinLibraryUrl(file: string): string {
    const url = PIN_URLS[`${PIN_LIBRARY}/${file}`];
    if (!url)
        throw new Error(`icons.ts: no ${file} in lib/assets/pin_library_small`);
    return url;
}

/** What a cache pin holds: what that crew carries. Every fill has a pin per colour. */
export type CacheFill = "cache" | "sack" | "basket";
type WorkMode = { cacheFill: () => CacheFill; plots: () => boolean };
let workMode: WorkMode = { cacheFill: () => "cache", plots: () => true };
/** What the host's work mode changes on the map: what a cache holds, and whether Quality plots exist.
 *  Reactive getters keep templates in step. */
export const setWorkMode = (on: WorkMode): void => {
    workMode = on;
};
export const plotsOn = (): boolean => workMode.plots();
const FILLS: CacheFill[] = ["cache", "sack", "basket"];
function cachePin(name: PinKey, colour: string): IconRow {
    const art = Object.fromEntries(FILLS.map((f) => [f, pinLibraryUrl(`pin_${f}_${colour}sm.webp`)])) as Record<CacheFill, string>;
    return { name, pin: "cachePin", art, get path() { return art[workMode.cacheFill()]; } };
}

// Persisted by this string, so the set is a stable contract.
export type PinKey =
    | "pin"
    | "cones"
    | "truck"
    | "reefer"
    | "authority"
    | "nwz"
    | "bear"
    | "heli"
    | "crossing"
    | "noCrossing"
    | "warning"
    | "atv"
    | "muster"
    | "home"
    | "poop"
    | "tree"
    | "cache"
    | "rainbowCache"
    | "zebraCache"
    | "plaidCache"
    | "tigerCache"
    | "beeCache"
    | "watermelonCache"
    | "spiderCache"
    | "redCache"
    | "orangeCache"
    | "yellowCache"
    | "greenCache"
    | "blueCache"
    | "purpleCache"
    | "pinkCache";

export type IconName =
    | PinKey
    | "map"
    | "block"
    | "project"
    | "box"
    | "cacheGroup"
    | "cacheGold"
    | "tally"
    | "poly"
    | "polyRust"
    | "line"
    | "track"
    | "pdf"
    | "tiles"
    | "quality"
    | "qualityWhite"
    | "backup"
    | "cleanCache"
    | "handPointLeft"
    | "handPointRight"
    | "bagsBlack";

export type IconRow = {
    name: IconName;
    path: string;
    /** Present only on a user-droppable map pin: its library section. A cachePin is land, not a glyph pin. */
    pin?: "glyph" | "cachePin";
    /** A cache pin's art for each fill; `path` is the one the work mode picks. */
    art?: Record<CacheFill, string>;
};

export type PinRow = IconRow & { name: PinKey; pin: "glyph" | "cachePin" };

export const ICONS: readonly IconRow[] = [
    // Row order = display order; each section's first row is what a fresh drop wears.
    { name: "pin", pin: "glyph", path: defaultPinUrl },
    { name: "truck", pin: "glyph", path: pinLibraryUrl("pin_truck_sm.webp") },
    { name: "atv", pin: "glyph", path: pinLibraryUrl("pin_atv_sm.webp") },
    { name: "bear", pin: "glyph", path: pinLibraryUrl("pin_bear_sm.webp") },
    {
        name: "heli",
        pin: "glyph",
        path: pinLibraryUrl("pin_helicopter_sm.webp"),
    },
    {
        name: "crossing",
        pin: "glyph",
        path: pinLibraryUrl("pin_crossing_good_sm.webp"),
    },
    {
        name: "noCrossing",
        pin: "glyph",
        path: pinLibraryUrl("pin_crossing_bad_sm.webp"),
    },
    { name: "warning", pin: "glyph", path: pinLibraryUrl("pin_warn_sm.webp") },
    {
        name: "muster",
        pin: "glyph",
        path: pinLibraryUrl("pin_muster_point_sm.webp"),
    },
    { name: "home", pin: "glyph", path: pinLibraryUrl("pin_home_sm.webp") },
    { name: "poop", pin: "glyph", path: pinLibraryUrl("pin_emoji_poop_sm.webp") },
    { name: "tree", pin: "glyph", path: pinLibraryUrl("pin_tree_sm.webp") },
    { name: "cones", pin: "glyph", path: pinLibraryUrl("pin_cone_sm.webp") },
    { name: "reefer", pin: "glyph", path: pinLibraryUrl("pin_reefer_sm.webp") },
    { name: "authority", pin: "glyph", path: pinLibraryUrl("pin_authority_sm.webp") },
    { name: "nwz", pin: "glyph", path: pinLibraryUrl("pin_nwz_sm.webp") },
    cachePin("cache", ""),
    cachePin("redCache", "red_"),
    cachePin("orangeCache", "orange_"),
    cachePin("yellowCache", "yellow_"),
    cachePin("greenCache", "green_"),
    cachePin("blueCache", "blue_"),
    cachePin("purpleCache", "purple_"),
    cachePin("pinkCache", "pink_"),
    cachePin("rainbowCache", "rainbow_"),
    cachePin("zebraCache", "zebra_"),
    cachePin("plaidCache", "plaid_"),
    cachePin("tigerCache", "tiger_"),
    cachePin("beeCache", "bee_"),
    cachePin("watermelonCache", "watermelon_"),
    cachePin("spiderCache", "spider_"),
    { name: "map", path: `${DIR}/map_icon_v2_sm.webp` },
    // Deliberately unlike the map/poly/line outlines: a block is administrative, not drawn.
    { name: "block", path: `${DIR}/block_icon_v8_gold.webp` },
    { name: "project", path: `${DIR}/project_icon_sm.webp` },
    { name: "box", path: boxGoldUrl },
    { name: "cacheGroup", path: cacheIconUrl },
    // The gold Cache icon for filter rows, beside the other gold icons; not a droppable map pin.
    { name: "cacheGold", path: cacheGoldUrl },
    { name: "tally", path: bagsGoldUrl },
    { name: "poly", path: `${DIR}/piece_icon_v8_gold.webp` },
    // The map's own polygon colour, for the inbox pill.
    { name: "polyRust", path: `${DIR}/piece_icon_v8_rust.webp` },
    { name: "line", path: `${DIR}/line_icon.webp` },
    // A track is NOT a line; never give it line_icon.
    { name: "track", path: tracksIcon },
    { name: "pdf", path: pdfMapsIcon },
    { name: "backup", path: backupIcon },
    { name: "tiles", path: pinLibraryUrl("pin_tiles_sm.webp") },
    // Animated webps are built from a sibling frame folder by scripts/rebuild-anime-webp.sh <name> — edit the frames and rerun, never the .webp.
    { name: "quality", path: `${DIR}/animations/quality_icon.webp` },
    { name: "qualityWhite", path: `${DIR}/animations/quality_icon_white.webp` },
    { name: "cleanCache", path: `${DIR}/animations/cleanCache_anime.webp` },
    { name: "handPointLeft", path: `${DIR}/hand_point_left.webp` },
    { name: "handPointRight", path: `${DIR}/hand_point_right.png` },
    { name: "bagsBlack", path: bagsBlackUrl },
];

const BY_NAME = new Map<string, IconRow>(ICONS.map((r) => [r.name, r]));

/** Falls back to the default pin on an unmapped name rather than throwing. */
export function iconPath(name: IconName): string {
    return (BY_NAME.get(name) ?? BY_NAME.get(DEFAULT_PIN_KEY))?.path ?? "";
}

/** `fill` names a cache pin's own art, whatever the work mode. */
export function pinAssetPath(key: PinKey, fill?: CacheFill): string {
    const row = BY_NAME.get(key) ?? BY_NAME.get(DEFAULT_PIN_KEY);
    return (fill && row?.art?.[fill]) ?? row?.path ?? "";
}

const PIN_ROWS: readonly PinRow[] = ICONS.filter(
    (r): r is PinRow => r.pin !== undefined,
);

export const GLYPH_PINS: readonly PinRow[] = PIN_ROWS.filter(
    (r) => r.pin === "glyph",
);

export const CACHE_PINS: readonly PinRow[] = PIN_ROWS.filter(
    (r) => r.pin === "cachePin",
);

export const ALL_PINS: readonly PinRow[] = PIN_ROWS;

/** The pin a feature carries before the user deliberately picks one. */
export const DEFAULT_PIN_KEY: PinKey = "pin";

const PIN_SET: ReadonlySet<string> = new Set(ALL_PINS.map((r) => r.name));
const CACHE_PIN_SET: ReadonlySet<string> = new Set(CACHE_PINS.map((r) => r.name));

/** Parse an untrusted string (KML ExtendedData, envelope field, deep-link param) into a PinKey, or null if it isn't one. */
export function parsePinKey(raw: unknown): PinKey | null {
    return typeof raw === "string" && PIN_SET.has(raw) ? (raw as PinKey) : null;
}

/** A cache pin is land: it takes contacts and a block, a glyph pin takes neither. */
export function isCachePinKey(raw: unknown): boolean {
    return typeof raw === "string" && CACHE_PIN_SET.has(raw);
}

// pinIcon is an open namespace (emoji:<char>, plot:<n>): never string-match one inline — ask this module, or its readers drift apart.

export const EMOJI_PIN_PREFIX = "emoji:";

/** Not in ICONS — never selectable on its own, only as an emoji's backing plate. */
export const EMOJI_PIN_PLATE = pinLibraryUrl("pin_blank_emoji_sm.webp");

// Import-free module so the baking script can read it from bare Node.
export * from "./emojiPinGeometry";

/** The mirror of parsePinKey; together they're exhaustive over user-pickable pins. */
export function parseEmojiPin(raw: unknown): string | null {
    if (typeof raw !== "string" || !raw.startsWith(EMOJI_PIN_PREFIX))
        return null;
    const char = raw.slice(EMOJI_PIN_PREFIX.length);
    // "emoji:" alone falls back to the default pin, not an invisible marker.
    return char.length > 0 ? char : null;
}

/** The art a stored pinIcon draws as — an emoji pin shows its blank plate. */
export function pinArt(raw: unknown): string {
    if (parseEmojiPin(raw)) return EMOJI_PIN_PLATE;
    if (raw === "tiles") return iconPath("tiles");
    return pinAssetPath(parsePinKey(raw) ?? DEFAULT_PIN_KEY);
}

/** The only place this key is assembled; callers never concatenate the prefix. */
export function emojiPinKey(char: string): string {
    return `${EMOJI_PIN_PREFIX}${char}`;
}
