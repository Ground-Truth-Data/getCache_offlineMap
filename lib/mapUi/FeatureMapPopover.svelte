<!-- FeatureMapPopover — the card over a selected feature: the host's FeatureDetail, which draws itself inside
  MapPopoverShell, handed where to sit and the route pill. -->
<script lang="ts">
import type { Feature } from "geojson";
import type { MapHostPorts } from "../shared/mapHostPorts";
import { canRoute, directionsTo } from "../route/routeLayer";
import RouteGo from "../route/RouteGo.svelte";

let {
    ports,
    feature,
    bbox,
    containerWidth,
    containerHeight,
    onEdit,
    onChangeIcon,
    onDirections,
    aimed = false,
    onAim,
}: {
    ports: MapHostPorts;
    feature: Feature;
    bbox: { minX: number; minY: number; maxX: number; maxY: number };
    containerWidth: number;
    containerHeight: number;
    /** A child pill's edit, written through the map's own store so the map redraws it. */
    onEdit: (patch: Record<string, unknown>) => void;
    onChangeIcon?: (key: string) => void;
    /** After Directions starts — the host closes the popover so the route shows. */
    onDirections?: () => void;
    /** The card hangs under a cache's pin, not its own shape. */
    aimed?: boolean;
    /** The card asks for that: the cache's key. */
    onAim?: (cacheKey: string) => void;
} = $props();

const pinAt = $derived(feature.geometry?.type === "Point" ? (feature.geometry.coordinates as [number, number]) : null);
</script>

<ports.ui.FeatureDetail
    {feature}
    {bbox}
    {containerWidth}
    {containerHeight}
    {onEdit}
    {onChangeIcon}
    {aimed}
    {onAim}
    trail={pinAt && canRoute() ? routePill : undefined}
/>

{#snippet routePill()}
    {#if pinAt}
        {@const at = pinAt}
        <RouteGo {at} km onGo={() => { directionsTo(at); onDirections?.(); }} />
    {/if}
{/snippet}
