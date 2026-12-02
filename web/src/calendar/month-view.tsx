import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Lesson } from "../api";
import {
	applyTimeToDay,
	dayKey,
	formatDayHeader,
	formatMonthTitle,
	formatTime,
	lessonsOnDay,
	monthMatrix,
	personColor,
	sameDay,
	weekdayNames,
} from "./grid";

/** A press shorter than this many px is a click, not a drag. */
const TAP_PX = 6;
/** How long a finger or pen holds a chip still to lift it (or open its menu; iPad has no right click). */
const LONG_PRESS_MS = 500;

interface Props {
	cursor: Date;
	lessons: Lesson[];
	today: Date;
	/** Click on an empty day: quick-create a lesson on that day. */
	onDayClick: (day: Date) => void;
	onLessonClick: (id: number) => void;
	/** Move a lesson by dragging its chip with the mouse (teacher only). */
	onMove: (id: number, start: Date, end: Date) => void;
	/** "i N więcej": show that day in the day view. */
	onMoreClick: (day: Date) => void;
	/** Right-click (no drag) on a chip: open the context menu there. */
	onChipMenu: (l: Lesson, x: number, y: number) => void;
	/** Right-click on an empty day: open the context menu there. */
	onDayMenu: (day: Date, x: number, y: number) => void;
}

/**
 * The month grid (R-136): six weeks, event chips per day coloured per student, today marked
 * red. Click on an empty day creates a lesson, on a chip opens details; the teacher drags a
 * chip with the mouse to move the lesson to another day, keeping its time of day. Right click
 * opens the lesson menu. A finger or pen holding a chip still lifts it (R-140): then it drags
 * like with the mouse, or, released without moving, opens the menu.
 */
