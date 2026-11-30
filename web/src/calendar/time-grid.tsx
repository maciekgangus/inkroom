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
	/** Create a lesson on the given range (click or drag on an empty slot). */
	onCreate: (start: Date, end: Date) => void;
	onLessonClick: (id: number) => void;
}

interface Down {
	day: Date;
	/** Where the pointer went down. */
	y0: number;
	/** The latest pointer position. */
	y: number;
	moved: boolean;
}

/**
 * The week/day time grid (R-130): hour rows, lesson blocks positioned by time and split into
 * lanes when they overlap, a red "now" line on today. Click (or tap) on an empty slot creates
 * a one-hour lesson; dragging with the mouse selects a custom range. Touch scrolls the grid
 * (`touch-action: pan-y`), so drag-create is mouse-only.
 */
export function TimeGrid({
	days,
	lessons,
	today,
	onCreate,
	onLessonClick,
}: Props) {
	const [drag, setDrag] = useState<{
		dayKey: string;
		y0: number;
		y1: number;
	} | null>(null);
	const down = useRef<Down | null>(null);
	const bodyRef = useRef<HTMLDivElement>(null);
	const scrollRef = useRef<HTMLDivElement>(null);
	const daysKey = useMemo(() => days.map(dayKey).join(","), [days]);

	// Scroll to 8:00 when the shown days change.
	useEffect(() => {
		const el = scrollRef.current;
		if (el) el.scrollTop = 8 * HOUR_HEIGHT - 80;
	}, [daysKey]);

	const yOf = (clientY: number) => {
		const body = bodyRef.current;
		return body ? clientY - body.getBoundingClientRect().top : 0;
	};

	const onPointerDown = (day: Date) => (e: PointerEvent) => {
		if (e.button !== 0 && e.pointerType === "mouse") return;
		const y = yOf(e.clientY);
		down.current = { day, y0: y, y, moved: false };
		if (e.pointerType === "mouse") {
			(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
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
		<div class="cal-time-scroll" ref={scrollRef}>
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
					const now = new Date();
					return (
						<div
							key={key}
							class={`cal-time-col${isToday ? " cal-today" : ""}`}
							onPointerDown={onPointerDown(day)}
							onPointerMove={onPointerMove}
							onPointerUp={finish}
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
							{dayLessons.map((l) => {
								const { top, height } = blockGeom(l, day);
								const lane = lanes.get(l.id) ?? { lane: 0, lanes: 1 };
								return (
									<button
										type="button"
										key={l.id}
										class={`cal-block cal-ev-${l.status}`}
										style={{
											top: `${top}px`,
											height: `${Math.max(18, height)}px`,
											left: `${(lane.lane * 100) / lane.lanes}%`,
											width: `${100 / lane.lanes}%`,
										}}
										onClick={() => onLessonClick(l.id)}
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
