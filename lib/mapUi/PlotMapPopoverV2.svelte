<!-- Body gated on counted (editable deck vs read-only); header Edit/Share gated on the plot EXISTING, never its count. -->
<script lang="ts">
import { iconPath } from "../shared/icons";
import { m } from "$parent/src/lib/paraglide/messages";
import { getLocale } from "$parent/src/lib/paraglide/runtime";
import type { Feature } from "geojson";
import { onDestroy, onMount } from "svelte";
import { fade } from "svelte/transition";
import MapPopoverShell from "$gc/MapPopoverShell.svelte";
import { ago } from "$gc/ago";
import planterGold from "$gc/assets/contact_gold.webp";
import hardHatGold from "$gc/assets/hard_hat_gold.webp";
import { iconSvg } from "$gc/iconPaths";
import IdentityPill from "$gc/IdentityPill.svelte";
import NestGroup from "$gc/NestGroup.svelte";
import CountBadge from "$gc/CountBadge.svelte";
import HollowPill from "$gc/Pill.svelte";
import { counts, delta, pct } from "$gc/PlotMarks.svelte";
import type {
	MapHostPorts,
	MapQ704DeckExports,
	MapQ704PlotEdit,
	MapQ704PlotPeople,
	MapQ704PlotPinData,
	MapQ704PlotRow,
	MapShareFormat,
} from "../shared/mapHostPorts";

let {
	ports,
	feature = null,
	pendingPlotNo = null,
	bbox,
	containerWidth,
	containerHeight,
	onShare,
	onClose,
	onOpenInForm,
}: {
	/** A host with no inspections leaves q704 out and this popover renders nothing. */
	ports: MapHostPorts;
	feature?: Feature | null;
	pendingPlotNo?: number | null;
	bbox: { minX: number; minY: number; maxX: number; maxY: number };
	containerWidth: number;
	containerHeight: number;
	onShare: (format: MapShareFormat) => void;
	onClose: () => void;
	onOpenInForm: (plotNo: number) => void;
} = $props();

// const so {#if q704} narrows in nested blocks.
const q704 = $derived(ports.q704);

const mapFeatureKey = $derived((feature?.properties?.mapFeatureKey as string) ?? "");
const isCreate = $derived(pendingPlotNo != null);
const plot = $derived.by<MapQ704PlotPinData | null>(() => {
	if (!q704) return null;
	if (isCreate) return q704.pendingDropPinData();
	return mapFeatureKey ? q704.plotByGpsKey(mapFeatureKey) : null;
});

// Fallback when the row lookup misses: the pin's own type key (`plot:N`).
const pinPlotNo = $derived.by(() => {
	if (isCreate) return pendingPlotNo ?? 0;
	const k = (feature?.properties?.pinIcon as string) ?? "";
	const m = k.match(/^plot:(\d+)$/);
	return m ? Number(m[1]) : 0;
});
// Stored survey-local number: the stable key, NOT shown to the user.
const plotNo = $derived(plot?.plotNo || pinPlotNo);
// Needs a plot that EXISTS and a number, never a count. There is no plot zero.
const canOpenInForm = $derived(
	!isCreate && Number.isInteger(plotNo) && plotNo > 0,
);
const plotKey = $derived(isCreate ? "" : (plot?.plotKey ?? ""));

const plotFullCode = $derived(q704 ? q704.plotFullCodeByGpsKey(mapFeatureKey) : "");
// A copy row: the menu writes it to the clipboard and says so, or says it was refused, in the row that was tapped.
const shareFormats = $derived([
	{ ext: "getcache", run: () => onShare("getcache") },
	...(plotFullCode
		? [{ ext: "locode", label: m.ofmap_ui_location_code(), icon: "copy", run: () => {}, copy: async () => ({ url: plotFullCode }) }]
		: []),
]);

const counted = $derived(plot != null && plot.planted != null);

const planted = $derived(plot?.planted ?? 0);
const spots = $derived(plot?.spots ?? 0);
const excess = $derived(plot?.excess ?? 0);
const short = $derived(Math.max(0, spots - planted));
const percent = (n: number) => `${n.toLocaleString(getLocale(), { maximumFractionDigits: 0 })}%`;
const words = $derived({ planted: m.ofmap_ui_planted(), spots: m.ofmap_ui_spots(), missed: m.ofmap_ui_missed(), excess: m.ofmap_ui_excess() });

let people = $state<MapQ704PlotPeople | null>(null);
$effect(() => {
	const k = counted ? plotKey : "";
	if (!k || !q704) return void (people = null);
	void q704.plotPeople(k).then((p) => k === plotKey && (people = p));
});

