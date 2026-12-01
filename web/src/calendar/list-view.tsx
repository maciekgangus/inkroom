import { useMemo } from "preact/hooks";
import type { Lesson } from "../api";
import { STATUS_LABEL } from "./common";
import { dayKey, formatDayHeader, formatTime } from "./grid";

interface Props {
	lessons: Lesson[];
	now: Date;
	onLessonClick: (id: number) => void;
}

/** The list of upcoming lessons (R-104, R-130), grouped by day, soonest first. */
export function ListView({ lessons, now, onLessonClick }: Props) {
	const groups = useMemo(() => {
		const upcoming = lessons
			.filter((l) => new Date(l.end) > now)
			.sort(
				(a, b) => new Date(a.start).getTime() - new Date(b.start).getTime(),
			);
		const byDay = new Map<string, Lesson[]>();
		for (const l of upcoming) {
			const key = dayKey(new Date(l.start));
			const list = byDay.get(key) ?? [];
			list.push(l);
			byDay.set(key, list);
		}
		return [...byDay.entries()];
	}, [lessons, now]);

	return (
		<div class="cal-list">
			{groups.length === 0 && (
				<p class="cal-list-empty muted">Brak nadchodzących zajęć.</p>
			)}
			{groups.map(([key, list]) => (
				<section key={key}>
					<h3 class="cal-list-day">
						{formatDayHeader(new Date(list[0].start))}
					</h3>
					<ul>
						{list.map((l) => (
							<li key={l.id}>
								<button
									type="button"
									class="cal-list-item"
									onClick={() => onLessonClick(l.id)}
								>
									<span class="cal-list-time">
										{formatTime(new Date(l.start))}–
										{formatTime(new Date(l.end))}
									</span>
									<span class="cal-list-title">{l.title}</span>
									<span class="cal-list-meta">
										<span class="cal-list-who">
											{l.role === "teacher"
												? `uczeń: ${l.student}`
												: `prowadzi: ${l.teacher}`}
										</span>
										{l.status !== "scheduled" && (
											<span class={`cal-status cal-ev-${l.status}`}>
												{STATUS_LABEL[l.status]}
											</span>
										)}
										{l.boardId && <span class="cal-list-board">Tablica</span>}
									</span>
								</button>
							</li>
						))}
					</ul>
				</section>
			))}
		</div>
	);
}
