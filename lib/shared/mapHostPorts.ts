/** The map UI's door to its host. Structural types only, so the host never imports this file to conform. Optional groups (`q704?`, `scenes?`) exist only in some hosts; a component that needs one renders nothing when it is absent. */
import type { Component } from "svelte";
import type { Feature } from "geojson";
import type { Identity } from "$gc/IdentityPill.svelte";

/** A text label baked onto a PDF ground-overlay. */
export interface MapHostOverlayLabel {
	t: string;
	/** [lng, lat] */
	p: [number, number];
	/** Text height in ground metres. */
	m: number;
	/** Degrees clockwise. */
	r: number;
}

/** One feature row of the active map. */
export interface MapHostFeature {
	mapFeatureKey: string;
	featureName: string;
	featureType: string;
	featureDesc: string | null;
	featureDataJson: string | null;
	geometry: Feature | null;
	importedCount: number | null;
	hectaresCalc: number | null;
	overlayStorageKey: string | null;
	overlayBounds: [number, number, number, number] | null;
	overlayCorners:
		| [[number, number], [number, number], [number, number], [number, number]]
		| null;
	overlayLabels: MapHostOverlayLabel[] | null;
	createdAt: string;
	lastTouchedAt: string;
}

export interface MapHostSession {
	mapKey: string;
	mapName: string;
	blockKey?: string | null;
	createdAt: string;
	lastTouchedAt: string;
	/** Another phone's map, followed by link: nothing on it is added, edited, moved or deleted here. */
	locked?: boolean;
	/** Locked only until this phone picks a username: an edit link's map, whose every edit is signed. */
	needsName?: boolean;
	features: MapHostFeature[];
}

/** The block drawer's answer: a tapped row's key, or typed text. */
export type BlockPick = { blockKey: string } | { blockName: string };

export interface MapHostStore {
	readonly activeMapKey: string | null;
	readonly activeMap: MapHostSession | null;
	readonly allMaps: MapHostSession[];
	readonly features: Feature[];
	readonly ready: boolean;
	onActiveMapChange(fn: () => void): () => void;
	addFeature(geojsonFeature: Feature, featureType?: string): string;
	/** Every key is named, never `[extra: string]`: an unlisted key must be a
	 *  build error, not a silent no-op in a host that drops it. Adding a key
	 *  means routing it in every host. */
	updateFeature(
		mapFeatureKey: string,
		patch: {
			name?: string;
			featureType?: string;
			featureDesc?: string;
			featureDataJson?: string;
			contacts?: string[];
			geometry?: Feature | null;
			/** Typed text names this shape's block, "" releases it; a key picks one. */
			blockName?: string;
			blockKey?: string;
			/** Stored in the geometry's properties; `null`/`false`/`""` REMOVE the prop. */
			fillOpacity?: number | null;
		},
	): void;
	deleteFeature(mapFeatureKey: string): void;
}

export interface IconProps {
	name: string;
	size?: number;
	stroke?: number;
	style?: string;
	class?: string;
}

/** One row of the host's share sheet. */
export interface MapShareRow {
	ext: string;
	label?: string;
	icon?: string;
	run: () => Promise<unknown> | unknown;
	[extra: string]: unknown;
}

/** THE definition; the host's kmzExport re-exports it. */
export type MapShareFormat = "getcache" | "kmz";

export interface MapUiPorts {
	Icon: Component<IconProps>;
	MaskedIcon: Component<Record<string, unknown>>;
	EmojiPin: Component<Record<string, unknown>>;
	/** Mounts the host's cache, pin, or plot artwork into a marker and returns its cleanup. */
	mountMarkerArt?(target: HTMLElement, icon: string): (() => void) | undefined;
	SharePicker: Component<Record<string, unknown>>;
	/** The feature editor body; host-owned because it edits the host's store. */
	FeatureDetail: Component<Record<string, unknown>>;
	CrowSwitch: Component<Record<string, unknown>>;
	InboxTruck: Component<{ featureKey: string; link?: string }>;
	/** Opens an item's inbox drawer over the map, as the truck does. */
	openInbox(link: string): void;
	ConfirmModal: Component<{ open: boolean; title: string; onConfirm: () => void; onCancel: () => void }>;
	copyToClipboard(text: string): Promise<boolean>;
	/** Svelte action that lifts a node into the host's overlay layer. */
	overlayPortal(node: HTMLElement): { destroy(): void } | void;
	createEyeToggle(): {
		srcFor(on: boolean, key?: string): string;
		isSettledOff(on: boolean, key?: string): boolean;
		play(on: boolean, key?: string): void;
		destroy(): void;
	};
	/** Blinks ONCE then acts: a button, not a switch. */
	createEyeBlink(): {
		srcFor(key?: string): string;
		blinkThen(action: () => void, key?: string): Promise<void>;
		destroy(): void;
	};
	/** Predecodes every frame so a blink does not flash on first play; not interchangeable with MaskedIcon. */
	MaskedFrameIcon: Component<Record<string, unknown>>;
	eyeAllFrames: string[];
}

export interface MapGpsPorts {
	isGranted(): Promise<boolean>;
	reportError(scope: string, err: unknown, extra?: Record<string, unknown>): void;
}