const faultGroups = $derived.by<[string, number][]>(() => {
	const m = new Map<string, number>();
	for (const code of plot?.faults ?? []) m.set(code, (m.get(code) ?? 0) + 1);
	return [...m.entries()];
});

// Loaded VERBATIM, no repair: an illegal buried null makes the deck's assertThread THROW on purpose.
let block = $state({
	blockKey: "",
	blockName: "",
	treesPerHa: null as number | null,
	totalHa: null as number | null,
	speciesChoices: [] as string[],
});
let rows = $state<MapQ704PlotRow[]>([]);
let hydrated = $state(false);
let deck = $state<MapQ704DeckExports | null>(null);
let rewardTargetEl = $state<HTMLElement | null>(null);

let focusing = $state(false);
// Keeps the just-filed GOLD pill visible for a beat before swapping to read-only.
let justFiledHold = $state(false);
const deckUp = $derived(!counted || focusing || justFiledHold);
let justFiledTimer: ReturnType<typeof setTimeout> | null = null;
function onDeckFocusingChange(f: boolean) {
	const wasFocusing = focusing;
	focusing = f;
	// LIVE rows, not `counted`: the persist $effect may not have flushed yet.
	const nowCounted = rows.some((r) => r.committed && r.planted != null);
	if (wasFocusing && !f && nowCounted) {
		justFiledHold = true;
		if (justFiledTimer) clearTimeout(justFiledTimer);
		justFiledTimer = setTimeout(() => {
			justFiledHold = false;
			justFiledTimer = null;
		}, 650);
	}
}

onDestroy(() => {
	if (justFiledTimer) clearTimeout(justFiledTimer);
});

onMount(async () => {
	if (!q704) return;
	const saved = await q704.loadInspection();
	const want = plot?.plotNo || pinPlotNo;
	if (saved) {
		block = { ...saved.block, speciesChoices: saved.block.speciesChoices ?? [] };
		// Only the tapped row, never the whole survey + trailing blank, or "add another" creates a phantom plot with no GPS.
		rows = saved.rows
			.filter((r) => r.plotNo === want)
			.map((r) => ({ ...r, committed: r.planted != null }));
	}
	// A fresh drop isn't in the store yet; the swipe is the FIRST write.
	if (rows.length === 0) {
		const pend = q704.getPendingDrop();
		if (pend && pend.plotNo === want) {
			rows = [
				{
					planted: null,
					plantableSpotsOverrideQty: null,
					faults: [],
					comment: "",
					...pend.counted,
					id: pend.rowKey,
					plotNo: pend.plotNo,
					openLocode: pend.gridCode || undefined,
					committed: false,
				},
			];
		}
	}
	hydrated = true;
	if (want) {
		const hit = rows.find((r) => r.plotNo === want);
		if (hit) deck?.focusRow(hit.id);
	}
});

// Writes on commit (swipe-right) via targeted updateActivePlot, never the page's destructive persistInspection. A thrown
// plot not swiped yet is only noted: the host files it when it is left.
const missingReported = new Set<string>();

$effect(() => {
	if (!hydrated || !q704) return;
	// 0 is the not-yet-numbered value; writing it earns a "missing" that rolls the swipe back every pass.
	const edits = rows
		.filter((r) => r.plotNo != null && r.plotNo > 0 && (r.committed || isCreate))
		.map((r) => ({
			r,
			fields: {
				planted: r.planted,
				plantableSpotsOverrideQty: r.plantableSpotsOverrideQty,
				plantableSpotsQty: r.plantableSpotsQty,
				faults: [...r.faults],
				comment: r.comment,
				species: r.species?.map((s) => ({ ...s })),
			},
		}));
	if (isCreate) for (const { r, fields } of edits) q704.noteTyped(r.id, fields);
	void commitEdits(q704, edits.filter(({ r }) => r.committed));
});

async function commitEdits(
	q: NonNullable<typeof q704>,
	edits: { r: MapQ704PlotRow; fields: MapQ704PlotEdit }[],
): Promise<void> {
	for (const { r, fields } of edits) {
		const outcome = await q.updateActivePlot(r.id, fields).catch((e) => {
			console.warn("[PlotMapPopoverV2:commit]", e, { plotNo: r.plotNo ?? 0, mapFeatureKey });
			return "missing" as const;
		});
		if (outcome === "missing") {
			// A refused write persisted nothing: roll the swipe back so the row never looks filed while it lives only in memory.
			r.committed = false;
			if (!missingReported.has(r.id)) {
				missingReported.add(r.id);
				console.warn(
					"[PlotMapPopoverV2:commit]",
					new Error(
						`updateActivePlot: no ACTIVE row ${r.id} (plot #${r.plotNo}) — the committed count was NOT persisted`,
					),
					{ plotNo: r.plotNo, mapFeatureKey },
				);
			}
		}
	}
}

