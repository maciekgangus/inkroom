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
	sameDay,
	weekdayNames,
} from "./grid";

/** A press shorter than this many px is a click, not a drag. */
const TAP_PX = 6;

interface Props {
	cursor: Date;
	lessons: Lesson[];
	today: Date;
	/** Click on an empty day: quick-create a lesson on that day. */
	onDayClick: (day: Date) => void;
	onLessonClick: (id: number) => void;
	/** Move a lesson by dragging its chip with the right mouse button (teacher only). */
	onMove: (id: number, start: Date, end: Date) => void;
	/** Right-click (no drag) on a chip: open the context menu there. */
	onChipMenu: (l: Lesson, x: number, y: number) => void;
	/** Right-click on an empty day: open the context menu there. */
	onDayMenu: (day: Date, x: number, y: number) => void;
}

/**
 * The month grid (R-130): six weeks, event chips per day, today marked red. Left click on an
 * empty day creates a lesson, on a chip opens details; dragging a chip with the RIGHT mouse
 * button moves the lesson to the day under the pointer, keeping its time of day.
 */
export function MonthView({
	cursor,
	lessons,
	today,
	onDayClick,
	onLessonClick,
	onMove,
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
	} | null>(null);
	const sectionRef = useRef<HTMLElement>(null);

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
		// Only the right mouse button moves; the left button keeps opening details on click.
		if (e.pointerType !== "mouse" || e.button !== 2) return;
		if (l.role !== "teacher") return; // students get no move affordance
		e.preventDefault();
		e.stopPropagation();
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
		};
		setMove(p);
	};

	const onChipPointerMove = (e: PointerEvent) => {
		const m = moveRef.current;
		if (!m) return;
		e.stopPropagation();
		const p = posOf(e);
		if (Math.abs(p.x - m.x0) > TAP_PX || Math.abs(p.y - m.y0) > TAP_PX) {
			m.moved = true;
		}
		setMove(p);
	};

	const endMove = (commit: boolean, e: PointerEvent) => {
		const m = moveRef.current;
		if (!m) return;
		e.stopPropagation();
		moveRef.current = null;
		setMove(null);
		if (!commit || !m.moved) return; // a right-click without a drag moves nothing
		const day = dayUnderPointer(e.clientX, e.clientY);
		if (!day) return; // dropped outside the visible days — cancel
		// Same day-of-month target: keep the time of day, preserve the duration.
		const minutes = m.start.getHours() * 60 + m.start.getMinutes();
		const start = applyTimeToDay(day, minutes);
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
									aria-label={`Nowe zajęcie: ${formatDayHeader(day)}`}
									title={`Nowe zajęcie: ${formatDayHeader(day)}`}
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
											class={`cal-ev cal-ev-${l.status}`}
											title={
												l.role === "teacher"
													? "Przeciągnij prawym przyciskiem, aby przenieść"
													: undefined
											}
											onClick={() => onLessonClick(l.id)}
											onPointerDown={onChipPointerDown(l)}
											onPointerMove={onChipPointerMove}
											onPointerUp={(e) => endMove(true, e)}
											onPointerCancel={(e) => endMove(false, e)}
											onContextMenu={(e) => {
												e.preventDefault();
												e.stopPropagation();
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
										<span class="cal-ev-more">
											i {dayLessons.length - 3} więcej
										</span>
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