export interface MapScenePorts {
	assetFacts(dir: string): { startFrame: number; frameCount: number; fps: number };
	framePath(dir: string, frameNumber: number): string;
}

// Quality-704 mirrors: only the fields PlotMapPopoverV2 reads or writes.

export interface MapQ704Species {
	name: string;
	count: number | null;
}

/** Required fields match the host's PlotRow exactly, so a row built here is a legal host row. */
export interface MapQ704PlotRow {
	id: string;
	plotNo?: number;
	planted: number | null;
	plantableSpotsOverrideQty: number | null;
	plantableSpotsQty?: number | null;
	faults: string[];
	comment: string;
	species?: MapQ704Species[];
	mapFeatureKey?: string;
	openLocode?: string;
	committed: boolean;
}

export interface MapQ704BlockHeader {
	name?: string;
	blockKey: string;
	blockName: string;
	treesPerHa: number | null;
	totalHa: number | null;
	mapKey?: string;
	speciesChoices?: string[];
}

export interface MapQ704PlotPinData {
	plotNo: number;
	displayNo: number;
	planted: number | null;
	spots: number | null;
	excess: number | null;
	faults: string[];
	comment: string;
	/** The qaPlotKey; "" for a drop not yet written. */
	plotKey: string;
	surveyKey: string;
}

/** Who surveyed a counted plot, who planted it (never empty), and when it was measured, epoch ms. */
export interface MapQ704PlotPeople {
	surveyor: Identity;
	planters: Identity[];
	at: number;
	/** Its survey's density and quality percent: one plot has none of its own. null until the survey has them. */
	density: number | null;
	quality: number | null;
}

/** The in-flight, memory-only map drop. */
export interface MapQ704PendingDrop {
	plotNo: number;
	rowKey: string;
	gridCode: string;
	/** What was counted on this plot before it came to the map. */
	counted?: MapQ704PlotRow;
}

export interface MapQ704PlotEdit {
	planted?: number | null;
	plantableSpotsOverrideQty?: number | null;
	plantableSpotsQty?: number | null;
	faults?: string[];
	comment?: string;
	species?: MapQ704Species[] | undefined;
}

/** "missing" is a REFUSED write the caller must surface, never fold into "unchanged". */
export type MapQ704WriteOutcome = "updated" | "unchanged" | "missing";

export interface MapQ704DeckProps {
	block?: MapQ704BlockHeader & { speciesChoices: string[] };
	rows?: MapQ704PlotRow[];
	showHeader?: boolean;
	singlePlot?: boolean;
	onReward?: () => void;
	onFocusingChange?: (focusing: boolean) => void;
	autoRestoreMissed?: boolean;
	mapNumberFor?: (row: MapQ704PlotRow) => number;
}

/** The deck's `bind:this` surface. */
export interface MapQ704DeckExports {
	focusRow(rowId: string): void;
}

export interface MapQ704FaultChipProps {
	code: string;
	count?: number;
}

export interface MapQ704CelebrateHostProps {
	target: HTMLElement | null;
}

/** The host-supplied MapDrawControls' `bind:this` surface. */
export interface MapDrawControlsExports {
	importFile(file: File): void;
	requestMyLocation(): Promise<void>;
	/** False while a tool owns the map, so a hold or double-tap neither counts nor seeds the ruler. */
	canSeed(): boolean;
}

export interface MapQ704Ports {
	Quality704Deck: Component<MapQ704DeckProps, MapQ704DeckExports>;
	FaultChip: Component<MapQ704FaultChipProps>;
	/** A fault code's name ("C3" → "J root"), as the plot drawer shows it. */
	faultTitle(code: string): string;
	CelebrateHost: Component<MapQ704CelebrateHostProps>;
	celebrate: { onInputComplete(): void };
	loadInspection(): Promise<{ block: MapQ704BlockHeader; rows: MapQ704PlotRow[] } | null>;
	/** mapFeatureKey → the per-map plot number the user sees. */
	activeMapNumbering(): ReadonlyMap<string, number>;
	plotByGpsKey(mapFeatureKey: string): MapQ704PlotPinData | null;
	plotFullCodeByGpsKey(mapFeatureKey: string): string;
	/** null until the plot holds a count. */
	plotPeople(qaPlotKey: string): Promise<MapQ704PlotPeople | null>;
	/** `rowId` is `q`-prefixed or the bare store key. */
	updateActivePlot(rowId: string, fields: MapQ704PlotEdit): Promise<MapQ704WriteOutcome>;
	setActiveSpeciesChoices(choices: string[]): Promise<void>;
	getPendingDrop(): MapQ704PendingDrop | null;
	/** What the card holds for the pending drop, so leaving it can file it. */
	noteTyped(rowId: string, fields: MapQ704PlotEdit): void;
	pendingDropPinData(): MapQ704PlotPinData | null;
	trashPlot(qaPlotKey: string): Promise<void>;
}

export interface MapHostPorts {
	store: MapHostStore;
	ui: MapUiPorts;
	gps: MapGpsPorts;
	scenes?: MapScenePorts;
	q704?: MapQ704Ports;
}
