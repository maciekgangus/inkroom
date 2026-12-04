/**
 * The card a task lies on (R-152, ADR 0052): a colour and a pattern, written on each element of
 * the task as "colour.pattern", and painted under every element of the board.
 */
import type { Theme } from "../theme";
import type { Rect } from "./viewport";

export const CARD_COLORS = [
	"white",
	"yellow",
	"blue",
	"green",
	"pink",
	"violet",
] as const;
export const CARD_PATTERNS = ["plain", "grid", "lines", "dots"] as const;
export type CardColor = (typeof CARD_COLORS)[number];
export type CardPattern = (typeof CARD_PATTERNS)[number];

export interface CardLook {
	color: CardColor;
	pattern: CardPattern;
}

/** A card as it is painted. */
export interface Card extends CardLook {
	/** The box around the elements of the task, in board units. */
	box: Rect;
	/** Where the pattern is counted from, so it stays under the writing as the card grows. */
	anchor: [number, number];
}

/** Room (board units) between the elements of a task and the edge of its card. */
export const CARD_PAD = 24;
const RADIUS = 16;
/** How far (board units) the soft edge under a card reaches below it. */
const DROP = 4;
/** Board units between the lines or dots of a pattern. */
const SPACING = { grid: 24, lines: 32, dots: 24 } as const;
/** Closer than this on the screen (px) a pattern is only noise, and is left out. */
const MIN_SPACING_PX = 7;

export const CARD_FILL: Record<Theme, Record<CardColor, string>> = {
	light: {
		white: "#ffffff",
		yellow: "#fff6cc",
		blue: "#e3efff",
		green: "#e2f6e6",
		pink: "#ffe6ee",
		violet: "#ededff",
	},
	dark: {
		white: "#1d1f26",
		yellow: "#2e2915",
		blue: "#172538",
		green: "#162a1e",
		pink: "#331d26",
		violet: "#232246",
	},
};
const LINE = { light: "rgba(30,40,90,0.12)", dark: "rgba(255,255,255,0.09)" };
const EDGE = { light: "rgba(16,18,32,0.14)", dark: "rgba(255,255,255,0.14)" };
const SHADE = { light: "rgba(16,18,32,0.07)", dark: "rgba(0,0,0,0.35)" };

export const cardValue = ({ color, pattern }: CardLook): string =>
	`${color}.${pattern}`;

export function parseCard(value: unknown): CardLook | null {
	if (typeof value !== "string") return null;
	const [color, pattern, ...rest] = value.split(".");
	return rest.length === 0 &&
		CARD_COLORS.includes(color as CardColor) &&
		CARD_PATTERNS.includes(pattern as CardPattern)
		? { color: color as CardColor, pattern: pattern as CardPattern }
		: null;
}

/** The card round a box of elements. */
export const cardRect = (box: Rect): Rect => ({
	minX: box.minX - CARD_PAD,
	minY: box.minY - CARD_PAD,
	maxX: box.maxX + CARD_PAD,
	maxY: box.maxY + CARD_PAD,
});

function outline(ctx: CanvasRenderingContext2D, r: Rect, dy = 0): void {
	const top = r.minY + dy;
	const bottom = r.maxY + dy;
	ctx.beginPath();
	ctx.moveTo(r.minX + RADIUS, top);
	ctx.arcTo(r.maxX, top, r.maxX, bottom, RADIUS);
	ctx.arcTo(r.maxX, bottom, r.minX, bottom, RADIUS);
	ctx.arcTo(r.minX, bottom, r.minX, top, RADIUS);
	ctx.arcTo(r.minX, top, r.maxX, top, RADIUS);
	ctx.closePath();
}

/** The places of a pattern between `from` and `to`, counted from `anchor`. */
function places(
	anchor: number,
	step: number,
	from: number,
	to: number,
): number[] {
	const out: number[] = [];
	for (
		let v = anchor + Math.ceil((from - anchor) / step) * step;
		v <= to;
		v += step
	)
		out.push(v);
	return out;
}

/** Rules the part of a card that is in view; dots are a line of dashes of no length. */
function rule(
	ctx: CanvasRenderingContext2D,
	card: Card,
	part: Rect,
	scale: number,
	theme: Theme,
): void {
	if (card.pattern === "plain") return;
	const step = SPACING[card.pattern];
	if (step * scale < MIN_SPACING_PX) return;
	ctx.clip();
	ctx.strokeStyle = LINE[theme];
	ctx.beginPath();
	const [ax, ay] = card.anchor;
	const dots = card.pattern === "dots";
	// A dotted row starts on a dot, a little before the part in view.
	const left = dots
		? ax + Math.floor((part.minX - ax) / step) * step
		: part.minX;
	for (const y of places(ay, step, part.minY, part.maxY)) {
		ctx.moveTo(left, y);
		ctx.lineTo(part.maxX, y);
	}
	if (card.pattern === "grid")
		for (const x of places(ax, step, part.minX, part.maxX)) {
			ctx.moveTo(x, part.minY);
			ctx.lineTo(x, part.maxY);
		}
	if (dots) {
		ctx.lineCap = "round";
		ctx.lineWidth = 3;
		ctx.setLineDash([0, step]);
	} else ctx.lineWidth = 1 / scale;
	ctx.stroke();
}

/**
 * Paints the cards that touch `view` onto a context whose transform is already set to board
 * units, at `scale` screen pixels to one of them.
 */
export function paintCards(
	ctx: CanvasRenderingContext2D,
	cards: readonly Card[],
	view: Rect,
	scale: number,
	theme: Theme,
): void {
	for (const card of cards) {
		const r = cardRect(card.box);
		const part = {
			minX: Math.max(r.minX, view.minX),
			minY: Math.max(r.minY, view.minY),
			maxX: Math.min(r.maxX, view.maxX),
			maxY: Math.min(r.maxY + DROP, view.maxY),
		};
		if (part.minX > part.maxX || part.minY > part.maxY) continue;
		ctx.save();
		ctx.fillStyle = SHADE[theme];
		outline(ctx, r, DROP);
		ctx.fill();
		ctx.fillStyle = CARD_FILL[theme][card.color];
		outline(ctx, r);
		ctx.fill();
		ctx.strokeStyle = EDGE[theme];
		ctx.lineWidth = 1 / scale;
		ctx.stroke();
		rule(
			ctx,
			card,
			{ ...part, maxY: Math.min(part.maxY, r.maxY) },
			scale,
			theme,
		);
		ctx.restore();
	}
}
