import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Lesson } from "../api";
import {
	atMinutes,
	blockGeom,
	dayKey,
	formatDayHeader,
	formatTime,
	HOUR_HEIGHT,
	layoutLanes,
	lessonsOnDay,
	minutesAtY,
	personColor,
	roundMinutes,
	SNAP_MINUTES,
	sameDay,
	snapDown,
	yToTime,
} from "./grid";

const HOURS = Array.from({ length: 24 }, (_, h) => h);
/** A tap shorter than this many px is a click, not a drag or a scroll. */
const TAP_PX = 6;

interface Props {
	days: Date[];
	lessons: Lesson[];
	today: Date;
	/** Current time (ticked by the page), for the now-line. */
	now: Date;
	/** Create a lesson on the given range (click or drag on an empty slot). */
	onCreate: (start: Date, end: Date) => void;
	onLessonClick: (id: number) => void;
	/** Move a lesson by dragging its block with the right mouse button (teacher only). */
	onMove: (id: number, start: Date, end: Date) => void;
	/** Right-click (no drag) on a block: open the context menu there. */
	onBlockMenu: (l: Lesson, x: number, y: number) => void;
	/** Right-click on an empty slot: open the context menu there. */
	onSlotMenu: (day: Date, startMin: number, x: number, y: number) => void;
}

interface Down {
	day: Date;
	/** Where the pointer went down. */
	y0: number;
	/** The latest pointer position. */
	y: number;
	moved: boolean;
}

/** The ghost of a block being moved or resized. */
interface Move {
	id: number;
	/** Target day key; null when the pointer is outside the visible day columns. */
	dayKey: string | null;
	/** Snapped target start on the target day, minutes from midnight. */
	startMin: number;
	/** Lesson duration, for the ghost height. */
	durationMs: number;
}

/** A pointer that went down on a lesson block. */
interface BlockPress {
	lesson: Lesson;
	/** Moving the whole block, or resizing it by its bottom edge. */
	mode: "move" | "resize";
	/** The day column the block was pressed in. */
	day: Date;
	/** Minutes from the block top (on that day) to the press point: kept while moving. */
	grabMin: number;
	/** Minutes of the block top on that day. */
	topMin: number;
	x0: number;
	y0: number;
	moved: boolean;
	/** Lifted by a long press of a finger or pen (R-140): no move opens the menu instead. */
	touch?: boolean;
}

/** How long a finger or pen holds a block still to lift it (or open its menu; iPad has no right click). */
const LONG_PRESS_MS = 500;
/**
 * The week/day time grid (R-136): hour rows, lesson blocks positioned by time and split into
 * lanes when they overlap, a red "now" line on today. Click (or tap) on an empty slot creates
 * a one-hour lesson; dragging with the left mouse button selects a custom range. The teacher
 * drags a block to move it (the grab point stays under the pointer, 15-min snap, duration
 * kept) or its bottom edge to change the end. Right click opens the lesson menu. A finger or
 * pen scrolls the grid (`touch-action: pan-y`); holding a block still lifts it (R-140), and
 * then it drags like with the mouse (the grid stops scrolling until the finger lifts), or,
 * released without moving, opens the lesson menu.
 */
