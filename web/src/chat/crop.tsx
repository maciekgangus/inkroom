import { useEffect, useRef, useState } from "preact/hooks";

/** A rectangle on the screen, in CSS pixels. */
export interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** Shorter sides than this are a slip of the finger, not a cut. */
const MIN_SIDE = 12;

export const boxFrom = (
	[ax, ay]: [number, number],
	[bx, by]: [number, number],
): Box => ({
	x: Math.min(ax, bx),
	y: Math.min(ay, by),
	w: Math.abs(bx - ax),
	h: Math.abs(by - ay),
});

/** Lies over the board while a rectangle is dragged out of it for the chat (R-145). */
export function Crop({
	onDone,
	onCancel,
}: {
	onDone: (box: Box) => void;
	onCancel: () => void;
}) {
	/** The pointer that started the drag and where: a resting palm is another pointer. */
	const from = useRef<{ id: number; at: [number, number] } | null>(null);
	const [box, setBox] = useState<Box | null>(null);

	useEffect(() => {
		const key = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			e.stopPropagation();
			onCancel();
		};
		addEventListener("keydown", key, true);
		return () => removeEventListener("keydown", key, true);
	}, [onCancel]);

	const reach = (e: PointerEvent) =>
		from.current && from.current.id === e.pointerId
			? boxFrom(from.current.at, [e.clientX, e.clientY])
			: null;
	const drop = () => {
		from.current = null;
		setBox(null);
	};

	return (
		<div
			class="chat-crop"
			onPointerDown={(e) => {
				if (from.current || (e.target as Element).closest("button")) return;
				from.current = { id: e.pointerId, at: [e.clientX, e.clientY] };
				e.currentTarget.setPointerCapture?.(e.pointerId);
			}}
			onPointerMove={(e) => {
				const next = reach(e);
				if (next) setBox(next);
			}}
			onPointerUp={(e) => {
				const done = reach(e);
				if (!done) return;
				drop();
				if (done.w >= MIN_SIDE && done.h >= MIN_SIDE) onDone(done);
			}}
			onPointerCancel={drop}
		>
			{box && (
				<div
					class="chat-crop-box"
					style={{
						left: `${box.x}px`,
						top: `${box.y}px`,
						width: `${box.w}px`,
						height: `${box.h}px`,
					}}
				/>
			)}
			<div class="chat-crop-hint">
				Przeciągnij po fragmencie dla czatu
				<button type="button" onClick={onCancel}>
					Anuluj
				</button>
			</div>
		</div>
	);
}
