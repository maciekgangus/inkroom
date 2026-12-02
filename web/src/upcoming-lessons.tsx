import { useEffect, useRef, useState } from "preact/hooks";
import type { Lesson } from "./api";
import * as api from "./api";
import { addDays, formatDayHeader, formatTime, sameDay } from "./calendar/grid";
import { Icon } from "./icon";

/** How far ahead the panel looks. */
const AHEAD_DAYS = 14;

/** The next `n` scheduled lessons that have not ended, the one going on now first (R-139). */
export function upcoming(lessons: Lesson[], now: Date, n = 3): Lesson[] {
	return lessons
		.filter((l) => l.status === "scheduled" && new Date(l.end) > now)
		.sort((a, b) => +new Date(a.start) - +new Date(b.start))
		.slice(0, n);
}

/** "Dziś", "Jutro" or "pon 7 gru". */
export function dayLabel(d: Date, now: Date): string {
	if (sameDay(d, now)) return "Dziś";
	if (sameDay(d, addDays(now, 1))) return "Jutro";
	return formatDayHeader(d);
}

/**
 * "Najbliższe zajęcia" above the boards (R-139): the next lessons of a teacher with a button to
 * their board, so a lesson starts in one tap. Shows nothing while there are none.
 */
export function UpcomingLessons({
	navigate,
	now = () => new Date(),
}: {
	navigate: (to: string) => void;
	/** The clock, replaceable in tests. */
	now?: () => Date;
}) {
	const [lessons, setLessons] = useState<Lesson[]>([]);
	const [error, setError] = useState("");
	const clock = useRef(now);
	clock.current = now;

	// Load now and whenever the page comes back into view (a tab left open for hours).
	useEffect(() => {
		let alive = true;
		const load = () => {
			const t = clock.current();
			api.getCalendar(addDays(t, -1), addDays(t, AHEAD_DAYS + 1)).then(
				(c) => alive && setLessons(c.lessons),
				() => alive && setLessons([]),
			);
		};
		load();
		const onVisible = () => document.visibilityState === "visible" && load();
		document.addEventListener("visibilitychange", onVisible);
		return () => {
			alive = false;
			document.removeEventListener("visibilitychange", onVisible);
		};
	}, []);

	const t = now();
	const next = upcoming(lessons, t);
	if (next.length === 0) return null;

	const openBoard = async (l: Lesson) => {
		setError("");
		if (l.boardId) {
			navigate(`/b/${l.boardId}`);
			return;
		}
		try {
			const linked = await api.linkLessonBoard(l.id);
			if (linked.boardId) navigate(`/b/${linked.boardId}`);
		} catch (e) {
			setError(api.errorMessage(e));
		}
	};

	return (
		<section class="upcoming" aria-labelledby="upcoming-title">
			<div class="upcoming-head">
				<h2 id="upcoming-title">Najbliższe zajęcia</h2>
				<button
					type="button"
					class="upcoming-calendar"
					onClick={() => navigate("/calendar")}
				>
					<Icon name="calendar" />
					Kalendarz
				</button>
			</div>
			<ul class="upcoming-list">
				{next.map((l) => {
					const start = new Date(l.start);
					const live = start <= t;
					const other = l.role === "teacher" ? l.student : l.teacher;
					return (
						<li key={l.id} class={`upcoming-item${live ? " is-live" : ""}`}>
							<div class="upcoming-when">
								<span class="upcoming-day">
									{live ? "Teraz" : dayLabel(start, t)}
								</span>
								<span class="upcoming-time">
									{formatTime(start)}–{formatTime(new Date(l.end))}
								</span>
							</div>
							<div class="upcoming-what">
								<span class="upcoming-title">{l.title}</span>
								<span class="upcoming-who">{other}</span>
							</div>
							<button
								type="button"
								class={live ? "primary" : ""}
								onClick={() => void openBoard(l)}
							>
								{l.boardId ? "Otwórz tablicę" : "Załóż tablicę"}
							</button>
						</li>
					);
				})}
			</ul>
			{error && (
				<p class="shortcut-error" role="alert">
					{error}
				</p>
			)}
		</section>
	);
}