export function TimeGrid({
	days,
	lessons,
	today,
	now,
	onCreate,
	onLessonClick,
	onMove,
	onBlockMenu,
	onSlotMenu,
}: Props) {
	const [drag, setDrag] = useState<{
		dayKey: string;
		y0: number;
		y1: number;
	} | null>(null);
	const [move, setMove] = useState<Move | null>(null);
	const down = useRef<Down | null>(null);
	/** Where a finger or pen pressed a block, to tell a long press from a scroll. */
	const pressAt = useRef<{ x: number; y: number } | null>(null);
	const press = useRef<BlockPress | null>(null);
	const longPress = useRef<ReturnType<typeof setTimeout> | null>(null);
	/** The block a finger or pen lifted (R-140), drawn raised. */
	const [lifted, setLifted] = useState<number | null>(null);
	/** The last press on a block was a finger or pen (Android also sends contextmenu then). */
	const touchPress = useRef(false);
	/** The click that ends a drag or a long press must not open the details. */
	const swallowClick = useRef(false);
	const bodyRef = useRef<HTMLDivElement>(null);
	const scrollRef = useRef<HTMLDivElement>(null);
	const daysKey = useMemo(() => days.map(dayKey).join(","), [days]);

	// Scroll to 8:00 when the shown days change.
	useEffect(() => {
		const el = scrollRef.current;
		if (el) el.scrollTop = 8 * HOUR_HEIGHT - 80;
	}, [daysKey]);

	const stopLongPress = () => {
		if (longPress.current) clearTimeout(longPress.current);
		longPress.current = null;
	};

	// Esc aborts a move or resize; unmounting drops a pending long press.
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape" && press.current) {
				press.current = null;
				setMove(null);
				setLifted(null);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => {
			window.removeEventListener("keydown", onKey);
			stopLongPress();
		};
	}, []);

	// A lifted block keeps the finger: the grid must not scroll under it (R-140). Only a
	// non-passive touchmove listener can stop that, and the first move after a still hold is
	// still cancelable, since no scroll has started.
	useEffect(() => {
		const el = scrollRef.current;
		if (!el) return;
		const onTouchMove = (e: TouchEvent) => {
			if (press.current?.touch) e.preventDefault();
		};
		el.addEventListener("touchmove", onTouchMove, { passive: false });
		return () => el.removeEventListener("touchmove", onTouchMove);
	}, []);

	const yOf = (clientY: number) => {
		const body = bodyRef.current;
		return body ? clientY - body.getBoundingClientRect().top : 0;
	};

	/** The day column under the pointer (hit-test, with a rect fallback for jsdom). */
	const colUnderPointer = (clientX: number, clientY: number): string | null => {
		const body = bodyRef.current;
		if (!body) return null;
		let el: Element | null = null;
		if (typeof document.elementFromPoint === "function") {
			el = document.elementFromPoint(clientX, clientY);
		}
		const hit = el?.closest(".cal-time-col") ?? null;
		if (hit && body.contains(hit)) return hit.getAttribute("data-day");
		for (const col of Array.from(
			body.querySelectorAll<HTMLElement>(".cal-time-col"),
		)) {
			const r = col.getBoundingClientRect();
			if (clientX >= r.left && clientX < r.right)
				return col.dataset.day ?? null;
		}
		return null;
	};

	/** Where the pressed block would go for this pointer position (null: nowhere). */
	const target = (p: BlockPress, e: PointerEvent): Move | null => {
		const l = p.lesson;
		const durationMs = new Date(l.end).getTime() - new Date(l.start).getTime();
		const pointerMin = minutesAtY(yOf(e.clientY));
		if (p.mode === "resize") {
			const endMin = Math.max(
				p.topMin + SNAP_MINUTES,
				Math.min(24 * 60, roundMinutes(pointerMin)),
			);
			return {
				id: l.id,
				dayKey: dayKey(p.day),
				startMin: p.topMin,
				durationMs: (endMin - p.topMin) * 60000,
			};
		}
		const startMin = Math.max(
			0,
			Math.min(24 * 60 - SNAP_MINUTES, roundMinutes(pointerMin - p.grabMin)),
		);
		return {
			id: l.id,
			dayKey: colUnderPointer(e.clientX, e.clientY),
			startMin,
			durationMs,
		};
	};

	/** A press on block l (in the column of day) that moves or resizes it. */
	const pressOn = (l: Lesson, day: Date, e: PointerEvent): BlockPress => {
		const s = new Date(l.start);
		const topMin = sameDay(s, day) ? s.getHours() * 60 + s.getMinutes() : 0;
		const resize = (e.target as Element | null)?.closest?.(".cal-block-resize");
		return {
			lesson: l,
			mode: resize ? "resize" : "move",
			day,
			grabMin: minutesAtY(yOf(e.clientY)) - topMin,
			topMin,
			x0: e.clientX,
			y0: e.clientY,
			moved: false,
		};
	};

	const onBlockPointerDown = (l: Lesson, day: Date) => (e: PointerEvent) => {
		// The block handles its own pointerdown; it must never reach the column's create-drag.
		e.stopPropagation();
		swallowClick.current = false;
		touchPress.current = e.pointerType !== "mouse";
		if (e.pointerType !== "mouse") {
			// Finger or pen: a tap opens the details; holding still lifts the teacher's block
			// to drag it (R-140), or opens the menu of a lesson the caller cannot move.
			const { clientX: x, clientY: y } = e;
			const grab = l.role === "teacher" ? pressOn(l, day, e) : null;
			stopLongPress();
			press.current = null;
			longPress.current = setTimeout(() => {
				longPress.current = null;
				swallowClick.current = true;
				if (!grab) {
					onBlockMenu(l, x, y);
					return;
				}
				press.current = { ...grab, touch: true };
				setLifted(l.id);
				navigator.vibrate?.(10);
			}, LONG_PRESS_MS);
			pressAt.current = { x, y };
			return;
		}
		// Only the left mouse button of the teacher moves; the right one opens the menu.
		if (e.button !== 0 || l.role !== "teacher") return;
		const el = e.currentTarget as HTMLElement;
		if (typeof el.setPointerCapture === "function") {
			el.setPointerCapture(e.pointerId);
		}
		press.current = pressOn(l, day, e);
	};

	const onBlockPointerMove = (e: PointerEvent) => {
		if (longPress.current && pressAt.current) {
			const d = pressAt.current;
			if (
				Math.abs(e.clientX - d.x) > TAP_PX ||
				Math.abs(e.clientY - d.y) > TAP_PX
			) {
				stopLongPress(); // the finger scrolls
			}
		}
		const p = press.current;
		if (!p) return;
		e.stopPropagation();
		if (
			Math.abs(e.clientX - p.x0) > TAP_PX ||
			Math.abs(e.clientY - p.y0) > TAP_PX
		) {
			p.moved = true;
		}
		if (p.moved) setMove(target(p, e));
	};

	const endPress = (commit: boolean, e: PointerEvent) => {
		stopLongPress();
		const p = press.current;
		press.current = null;
		if (!p) return;
		e.stopPropagation();
		setMove(null);
		setLifted(null);
		if (!p.moved) {
			// Lifted and let go in place: the long press opens the lesson menu.
			if (p.touch && commit) onBlockMenu(p.lesson, e.clientX, e.clientY);
			return; // a plain click: the click handler opens the details
		}
		swallowClick.current = true;
		if (!commit) return;
		const t = target(p, e);
		const day = t && days.find((d) => dayKey(d) === t.dayKey);
		if (!t || !day) return; // dropped outside the visible days: cancel
		const start =
			p.mode === "resize"
				? new Date(p.lesson.start)
				: atMinutes(day, t.startMin);
		const end =
			p.mode === "resize"
				? atMinutes(p.day, t.startMin + t.durationMs / 60000)
				: new Date(start.getTime() + t.durationMs);
		if (
			start.getTime() === new Date(p.lesson.start).getTime() &&
			end.getTime() === new Date(p.lesson.end).getTime()
		) {
			return; // dropped where it was
		}
		onMove(p.lesson.id, start, end);
	};

	const onPointerDown = (day: Date) => (e: PointerEvent) => {
		if (e.button !== 0 && e.pointerType === "mouse") return;
		const y = yOf(e.clientY);
		down.current = { day, y0: y, y, moved: false };
		if (e.pointerType === "mouse") {
			const el = e.currentTarget as HTMLElement;
			if (typeof el.setPointerCapture === "function") {
				el.setPointerCapture(e.pointerId);
			}
			setDrag({ dayKey: dayKey(day), y0: y, y1: y });
		}
	};
	const onPointerMove = (e: PointerEvent) => {
		const d = down.current;
		if (!d) return;
		const y = yOf(e.clientY);
		if (Math.abs(y - d.y0) > TAP_PX) d.moved = true;
		d.y = y;
		if (drag && e.pointerType === "mouse") {
			setDrag({ ...drag, y1: y });
		}
	};
	const finish = (e: PointerEvent) => {
		const d = down.current;
		down.current = null;
		setDrag(null);
		if (!d) return;
		const y = yOf(e.clientY);
		const at = (yy: number) => atMinutes(d.day, minutesAtY(yy));
		if (d.moved && e.pointerType === "mouse") {
			// Drag: the dragged range, snapped, at least 15 minutes.
			const start = snapDown(at(Math.min(d.y0, y)));
			let end = snapDown(at(Math.max(d.y0, y)));
			if (end <= start) end = new Date(start.getTime() + 15 * 60000);
			onCreate(start, end);
		} else if (!d.moved) {
			// Click or tap: one hour from the tapped slot.
			const start = snapDown(at(Math.min(d.y0, y)));
			onCreate(start, new Date(start.getTime() + 60 * 60000));
		}
		// moved && touch: the finger scrolled the grid — nothing to create.
	};

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: right-button drag moves lessons; the context menu is suppressed on the whole grid
		<div
			class="cal-time-scroll"
			ref={scrollRef}
			onContextMenu={(e) => e.preventDefault()}
		>
			<div class="cal-time-head">
				<div class="cal-time-gutter" />
				{days.map((day) => (
					<div
						key={dayKey(day)}
						class={`cal-time-col-head${sameDay(day, today) ? " cal-today" : ""}`}
					>
						{formatDayHeader(day)}
					</div>
				))}
			</div>
			<div
				class="cal-time-body"
				ref={bodyRef}
				style={{ height: `${24 * HOUR_HEIGHT}px` }}
			>
				<div class="cal-time-gutter">
					{HOURS.map((h) => (
						<div
							class="cal-hour-label"
							key={h}
							style={{ top: `${h * HOUR_HEIGHT}px` }}
						>
							{h === 0 ? "" : `${String(h).padStart(2, "0")}:00`}
						</div>
					))}
				</div>
				{days.map((day) => {
					const key = dayKey(day);
					const dayLessons = lessonsOnDay(lessons, day);
					const lanes = layoutLanes(dayLessons);
					const isToday = sameDay(day, today);
					return (
						// biome-ignore lint/a11y/noStaticElementInteractions: right-click opens the slot context menu; pointer handlers manage drag
						<div
							key={key}
							class={`cal-time-col${isToday ? " cal-today" : ""}`}
							data-day={key}
							onPointerDown={onPointerDown(day)}
							onPointerMove={onPointerMove}
							onPointerUp={finish}
							onContextMenu={(e) => {
								// Right-click on an empty slot: the context menu (R-136). Dragging with
								// the right button on a block moves the lesson instead (handled there).
								e.preventDefault();
								const { h, m } = yToTime(yOf(e.clientY));
								const startMin =
									Math.floor((h * 60 + m) / SNAP_MINUTES) * SNAP_MINUTES;
								onSlotMenu(day, startMin, e.clientX, e.clientY);
							}}
							onPointerCancel={() => {
								down.current = null;
								setDrag(null);
							}}
						>
							{HOURS.map((h) => (
								<div
									class="cal-hour-line"
									key={h}
									style={{ top: `${h * HOUR_HEIGHT}px` }}
								/>
							))}
							{isToday && (
								<div
									class="cal-now-line"
									style={{
										top: `${(now.getHours() + now.getMinutes() / 60) * HOUR_HEIGHT}px`,
									}}
								/>
							)}
							{drag && drag.dayKey === key && (
								<div
									class="cal-drag"
									style={{
										top: `${Math.min(drag.y0, drag.y1)}px`,
										height: `${Math.max(4, Math.abs(drag.y1 - drag.y0))}px`,
									}}
								/>
							)}
							{move && move.dayKey === key && (
								<div
									class="cal-drag"
									style={{
										top: `${(move.startMin / 60) * HOUR_HEIGHT}px`,
										height: `${Math.max(24, (move.durationMs / 3600000) * HOUR_HEIGHT)}px`,
									}}
								/>
							)}
							{dayLessons.map((l) => {
								const { top, height } = blockGeom(l, day);
								const lane = lanes.get(l.id) ?? { lane: 0, lanes: 1 };
								return (
									<button
										type="button"
										key={l.id}
										class={`cal-block cal-ev-${l.status} ${personColor(l)}${lifted === l.id ? " is-lifted" : ""}`}
										title={
											l.role === "teacher"
												? "Przeciągnij, aby przenieść; dolną krawędzią zmienisz długość"
												: undefined
										}
										style={{
											top: `${top}px`,
											height: `${Math.max(24, height)}px`,
											left: `${(lane.lane * 100) / lane.lanes}%`,
											width: `${100 / lane.lanes}%`,
										}}
										onClick={() => {
											if (swallowClick.current) {
												swallowClick.current = false;
												return;
											}
											onLessonClick(l.id);
										}}
										onPointerDown={onBlockPointerDown(l, day)}
										onPointerMove={onBlockPointerMove}
										onPointerUp={(e) => endPress(true, e)}
										onPointerCancel={(e) => endPress(false, e)}
										onContextMenu={(e) => {
											// Right click: the lesson menu. A long press with a finger is handled
											// above (Android sends this too then: ignored, so no second menu).
											e.preventDefault();
											e.stopPropagation();
											if (touchPress.current) return;
											onBlockMenu(l, e.clientX, e.clientY);
										}}
									>
										<span class="cal-block-time">
											{formatTime(new Date(l.start))}–
											{formatTime(new Date(l.end))}
										</span>
										<span class="cal-block-title">{l.title}</span>
										{l.role === "teacher" && sameDay(new Date(l.end), day) && (
											<span class="cal-block-resize" aria-hidden="true" />
										)}
									</button>
								);
							})}
						</div>
					);
				})}
			</div>
		</div>
	);
}
