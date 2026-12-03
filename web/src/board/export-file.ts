import type { BoardAction } from "../board-menu";
import type { Background } from "./background";
import type { Stroke } from "./board";
import { type ExportMode, exportRegion, renderRegion } from "./export";
import { type ImageCache, imageUrl } from "./image-cache";
import { boardPdf } from "./pdf-export";
import type { Rect } from "./viewport";

const toBlob = (c: HTMLCanvasElement, type: string, quality?: number) =>
	new Promise<Blob>((resolve, reject) =>
		c.toBlob(
			(b) => (b ? resolve(b) : reject(new Error("export failed"))),
			type,
			quality,
		),
	);

/** A file name safe on every system, from the board's name. */
function fileName(title: string, ext: string): string {
	const base = title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
	return `${base || "tablica"}.${ext}`;
}

function save(blob: Blob, name: string): void {
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = name;
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Saves the board (or what the screen shows) as a PNG, or the board as a vector PDF on A4 sheets
 * or on one page (R-014). Resolves false when there is nothing to export.
 */
export async function exportBoard(
	action: BoardAction,
	strokes: Stroke[],
	view: Rect,
	background: Background,
	images: ImageCache | null,
	title: string,
	boardId: string,
): Promise<boolean> {
	if (action === "pdf-a4" || action === "pdf-board") {
		// Text is drawn into the PDF as pictures: the board's fonts must be there first.
		await document.fonts?.ready;
		const pdf = await boardPdf(strokes, background, {
			layout: action === "pdf-a4" ? "a4" : "single",
			imageUrl: (src) => imageUrl(boardId, src),
		});
		if (!pdf) return false;
		save(
			new Blob([pdf as BlobPart], { type: "application/pdf" }),
			fileName(title, "pdf"),
		);
		return true;
	}
	const mode: ExportMode = action === "png-view" ? "view" : "board";
	const region = exportRegion(strokes, view, mode);
	if (!region) return false;
	const canvas = renderRegion(strokes, region, background, images);
	save(await toBlob(canvas, "image/png"), fileName(title, "png"));
	return true;
}
