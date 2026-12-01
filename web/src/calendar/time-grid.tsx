import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Lesson } from "../api";
import {
	blockGeom,
	dayKey,
	formatDayHeader,
	formatTime,
	HOUR_HEIGHT,
	layoutLanes,
	lessonsOnDay,
	movedRange,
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

/** Live state of a right-button move-drag on a lesson block. */
interface Move {
	id: number;
	/** Target day key; null when the pointer is outside the visible day columns. */
	dayKey: string | null;
	/** Snapped target start on the target day, minutes from midnight. */
	startMin: number;
	/** Lesson duration, for the ghost height. */
	durationMs: number;
}

/**
 * The week/day time grid (R-130): hour rows, lesson blocks positioned by time and split into
 * lanes when they overlap, a red "now" line on today. Click (or tap) on an empty slot creates
 * a one-hour lesson; dragging with the left mouse button selects a custom range; dragging a
 * block with the RIGHT mouse button moves the lesson (duration preserved, 15-min snap).
 * Touch scrolls the grid (`touch-action: pan-y`), so drag-create is mouse-only.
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
	const moveRef = useRef<{
		id: number;
		start: Date;
		end: Date;
		x0: number;
		y0: number;
		moved: boolean;
	} | null>(null);
	const bodyRef = useRef<HTMLDivElement>(null);
	const scrollRef = useRef<HTMLDivElement>(null);
	const daysKey = useMemo(() => days.map(dayKey).join(","), [days]);

	// Scroll to 8:00 when the shown days change.
	useEffect(() => {
		const el = scrollRef.current;
		if (el) el.scrollTop = 8 * HOUR_HEIGHT - 80;
	}, [daysKey]);

	// Esc aborts a move-drag.
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape" && moveRef.current) {
				moveRef.current = null;
				setMove(null);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	const yOf = (clientY: number) => {
		const body = bodyRef.current;
		return body ? clientY - body.getBoundingClientRect().top : 0;
	};
	const xOf = (clientX: number) => {
		const body = bodyRef.current;
		return body ? clientX - body.getBoundingClientRect().left : 0;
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

	/** Target day + snapped start (minutes from midnight) for a pointer position. */
	const moveTarget = (e: PointerEvent) => {
		const { h, m } = yToTime(yOf(e.clientY));
		const startMin = Math.floor((h * 60 + m) / SNAP_MINUTES) * SNAP_MINUTES;
		return { dayKey: colUnderPointer(e.clientX, e.clientY), startMin };
	};

	const onBlockPointerDown = (l: Lesson) => (e: PointerEvent) => {
		// The block handles its own pointerdown (left click opens details, right drag moves);
		// it must never fall through to the column's create-drag.
		e.stopPropagation();
		// Only the right mouse button moves; the left button keeps opening details on click.
		if (e.pointerType !== "mouse" || e.button !== 2) return;
		if (l.role !== "teacher") return; // students get no move affordance
		e.preventDefault();
		e.stopPropagation();
		const el = e.currentTarget as HTMLElement;
		if (typeof el.setPointerCapture === "function") {
			el.setPointerCapture(e.pointerId);
		}
		const start = new Date(l.start);
		const end = new Date(l.end);
		moveRef.current = {
			id: l.id,
			start,
			end,
			x0: xOf(e.clientX),
			y0: yOf(e.clientY),
			moved: false,
		};
		const t = moveTarget(e);
		setMove({
			id: l.id,
			dayKey: t.dayKey,
			startMin: t.startMin,
			durationMs: end.getTime() - start.getTime(),
		});
	};

	const onBlockPointerMove = (e: PointerEvent) => {
		const m = moveRef.current;
		if (!m) return;
		e.stopPropagation();
		if (
			Math.abs(xOf(e.clientX) - m.x0) > TAP_PX ||
			Math.abs(yOf(e.clientY) - m.y0) > TAP_PX
		) {
			m.moved = true;
		}
		const t = moveTarget(e);
		setMove({
			id: m.id,
			dayKey: t.dayKey,
			startMin: t.startMin,
			durationMs: m.end.getTime() - m.start.getTime(),
		});
	};

	const endMove = (commit: boolean, e: PointerEvent) => {
		const m = moveRef.current;
		if (!m) return;
		e.stopPropagation();
		moveRef.current = null;
		setMove(null);
		if (!commit || !m.moved) return; // a right-click without a drag moves nothing
		const t = moveTarget(e);
		const day = days.find((d) => dayKey(d) === t.dayKey);
		if (!day) return; // dropped outside the visible days — cancel
		const r = movedRange(m.start, m.end, day, t.startMin);
		onMove(m.id, r.start, r.end);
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
		const at = (yy: number) => {
			const { h, m } = yToTime(yy);
			return new Date(
				d.day.getFullYear(),
				d.day.getMonth(),
				d.day.getDate(),
				h,
				m,
			);
		};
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
								// Right-click on an empty slot: the context menu (R-130). Dragging with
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
										class={`cal-block cal-ev-${l.status}`}
										title={
											l.role === "teacher"
												? "Przeciągnij prawym przyciskiem, aby przenieść"
												: undefined
										}
										style={{
											top: `${top}px`,
											height: `${Math.max(24, height)}px`,
											left: `${(lane.lane * 100) / lane.lanes}%`,
											width: `${100 / lane.lanes}%`,
										}}
										onClick={() => onLessonClick(l.id)}
										onPointerDown={onBlockPointerDown(l)}
										onPointerMove={onBlockPointerMove}
										onPointerUp={(e) => endMove(true, e)}
										onPointerCancel={(e) => endMove(false, e)}
										onContextMenu={(e) => {
											// Right-click without a drag: the context menu (the drag-move path
											// suppresses this by moving; a plain click lands here).
											e.preventDefault();
											e.stopPropagation();
											onBlockMenu(l, e.clientX, e.clientY);
										}}
									>
										<span class="cal-block-time">
											{formatTime(new Date(l.start))}–
											{formatTime(new Date(l.end))}
										</span>
										<span class="cal-block-title">{l.title}</span>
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
