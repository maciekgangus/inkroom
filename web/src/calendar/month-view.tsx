import { useMemo } from "preact/hooks";
import type { Lesson } from "../api";
import {
	dayKey,
	formatDayHeader,
	formatTime,
	lessonsOnDay,
	monthMatrix,
	sameDay,
	weekdayNames,
} from "./grid";

interface Props {
	cursor: Date;
	lessons: Lesson[];
	today: Date;
	/** Click on an empty day: quick-create a lesson on that day. */
	onDayClick: (day: Date) => void;
	onLessonClick: (id: number) => void;
}

/** The month grid (R-130): six weeks, event chips per day, today marked red. */
export function MonthView({
	cursor,
	lessons,
	today,
	onDayClick,
	onLessonClick,
}: Props) {
	const weeks = useMemo(() => monthMatrix(cursor), [cursor]);
	const names = weekdayNames();
	const month = cursor.getMonth();
	return (
		<section
			class="cal-month"
			aria-label={`Miesiąc ${formatDayHeader(cursor)}`}
		>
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
							>
								<button
									type="button"
									class="cal-day-bg"
									aria-label={`Nowe zajęcie: ${formatDayHeader(day)}`}
									title={`Nowe zajęcie: ${formatDayHeader(day)}`}
									onClick={() => onDayClick(day)}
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
											onClick={() => onLessonClick(l.id)}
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