// Species must persist BEFORE the plot is filed, so this does not wait on r.committed.
$effect(() => {
	if (!hydrated || !q704) return;
	void q704
		.setActiveSpeciesChoices([...block.speciesChoices])
		.catch((e) => console.warn("[PlotMapPopoverV2:species]", e));
});

let unfolded = $state(false);
// Planters named before "+N"; the fold shows the rest.
const SHOWN = 2;
let plantersOpen = $state(false);
// The pin's signs (pinMarkers.ts, StatusDots.svelte): keep size and stroke in step.
const SIGN = { under: iconSvg("minus", 9, 4), over: iconSvg("plus", 9, 4) };
const mapNo = $derived(q704?.activeMapNumbering().get(mapFeatureKey));
let confirmingDelete = $state(false);
async function deleteHere() {
	confirmingDelete = false;
	await q704?.trashPlot(plotKey);
	onClose();
}

</script>

{#if q704}
<MapPopoverShell {bbox} {containerWidth} {containerHeight} isPoint={true} cardWidth={366} fitContent={!deckUp} padding={16} scrollLocked={focusing}>
	<div class="plot-pop">
		<div class="rt-pop-hdr">
			{#if mapNo}
				<!-- The pin's own plate and status dots, so the card names the pin it hangs from. -->
				<span class="map-pin-plot map-pin-plot--drawn pp-plate" class:map-pin-plot--under={counted && short > 0} class:map-pin-plot--over={counted && excess > 0} class:map-pin-plot--fault={faultGroups.length > 0} data-plot-no>
					<span class="map-pin-plot__num">{mapNo}</span>
					<span class="q704-dots"><span class="q704-dot q704-dot--under">{@html SIGN.under}</span><span class="q704-dot q704-dot--over">{@html SIGN.over}</span><span class="q704-dot q704-dot--fault"></span></span>
				</span>
			{:else}
				<img class="pp-glyph" src={iconPath("quality")} alt="" />
			{/if}
			<h2 class="pp-title">{m.ofmap_ui_quality_plot()}</h2>
			<!-- Any EXISTING plot, not only a counted one: the plot whose count did not land is the one you most need to open. No close: a tap off the card closes it. -->
			{#if canOpenInForm}
				<ports.ui.SharePicker formats={shareFormats} side="below">
					{#snippet trigger({ open, toggle }: { open: boolean; toggle: () => void })}
						<button class="rt-icon-btn rt-icon-btn--share" aria-label={m.ofmap_ui_plot_share_aria()} aria-expanded={open} title={m.ofmap_ui_share()} onclick={toggle}>
							<ports.ui.Icon name="share" size={16} />
						</button>
					{/snippet}
				</ports.ui.SharePicker>
				<button class="rt-icon-btn rt-icon-btn--share" aria-label={m.ofmap_ui_plot_edit_aria()} title={m.ofmap_ui_plot_edit_aria()} onclick={() => onOpenInForm(plotNo)}>
					<img class="pp-btn-art" src={iconPath("quality")} alt="" />
				</button>
				{#if plotKey}
					<button class="rt-icon-btn rt-icon-btn--delete" aria-label={m.ofmap_ui_delete()} title={m.ofmap_ui_delete()} onclick={() => (confirmingDelete = true)}>
						<ports.ui.Icon name="trash" size={16} />
					</button>
				{/if}
			{/if}
		</div>

		{#snippet faults()}
			<div class="pp-faults">
				{#each faultGroups as [code, count], i (code)}
					<HollowPill small>
						{m.ofmap_ui_fault_no({ no: i + 1 })}
						{#snippet values()}<span class="pp-fault" data-fault={code}><q704.FaultChip {code} {count} ariaLabel="{code} ×{count}" /><span class="nest-meta pp-fault-name">{q704.faultTitle(code)}</span></span>{/snippet}
					</HollowPill>
				{/each}
			</div>
		{/snippet}
		{#snippet plot704(depth: number)}
			{#snippet trees()}
				<HollowPill
					{depth}
					open={faultGroups.length ? unfolded : null}
					ontoggle={faultGroups.length ? () => (unfolded = !unfolded) : undefined}
					ongo={plotKey ? () => ports.ui.openInbox(`plot:${plotKey}`) : undefined}
					goLabel={m.ofmap_ui_plot_open_aria()}>
					{@render counts(planted, spots, words)}
					{#snippet values()}
						{@render delta(short, excess, words)}
						{#if people && (people.density != null || people.quality != null)}
							<span class="pp-pcts">
								{#if people.density != null}{@render pct("density", percent(people.density), m.ofmap_ui_density())}{/if}
								{#if people.quality != null}{@render pct("quality", percent(people.quality), m.ofmap_ui_quality())}{/if}
							</span>
						{/if}
					{/snippet}
				</HollowPill>
			{/snippet}
			<NestGroup parentDepth={depth} header={trees} children={unfolded && faultGroups.length ? faults : undefined} />
			{#if people}
				{@const all = [...new Map(people.planters.map((w) => [w.key ?? w.label, w])).values()]}
				{@const many = all.length > SHOWN}
				<HollowPill open={many ? plantersOpen : undefined} ontoggle={many ? () => (plantersOpen = !plantersOpen) : undefined}>
					{#snippet glyph()}<CountBadge count={all.length > 1 ? all.length : undefined}><img class="pp-role-art" src={planterGold} alt="" /></CountBadge>{/snippet}
					<span class="pp-who" data-role="planter">
						<span class="pp-role">{all.length > 1 ? m.ofmap_ui_planters() : m.ofmap_ui_planter()}</span>
						<span class="pp-names" class:pp-names--folded={many && !plantersOpen}>
							{#each many && !plantersOpen ? all.slice(0, SHOWN) : all as w (w.key ?? w.label)}<IdentityPill who={w} />{/each}
							{#if many && !plantersOpen}<span class="pp-more" data-more>+{all.length - SHOWN}</span>{/if}
						</span>
					</span>
				</HollowPill>
			{/if}
		{/snippet}
		<!-- Only a surveyed plot has a pill over its trees: its number alone did nothing (Chris, 28 Nov). -->
		{#if people}
			{@const seen = people}
			{#snippet surveyor()}
				{@const age = ago(new Date(seen.at).toISOString())}
				<HollowPill depth={1}>
					{#snippet glyph()}<img class="pp-role-art" src={hardHatGold} alt="" />{/snippet}
					<span class="pp-who" data-role="surveyor"><span class="pp-role">{m.ofmap_ui_surveyor()}</span><IdentityPill who={seen.surveyor} /></span>
					{#snippet values()}<span class="nest-time">{age}</span>{/snippet}
				</HollowPill>
			{/snippet}
			<NestGroup parentDepth={1} header={surveyor} children={deckUp ? undefined : plot704} />
		{:else if !deckUp}
			<NestGroup top children={plot704} />
		{/if}

		{#if deckUp}
			<!-- Stays open while `focusing` so the swipe-to-file animation finishes before the swap. -->
			<div class="pp-deck" bind:this={rewardTargetEl} in:fade={{ duration: 180 }} out:fade={{ duration: 160 }}>
				<q704.Quality704Deck
					bind:this={deck}
					bind:block
					bind:rows
					showHeader
					singlePlot
					mapNumberFor={(r) =>
						(r.mapFeatureKey && q704.activeMapNumbering().get(r.mapFeatureKey)) || 0}
					onFocusingChange={onDeckFocusingChange}
					onReward={() => q704.celebrate.onInputComplete()}
					autoRestoreMissed={false}
				/>
			</div>
		{:else if plot?.comment.trim()}
			<div class="pp-comments" in:fade={{ duration: 220, delay: 120 }} out:fade={{ duration: 160 }}>
				<div class="pp-sect">{m.ofmap_ui_comments()}</div>
				<p class="pp-comment-text">{plot.comment}</p>
			</div>
		{/if}
	</div>
</MapPopoverShell>

<q704.CelebrateHost target={rewardTargetEl} />
<ports.ui.ConfirmModal open={confirmingDelete} title={m.ofmap_ui_delete_confirm()} onConfirm={deleteHere} onCancel={() => (confirmingDelete = false)} />
{/if}

<style>
	.plot-pop {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 12px;
		--nest-gap: 8px;
		color: var(--rt-fg, #f3ead2);
	}
	/* Board B's sizes, kept to this card so the shared pills elsewhere stay as they are. */
	.plot-pop :global(.rt-pop-hdr) {
		gap: 6px;
		margin-right: 0;
	}
	.plot-pop :global(.rt-pop-hdr .rt-icon-btn) {
		width: 36px;
		height: 36px;
		border-radius: 12px;
	}
	.plot-pop :global(.rt-pop-hdr .rt-icon-btn svg) {
		width: 20px;
		height: 20px;
	}
	.plot-pop :global(.id-pill) {
		height: 24px;
		padding: 0 9px;
		font-size: 15px;
		line-height: 21px;
	}
	.plot-pop :global(.nest-time) {
		font-size: 15px;
	}
	/* "31 / 28", its tile and both percents fit between the chevrons. */
	.plot-pop :global(.pm-num) {
		align-items: center;
		font-size: 26px;
	}
	.plot-pop :global(.pm-nl small),
	.plot-pop :global(.tc-n[data-label]::before) {
		display: none;
	}
	.plot-pop :global(.tc-n[data-label]) {
		padding-top: 0;
	}
	.plot-pop :global(.pm-j) {
		margin: 0;
		font-size: 18px;
	}
	.plot-pop :global(.pm-tile) {
		min-width: 54px;
		padding-inline: 4px;
		height: 51px;
		border-radius: 12px;
		font-size: 20px;
	}
	.plot-pop :global(.pm-tile small) {
		font-size: 11px;
	}
	.plot-pop :global(.pm-pct) {
		padding: 5px 6px;
		font-size: 14px;
	}
	.plot-pop :global(.pm-pct-key) {
		font-size: 12px;
	}

	.pp-deck {
		margin: 4px 0 0;
	}

	.pp-glyph {
		width: 36px;
		height: 36px;
		object-fit: contain;
		flex: 0 0 auto;
	}
	/* Beside four buttons at 390 it wraps between its words, never inside one. */
	.pp-title {
		flex: 1 1 auto;
		min-width: min-content;
		margin: 0;
		font-family: var(--rt-font-display);
		font-size: 21px;
		text-transform: lowercase;
		font-weight: normal;
		line-height: 1;
		letter-spacing: var(--rt-ls-display);
		color: var(--rt-yellow);
	}
	.pp-btn-art {
		width: auto;
		height: 20px;
	}
	/* Host of the pin's status dots, which anchor to it. */
	.pp-plate {
		position: relative;
		flex: none;
		--plate: 24px;
	}
	.pp-plate :global(.q704-dots) {
		left: 0;
		margin: 0 0 -6px -6px;
	}
	/* One over the other, the same width. */
	.pp-pcts {
		flex: none;
		display: grid;
		gap: 4px;
		text-align: center;
	}
	.pp-role-art {
		width: auto;
		height: 28px;
	}
	.pp-who {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
	}
	.pp-role {
		flex: none;
		font-size: 18px;
		text-transform: lowercase;
		color: var(--rust);
	}
	.pp-names {
		display: flex;
		flex-wrap: wrap;
		gap: 3px 5px;
		min-width: 0;
	}
	.pp-names--folded {
		display: grid;
		grid-template-columns: auto auto;
		justify-items: start;
	}
	.pp-names--folded > :global(:first-child) {
		grid-column: 1 / -1;
	}
	.pp-more {
		padding: 1px 8px;
		border: 1.5px solid var(--rust);
		border-radius: 999px;
		color: var(--rust);
	}
	.pp-sect {
		font-family: var(--rt-font-display), sans-serif;
		font-size: 0.7rem;
		letter-spacing: 0.08em;
		color: var(--rust);
		margin-top: 2px;
	}
	/* Three faults and the top of a fourth, so more is seen to be there; the rest scroll here, not the map. */
	.pp-faults {
		flex: none;
		display: flex;
		flex-direction: column;
		gap: var(--nest-gap);
		max-height: 146px;
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	.pp-faults > :global(*) {
		flex: none;
	}
	/* The label and the code show whole; the fault's words take what is left. */
	.pp-faults :global(.np-face),
	.pp-fault > :global(:first-child) {
		flex-shrink: 0;
	}
	.pp-faults :global(.np-tail) {
		flex-shrink: 1;
		min-width: 0;
	}
	.pp-fault {
		display: flex;
		align-items: center;
		gap: 7px;
		min-width: 0;
		--chip-h: 22px;
		--chip-pad-x: 7px;
		--chip-font: 12px;
		--chip-radius: 6px;
	}
	.pp-fault-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.pp-comments {
		margin-top: 2px;
		padding: 8px 10px;
		border-radius: var(--rt-radius-sm, 8px);
		background: rgba(0, 0, 0, 0.28);
		border: 1px solid rgba(255, 255, 255, 0.06);
	}
	.pp-comment-text {
		margin: 4px 0 0;
		font-size: 0.86rem;
		line-height: 1.3;
		color: var(--rt-fg, #f3ead2);
		word-break: break-word;
	}
</style>
