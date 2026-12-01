// Side is CHOSEN BY MEASUREMENT: an always-below card walks off the viewport once the pin pans.
// The card's own height is never known here: a card above hangs from its bottom edge, so however tall it is,
// it ends at the pin instead of sliding down over it.

export type Bbox = { minX: number; minY: number; maxX: number; maxY: number };

export type PlaceInput = {
	bbox: Bbox;
	containerWidth: number;
	containerHeight: number;
	isPoint: boolean;
	/** The card's width before the map's edges squeeze it. */
	cardWidth: number;
	contentWidth?: number;
	/** Chrome reserves: app top bar / draw strip, and tab bar / shovel. */
	topReserve: number;
	/** The header's bottom edge: no part of the card ever sits above it. */
	topWall: number;
	bottomReserve: number;
	/** The crow tile's no-go rect, in container coordinates. */
	crow?: { left: number; top: number; bottom: number } | null;
};

export type Placement = {
	left: number;
	width: number;
	/** The card's edge nearest the anchor: its top when below, its bottom when above. */
	edge: number;
	maxH: number;
	side: "above" | "below";
	/** The whole height a card may use, header to floor. A shape's card slides off its anchor into it when its content is taller than maxH. */
	laneTop: number;
	laneBottom: number;
	/** The card's own max height. A pin's card stops short of its pin. */
	cardMax: number;
};

const OFFSET = 15;
/** So the card clears the pin icon's point. */
const PIN_GAP = 18;
const PAD = 8;
const CROW_CLEARANCE = 10;
/** Tall enough for a cache's header, ledger and three rows of pins: a side with this much room is taken as it is. */
export const MIN_OPEN = 360;
// The pin palette's five 52px pins, inside the pin card's side padding, need 240px; narrower, they draw over each other.
export const MIN_WIDTH = 250;
export const CARD_WIDTH = 340;
/** Of the room between header and floor: a taller card scrolls, so the map stays in view (Chris, 28 Nov). */
const CARD_SHARE = 0.6;

export function placePopover(input: PlaceInput): Placement {
	const { bbox, containerWidth, containerHeight, isPoint, cardWidth, contentWidth, topReserve, topWall, bottomReserve, crow } = input;

	const maxWidth = Math.max(MIN_WIDTH, Math.min(cardWidth, containerWidth - PAD * 2));
	let width = contentWidth === undefined ? maxWidth : Math.min(contentWidth, maxWidth);

	const usableBottom = containerHeight - bottomReserve;
	// An anchor panned under the header or the tab bar still gets a card wholly in view.
	const inView = (y: number) => Math.min(usableBottom, Math.max(topWall, y));

	const gap = OFFSET + (isPoint ? PIN_GAP : 0);
	const below = inView(bbox.maxY + gap);
	const above = inView(bbox.minY - gap);
	const roomBelow = usableBottom - below;
	// Above may climb into the top reserve, but only as far as it needs and never past the header.
	const ceiling = Math.max(topWall, Math.min(topReserve, above - MIN_OPEN));

	let edge: number;
	let maxH: number;
	let side: Placement["side"];
	// A pin's card never covers it: with no side tall enough, the bigger one caps its height and it scrolls.
	if (roomBelow >= MIN_OPEN || roomBelow >= above - ceiling) {
		side = "below";
		edge = below;
		maxH = roomBelow;
	} else {
		side = "above";
		edge = above;
		maxH = above - ceiling;
	}

	const centerX = (bbox.minX + bbox.maxX) / 2;
	let left = centerX - width / 2;
	left = Math.max(PAD, Math.min(left, containerWidth - width - PAD));

	// ⚠️ Width must not depend on height: measured height → width → re-wrap → height loops.
	if (crow) {
		// The card's own span, not the whole map's: one that opens under the crow keeps its width.
		const [top, bottom] = side === "below" ? [edge, edge + maxH] : [edge - maxH, edge];
		const vertOverlap = top < crow.bottom && bottom > crow.top;
		if (vertOverlap) {
			const maxRight = crow.left - CROW_CLEARANCE;
			if (left + width > maxRight) {
				const shifted = maxRight - width;
				if (shifted >= PAD) {
					left = shifted;
				} else {
					left = PAD;
					width = Math.min(width, Math.max(MIN_WIDTH, maxRight - PAD));
				}
			}
		}
	}

	const lane = usableBottom - topWall;
	const gapToAnchor = side === "below" ? edge - topWall : usableBottom - edge;
	const cardMax = Math.min(Math.floor(lane * CARD_SHARE), lane - (isPoint ? gapToAnchor : 0));
	return { left, width, edge, maxH, side, laneTop: topWall, laneBottom: usableBottom, cardMax };
}

export type Leader = { x0: number; y0: number; x1: number; y1: number };

export function leaderLine(bbox: Bbox, place: Placement): Leader | null {
	const MIN_RUN = 10;
	/** Land inside the card's edge, clear of the rounded corners. */
	const INSET = 16;
	const x0 = (bbox.minX + bbox.maxX) / 2;
	const x1 = Math.max(place.left + INSET, Math.min(x0, place.left + place.width - INSET));
	const y0 = place.side === "below" ? bbox.maxY + 3 : bbox.minY - 3;
	const y1 = place.edge;
	if (Math.abs(y1 - y0) < MIN_RUN) return null;
	return { x0, y0, x1, y1 };
}
