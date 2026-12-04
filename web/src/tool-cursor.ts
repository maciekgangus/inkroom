import type { Settings } from "./board/controller";
import { ERASER_RADIUS } from "./board/controller";

/** A cursor picture and its hotspot, the point that sits under the pointer. */
export interface CursorImage {
	src: string;
	x: number;
	y: number;
}

const image = (svg: string, x: number, y: number): CursorImage => ({
	src: `data:image/svg+xml,${encodeURIComponent(svg)}`,
	x,
	y,
});

/** An SVG cursor image: a dark outline under a white line, so it shows on any background. */
function svgCursor(
	svg: string,
	x: number,
	y: number,
	fallback: string,
): string {
	return `url("${image(svg, x, y).src}") ${x} ${y}, ${fallback}`;
}

/** A 24 px icon drawn as a dark outline under a white line, like the pencil. */
const outlined = (path: string) => {
	const stroke = (c: string, w: number) =>
		`<path d="${path}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">${stroke("#000", 3.5)}${stroke("#fff", 1.75)}</svg>`;
};

// A pencil from the toolbar icon, drawn at 24 px; the tip (the hotspot) is at its bottom left.
const PEN = outlined("M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z");

// A chisel-tip highlighter from the toolbar icon; the tip (hotspot) is at its bottom left.
const HIGHLIGHTER = outlined(
	"M9 11l-6 6v3h9l3-3M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4",
);

// A ring as big as the eraser itself, so it shows what the eraser will touch.
const ERASER = (() => {
	const d = ERASER_RADIUS * 2 + 2;
	const c = d / 2;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${d}" height="${d}" viewBox="0 0 ${d} ${d}"><circle cx="${c}" cy="${c}" r="${ERASER_RADIUS}" fill="none" stroke="#000" stroke-width="3"/><circle cx="${c}" cy="${c}" r="${ERASER_RADIUS}" fill="none" stroke="#fff" stroke-width="1.5"/></svg>`;
})();

// A circular arrow, for turning an object by its handle; the hotspot is its middle.
const TURN = outlined("M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5");

// A red dot with a light edge, the laser pointer; the hotspot is its middle.
const LASER = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20"><circle cx="10" cy="10" r="6" fill="#ff1744" stroke="#fff" stroke-width="2"/></svg>`;

/** The mouse cursor for the active tool (R-030), so it is always clear what is switched on. */
export function toolCursor(
	tool: Settings["tool"],
	panning = false,
	turning = false,
): string {
	if (panning) return "grabbing";
	if (turning) return svgCursor(TURN, 12, 12, "grabbing");
	switch (tool) {
		case "pan":
			return "grab";
		case "text":
			return "text";
		case "select":
			return "default";
		case "pen":
			return svgCursor(PEN, 3, 21, "crosshair");
		case "highlighter":
			return svgCursor(HIGHLIGHTER, 3, 20, "crosshair");
		case "laser":
			return svgCursor(LASER, 10, 10, "crosshair");
		case "eraser":
			return svgCursor(ERASER, ERASER_RADIUS + 1, ERASER_RADIUS + 1, "cell");
		default:
			return "crosshair"; // line and shapes
	}
}

// Pictures for what a PC shows with the system's own cursors, drawn for a pen on a tablet.
const PEN_IMAGES = {
	pen: image(PEN, 3, 21),
	highlighter: image(HIGHLIGHTER, 3, 20),
	eraser: image(ERASER, ERASER_RADIUS + 1, ERASER_RADIUS + 1),
	laser: image(LASER, 10, 10),
	turn: image(TURN, 12, 12),
	cross: image(outlined("M12 3v6M12 15v6M3 12h6M15 12h6"), 12, 12),
	text: image(outlined("M9 4h6M12 4v16M9 20h6"), 12, 12),
	hand: image(
		outlined(
			"M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15",
		),
		12,
		12,
	),
	arrow: image(
		`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M5 3l14 8-6.2 1.9L10 19Z" fill="#fff" stroke="#000" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
		5,
		3,
	),
};

/**
 * The cursor of the active tool as a picture, for a pen on a tablet: its browser shows no cursor
 * for a pen, so the board draws this one under the tip (R-129). The same look as `toolCursor`.
 */
export function penCursor(
	tool: Settings["tool"],
	panning = false,
	turning = false,
): CursorImage {
	if (panning) return PEN_IMAGES.hand;
	if (turning) return PEN_IMAGES.turn;
	switch (tool) {
		case "pan":
			return PEN_IMAGES.hand;
		case "text":
			return PEN_IMAGES.text;
		case "select":
			return PEN_IMAGES.arrow;
		case "pen":
		case "highlighter":
		case "laser":
		case "eraser":
			return PEN_IMAGES[tool];
		default:
			return PEN_IMAGES.cross; // line, shapes and the plane
	}
}
