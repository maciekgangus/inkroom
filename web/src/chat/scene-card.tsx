import { useEffect, useMemo, useState } from "preact/hooks";
import type { Stroke } from "../board/board";
import { renderRegion } from "../board/export";
import { loadMath } from "../board/math";
import { worldBounds } from "../board/transform";
import type { Rect } from "../board/viewport";
import { Icon } from "../icon";
import { parseScene } from "./scene";
import { type ClipAnswer, compileAnswer, type Place } from "./scene-compile";

const THUMB = 640;
const PAD = 24;

const asStrokes = (els: ClipAnswer): Stroke[] =>
	els.map((e, i) => ({ ...e, id: `p${i}`, authorId: "", z: i }));

function boundsOf(els: Stroke[]): Rect | null {
	let r: Rect | null = null;
	for (const s of els) {
		const b = worldBounds(s);
		r = r
			? {
					minX: Math.min(r.minX, b.minX),
					minY: Math.min(r.minY, b.minY),
					maxX: Math.max(r.maxX, b.maxX),
					maxY: Math.max(r.maxY, b.maxY),
				}
			: b;
	}
	return r;
}

const loadImage = (src: string) =>
	new Promise<HTMLImageElement>((ok, fail) => {
		const img = new Image();
		img.onload = () => ok(img);
		img.onerror = fail;
		img.src = src;
	});

/**
 * A drawing as a picture: a plot or a figure drawn by the board's renderer, or marks drawn over
 * the picture they mark. Null where there is no canvas (tests) or nothing to draw.
 */
async function thumbnail(src: string, picture: string): Promise<string | null> {
	await loadMath();
	const part = { t: "scene" as const, src, done: true };
	const { scene } = parseScene(src);
	if (scene?.type === "marks") {
		if (scene.on !== "task") return null;
		const img = await loadImage(picture);
		const w = img.naturalWidth;
		const h = img.naturalHeight;
		const marks = asStrokes(
			compileAnswer([part], { place: { x: 0, y: 0, w, h } }).marks,
		);
		const region = { minX: 0, minY: 0, maxX: w, maxY: h };
		const over = renderRegion(marks, region, "plain", null, {
			maxSide: THUMB,
			sharp: 1,
		});
		const out = document.createElement("canvas");
		out.width = over.width;
		out.height = over.height;
		const ctx = out.getContext("2d");
		if (!ctx) return null;
		ctx.drawImage(img, 0, 0, out.width, out.height);
		// The marks' white page leaves the picture as it is.
		ctx.globalCompositeOperation = "multiply";
		ctx.drawImage(over, 0, 0);
		return out.toDataURL("image/png");
	}
	const els = asStrokes(compileAnswer([part]).task);
	const box = boundsOf(els);
	if (!box) return null;
	const region = {
		minX: box.minX - PAD,
		minY: box.minY - PAD,
		maxX: box.maxX + PAD,
		maxY: box.maxY + PAD,
	};
	return renderRegion(els, region, "plain", null, {
		maxSide: THUMB,
		sharp: 1.5,
	}).toDataURL("image/png");
}

/**
 * A drawing of an answer in the chat (R-154): its picture and "Na tablicę" for it alone, what was
 * left out of it, or that it could not be read, with its source.
 */
export function SceneCard({
	src,
	place,
	picture,
	onInsert,
}: {
	src: string;
	place?: Place;
	/** The picture the question was about, under marks on it. */
	picture: string;
	onInsert: () => void;
}) {
	const { scene, dropped } = useMemo(() => parseScene(src), [src]);
	const [thumb, setThumb] = useState<string | null>(null);
	useEffect(() => {
		let live = true;
		thumbnail(src, picture)
			.then((url) => live && setThumb(url))
			.catch(() => {}); // no canvas, or the picture is gone: the card stays without it
		return () => {
			live = false;
		};
	}, [src, picture]);

	if (!scene)
		return (
			<div class="chat-drawing broken" role="note">
				<p>Nie udało się odczytać rysunku.</p>
				<details>
					<summary>Pokaż źródło</summary>
					<pre>{src}</pre>
				</details>
			</div>
		);
	const onWork = scene.type === "marks" && scene.on === "task";
	const onBlock = scene.type === "marks" && !onWork;
	const label =
		scene.type === "plot"
			? "Wykres"
			: scene.type === "figure"
				? "Rysunek"
				: onWork
					? "Zaznaczenia na fragmencie"
					: "Zaznaczenia na rysunku";
	return (
		<figure class="chat-drawing">
			{thumb ? (
				<img src={thumb} alt={label} />
			) : (
				<div class="chat-drawing-wait" aria-hidden="true">
					<Icon name="plane" />
				</div>
			)}
			<figcaption>
				<span>{label}</span>
				{dropped > 0 && <small>Pominięto {dropped} z rysunku</small>}
				{!onBlock && (
					<button
						type="button"
						disabled={onWork && !place}
						title={
							onWork && !place
								? "Ten fragment nie ma miejsca na tablicy (np. zdjęcie)"
								: "Wstaw tylko ten rysunek"
						}
						onClick={onInsert}
					>
						<Icon name="plus" /> Na tablicę
					</button>
				)}
			</figcaption>
		</figure>
	);
}