export function MonthView({
	cursor,
	lessons,
	today,
	onDayClick,
	onLessonClick,
	onMove,
	onMoreClick,
	onChipMenu,
	onDayMenu,
}: Props) {
	const weeks = useMemo(() => monthMatrix(cursor), [cursor]);
	const names = weekdayNames();
	const month = cursor.getMonth();
	const days = useMemo(() => weeks.flat(), [weeks]);
	const [move, setMove] = useState<{ x: number; y: number } | null>(null);
	const moveRef = useRef<{
		id: number;
		start: Date;
		end: Date;
		x0: number;
		y0: number;
		moved: boolean;
		/** Lifted by a long press of a finger or pen (R-140). */
		touch?: boolean;
		lesson: Lesson;
	} | null>(null);
	/** The chip a finger or pen lifted, drawn raised. */
	const [lifted, setLifted] = useState<number | null>(null);
	/** The last press on a chip was a finger or pen (Android also sends contextmenu then). */
	const touchPress = useRef(false);
	const sectionRef = useRef<HTMLElement>(null);
	const longPress = useRef<{
		timer: ReturnType<typeof setTimeout>;
		x: number;
		y: number;
	} | null>(null);
	/** The click that ends a drag or a long press must not open the details. */
	const swallowClick = useRef(false);
	const stopLongPress = () => {
		if (longPress.current) clearTimeout(longPress.current.timer);
		longPress.current = null;
	};

	// Esc aborts a move-drag.
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape" && moveRef.current) {
				moveRef.current = null;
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

	// A lifted chip keeps the finger: the page must not scroll under it (R-140).
	useEffect(() => {
		const el = sectionRef.current;
		if (!el) return;
		const onTouchMove = (e: TouchEvent) => {
			if (moveRef.current?.touch) e.preventDefault();
		};
		el.addEventListener("touchmove", onTouchMove, { passive: false });
		return () => el.removeEventListener("touchmove", onTouchMove);
	}, []);

	/** Pointer position relative to the month section (for the ghost). */
	const posOf = (e: PointerEvent) => {
		const rect = sectionRef.current?.getBoundingClientRect();
		return {
			x: rect ? e.clientX - rect.left : e.clientX,
			y: rect ? e.clientY - rect.top : e.clientY,
		};
	};

	/** The day cell under the pointer (hit-test, with a rect fallback for jsdom). */
	const dayUnderPointer = (clientX: number, clientY: number): Date | null => {
		const section = sectionRef.current;
		if (!section) return null;
		let el: Element | null = null;
		if (typeof document.elementFromPoint === "function") {
			el = document.elementFromPoint(clientX, clientY);
		}
		const hit = el?.closest(".cal-day") ?? null;
		if (hit && section.contains(hit)) {
			return (
				days.find((d) => dayKey(d) === hit.getAttribute("data-day")) ?? null
			);
		}
		for (const cell of Array.from(
			section.querySelectorAll<HTMLElement>(".cal-day"),
		)) {
			const r = cell.getBoundingClientRect();
			if (
				clientX >= r.left &&
				clientX < r.right &&
				clientY >= r.top &&
				clientY < r.bottom
			) {
				return days.find((d) => dayKey(d) === cell.dataset.day) ?? null;
			}
		}
		return null;
	};

	const onChipPointerDown = (l: Lesson) => (e: PointerEvent) => {
		// The chip handles its own pointerdown; never let it reach the day cell below.
		e.stopPropagation();
		swallowClick.current = false;
		touchPress.current = e.pointerType !== "mouse";
		if (e.pointerType !== "mouse") {
			// Finger or pen: a tap opens the details; holding still lifts the teacher's chip
			// to drag it (R-140), or opens the menu of a lesson the caller cannot move.
			const { clientX: x, clientY: y } = e;
			const p = posOf(e);
			stopLongPress();
			moveRef.current = null;
			longPress.current = {
				x,
				y,
				timer: setTimeout(() => {
					longPress.current = null;
					swallowClick.current = true;
					if (l.role !== "teacher") {
						onChipMenu(l, x, y);
						return;
					}
					moveRef.current = {
						id: l.id,
						start: new Date(l.start),
						end: new Date(l.end),
						x0: p.x,
						y0: p.y,
						moved: false,
						touch: true,
						lesson: l,
					};
					setLifted(l.id);
					navigator.vibrate?.(10);
				}, LONG_PRESS_MS),
			};
			return;
		}
		// Only the left mouse button of the teacher moves; the right one opens the menu.
		if (e.button !== 0 || l.role !== "teacher") return;
		const el = e.currentTarget as HTMLElement;
		if (typeof el.setPointerCapture === "function") {
			el.setPointerCapture(e.pointerId);
		}
		const p = posOf(e);
		moveRef.current = {
			id: l.id,
			start: new Date(l.start),
			end: new Date(l.end),
			x0: p.x,
			y0: p.y,
			moved: false,
			lesson: l,
		};
	};

	const onChipPointerMove = (e: PointerEvent) => {
		const lp = longPress.current;
		if (
			lp &&
			(Math.abs(e.clientX - lp.x) > TAP_PX ||
				Math.abs(e.clientY - lp.y) > TAP_PX)
		) {
			stopLongPress(); // the finger scrolls
		}
		const m = moveRef.current;
		if (!m) return;
		e.stopPropagation();
		const p = posOf(e);
		if (Math.abs(p.x - m.x0) > TAP_PX || Math.abs(p.y - m.y0) > TAP_PX) {
			m.moved = true;
		}
		if (m.moved) setMove(p);
	};

	const endMove = (commit: boolean, e: PointerEvent) => {
		stopLongPress();
		const m = moveRef.current;
		if (!m) return;
		e.stopPropagation();
		moveRef.current = null;
		setMove(null);
		setLifted(null);
		if (!m.moved) {
			// Lifted and let go in place: the long press opens the lesson menu.
			if (m.touch && commit) onChipMenu(m.lesson, e.clientX, e.clientY);
			return; // a plain click: the click handler opens the details
		}
		swallowClick.current = true;
		if (!commit) return;
		const day = dayUnderPointer(e.clientX, e.clientY);
		if (!day) return; // dropped outside the visible days — cancel
		// Same day-of-month target: keep the time of day, preserve the duration.
		const minutes = m.start.getHours() * 60 + m.start.getMinutes();
		const start = applyTimeToDay(day, minutes);
		if (start.getTime() === m.start.getTime()) return; // dropped on its own day
		onMove(
			m.id,
			start,
			new Date(start.getTime() + (m.end.getTime() - m.start.getTime())),
		);
	};

	return (
		<section
			class="cal-month"
			ref={sectionRef}
			style={{ position: "relative" }}
			aria-label={`Miesiąc ${formatMonthTitle(cursor)}`}
			onContextMenu={(e) => e.preventDefault()}
		>
			{move && (
				<div
					class="cal-drag"
					style={{
						left: `${move.x}px`,
						top: `${move.y}px`,
						width: "120px",
						height: "22px",
						transform: "translate(-50%, -50%)",
					}}
				/>
			)}
			<div class="cal-month-head">
				{names.map((n) => (
					<div class="cal-dow" key={n}>
						{n}
					</div>
				))}
			</div>
			{weeks.map((week) => (
				<div class="cal-month-week" key={dayKey(week[0])}>
					{week.map((day) => {
						const inMonth = day.getMonth() === month;
						const isToday = sameDay(day, today);
						const dayLessons = lessonsOnDay(lessons, day);
						return (
							<div
								class={`cal-day${inMonth ? "" : " cal-out"}${isToday ? " cal-today" : ""}`}
								key={dayKey(day)}
								data-day={dayKey(day)}
							>
								<button
									type="button"
									class="cal-day-bg"
									aria-label={`Nowe zajęcia: ${formatDayHeader(day)}`}
									title={`Nowe zajęcia: ${formatDayHeader(day)}`}
									onClick={() => onDayClick(day)}
									onContextMenu={(e) => {
										e.preventDefault();
										onDayMenu(day, e.clientX, e.clientY);
									}}
								/>
								<span class={`cal-day-num${isToday ? " cal-today-num" : ""}`}>
									{day.getDate()}
								</span>
								<div class="cal-day-events">
									{dayLessons.slice(0, 3).map((l) => (
										<button
											type="button"
											key={l.id}
											class={`cal-ev cal-ev-${l.status} ${personColor(l)}${lifted === l.id ? " is-lifted" : ""}`}
											title={
												l.role === "teacher"
													? "Przeciągnij na inny dzień, aby przenieść"
													: undefined
											}
											onClick={() => {
												if (swallowClick.current) {
													swallowClick.current = false;
													return;
												}
												onLessonClick(l.id);
											}}
											onPointerDown={onChipPointerDown(l)}
											onPointerMove={onChipPointerMove}
											onPointerUp={(e) => endMove(true, e)}
											onPointerCancel={(e) => endMove(false, e)}
											onContextMenu={(e) => {
												e.preventDefault();
												e.stopPropagation();
												// A finger's long press is handled above (Android sends this too).
												if (touchPress.current) return;
												onChipMenu(l, e.clientX, e.clientY);
											}}
										>
											<span class="cal-ev-time">
												{formatTime(new Date(l.start))}
											</span>{" "}
											<span class="cal-ev-title">{l.title}</span>
										</button>
									))}
									{dayLessons.length > 3 && (
										<button
											type="button"
											class="cal-ev-more"
											onClick={() => onMoreClick(day)}
										>
											i {dayLessons.length - 3} więcej
										</button>
									)}
								</div>
							</div>
						);
					})}
				</div>
			))}
		</section>
	);
}
