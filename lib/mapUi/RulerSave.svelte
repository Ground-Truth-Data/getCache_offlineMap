<!-- A drawn polygon's Save: a block on open ground, a piece on a block, re-asked whenever a corner moves. -->
<script lang="ts">
import type { Polygon } from "geojson";
import type { Snippet } from "svelte";
import { iconPath } from "../shared/icons";
import { m } from "$parent/src/lib/paraglide/messages";

let { ring, bornAs, blockOnly = false, onSave, share }: {
    ring: [number, number][];
    /** Absent (no host store): a block. */
    bornAs?: ((where: Polygon) => Promise<{ block: boolean; overlaps: string | null }>) | undefined;
    /** Drawn to be a block: beside one it still is, over one it can't be saved. */
    blockOnly?: boolean;
    onSave: (asBlock: boolean) => void;
    /** Drawn above Save, handed the same kind. */
    share?: Snippet<[boolean]> | undefined;
} = $props();

let asBlock = $state(true);
let over = $state<string | null>(null);
$effect(() => {
    const where: Polygon = { type: "Polygon", coordinates: [[...ring, ring[0]]] };
    if (!bornAs) return;
    let live = true;
    void bornAs(where).then((v) => live && ([asBlock, over] = blockOnly ? [true, v.overlaps] : [v.block, null]));
    return () => (live = false);
});
</script>

{@render share?.(asBlock)}
<button class="measure-btn measure-save" disabled={over !== null} onclick={() => onSave(asBlock)} title={m.ofmap_ui_save()}>
    <img class="measure-pin-ic" src={iconPath(asBlock ? "block" : "poly")} alt="" />
    {m.ofmap_ui_save()}
</button>
{#if over !== null}<p class="rt-note" role="alert">{m.ofmap_ui_overlaps({ block: over })}</p>{/if}
