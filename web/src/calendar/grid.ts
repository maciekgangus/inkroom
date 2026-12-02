/**
 * Pure calendar-grid logic for the lesson calendar (R-136): week/month math, overlap and lane
 * layout for time blocks, pixel mapping of the day grid, Polish labels. No DOM, no Preact —
 * everything here is unit-tested in grid.test.ts. All dates are local wall-clock times; the
 * server stores UTC seconds and sends ISO strings (ADR 0025).
 */

export const DAY_MS = 24 * 60 * 60 * 1000;
/** Height of one hour row in the week/day grid, in px (48px rows keep stylus targets big). */
export const HOUR_HEIGHT = 48;
/** Drag-created lessons snap to this many minutes. */
export const SNAP_MINUTES = 15;

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Monday 00:00 of the week containing `d` (weeks start on Monday, like the pl-PL calendar). */
export function weekStart(d: Date): Date {
	const r = new Date(d.getFullYear(), d.getMonth(), d.getDate());
	const dow = (r.getDay() + 6) % 7; // Monday = 0 … Sunday = 6
	r.setDate(r.getDate() - dow);
	return r;
}

export function addDays(d: Date, n: number): Date {
	const r = new Date(d);
	r.setDate(r.getDate() + n);
	return r;
}

/** Like addDays, but for months; the day is clamped (Jan 31 + 1 month = Feb 28). */
export function addMonths(d: Date, n: number): Date {
	const day = d.getDate();
	const r = new Date(d.getFullYear(), d.getMonth() + n, 1);
	const last = new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate();
	r.setDate(Math.min(day, last));
	return r;
}

export function sameDay(a: Date, b: Date): boolean {
	return dayKey(a) === dayKey(b);
}

/** Local `YYYY-MM-DD` key of a date. */
export function dayKey(d: Date): string {
	return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * Six weeks (6 × 7) covering the month of `d`, weeks starting on Monday. Days of the
 * neighbouring months are included, the view greys them out.
 */
export function monthMatrix(d: Date): Date[][] {
	const first = new Date(d.getFullYear(), d.getMonth(), 1);
	const start = weekStart(first);
	const weeks: Date[][] = [];
	for (let w = 0; w < 6; w++) {
		const row: Date[] = [];
		for (let i = 0; i < 7; i++) row.push(addDays(start, w * 7 + i));
		weeks.push(row);
	}
	return weeks;
}

/** Strict interval overlap: `[aStart, aEnd)` ∩ `[bStart, bEnd)` — touching ends do not overlap. */
export function overlaps(
	aStart: Date,
	aEnd: Date,
	bStart: Date,
	bEnd: Date,
): boolean {
	return aStart < bEnd && bStart < aEnd;
}

export interface Timed {
	start: string;
	end: string;
}

/** Items that touch the local day `day` (a lesson spanning midnight counts on both), sorted by start. */
export function lessonsOnDay<T extends Timed>(lessons: T[], day: Date): T[] {
	const start = new Date(day.getFullYear(), day.getMonth(), day.getDate());
	const end = addDays(start, 1);
	return lessons
		.filter((l) => {
			const s = new Date(l.start);
			const e = new Date(l.end);
			return overlaps(s, e, start, end);
		})
		.sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
}

/**
 * Assigns overlapping time blocks to lanes inside their day column (like Apple Calendar splits
 * overlapping events). Returns `Map<id, { lane, lanes }>`; `lanes` is the number of lanes the
 * whole cluster needs, so each block can be sized `100 / lanes` % wide.
 */
export function layoutLanes<T extends Timed & { id: number }>(
	items: T[],
): Map<number, { lane: number; lanes: number }> {
	const sorted = [...items].sort(
		(a, b) => new Date(a.start).getTime() - new Date(b.start).getTime(),
	);
	const laneEnds: number[] = [];
	const result = new Map<number, { lane: number; lanes: number }>();
	for (const item of sorted) {
		const s = new Date(item.start).getTime();
		const e = new Date(item.end).getTime();
		let lane = laneEnds.findIndex((end) => end <= s);
		if (lane === -1) {
			lane = laneEnds.length;
			laneEnds.push(e);
		} else {
			laneEnds[lane] = e;
		}
		result.set(item.id, { lane, lanes: 0 });
	}
	const lanes = Math.max(1, laneEnds.length);
	for (const v of result.values()) v.lanes = lanes;
	return result;
}

/** Floors a time to a whole `step`-minute boundary (drag start snaps down). */
export function snapDown(d: Date, step = SNAP_MINUTES): Date {
	const r = new Date(d);
	r.setMinutes(Math.floor(r.getMinutes() / step) * step, 0, 0);
	return r;
}

/**
 * `day` with the time of day set to `minutesFromMidnight` (clamped to 00:00–23:59, seconds
 * zeroed) — used when a lesson is moved to another day keeping its time of day.
 */
export function applyTimeToDay(day: Date, minutesFromMidnight: number): Date {
	const r = new Date(day.getFullYear(), day.getMonth(), day.getDate());
	const mins = Math.max(
		0,
		Math.min(24 * 60 - 1, Math.round(minutesFromMidnight)),
	);
	r.setHours(Math.floor(mins / 60), mins % 60, 0, 0);
	return r;
}

/** Pixel offset of the top of `d`'s hour in the day grid (00:00 = 0). */
export function timeToY(d: Date, hourHeight = HOUR_HEIGHT): number {
	return (d.getHours() + d.getMinutes() / 60) * hourHeight;
}

/** Minutes from midnight at grid offset `y`, clamped to the day (0 to 24 * 60). */
export function minutesAtY(y: number, hourHeight = HOUR_HEIGHT): number {
	return Math.max(0, Math.min(24 * 60, Math.floor((y / hourHeight) * 60)));
}

/** Rounds minutes to the nearest `step` (a moved or resized lesson snaps to the closest slot). */
export function roundMinutes(min: number, step = SNAP_MINUTES): number {
	return Math.round(min / step) * step;
}

/** `day` at `min` minutes from midnight; 24 * 60 is midnight of the next day. */
export function atMinutes(day: Date, min: number): Date {
	return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, min);
}

/** Inverse of timeToY: pixel offset → `{ h, m }` hour of the day. */
export function yToTime(
	y: number,
	hourHeight = HOUR_HEIGHT,
): { h: number; m: number } {
	const total = Math.max(0, Math.floor((y / hourHeight) * 60));
	return { h: Math.floor(total / 60) % 24, m: total % 60 };
}

/** „listopad 2026” — Polish month title, nominative with the year. */
export function formatMonthTitle(d: Date): string {
	return new Intl.DateTimeFormat("pl-PL", {
		month: "long",
		year: "numeric",
	}).format(d);
}

/** Short weekday names, Monday first: pon, wt, śr, … */
export function weekdayNames(): string[] {
	// 2026-11-02 is a Monday. pl-PL "short" comes with a trailing dot ("pon.") — drop it.
	return Array.from({ length: 7 }, (_, i) =>
		new Intl.DateTimeFormat("pl-PL", { weekday: "short" })
			.format(new Date(2026, 10, 2 + i))
			.replace(/\.$/, ""),
	);
}

/** "14:30" — local wall-clock time, 24 h. */
export function formatTime(d: Date): string {
	return new Intl.DateTimeFormat("pl-PL", {
		hour: "2-digit",
		minute: "2-digit",
	}).format(d);
}

/** "śr 4 lis" — weekday, day and short month, for the day headers of the grids. */
export function formatDayHeader(d: Date): string {
	const wd = new Intl.DateTimeFormat("pl-PL", { weekday: "short" })
		.format(d)
		.replace(/\.$/, "");
	const rest = new Intl.DateTimeFormat("pl-PL", {
		day: "numeric",
		month: "short",
	}).format(d);
	return `${wd} ${rest}`;
}

/** "czw 5 lis, 14:30–15:30" — the full time range of a lesson. */
export function formatLessonRange(l: Timed): string {
	const s = new Date(l.start);
	const e = new Date(l.end);
	return `${formatDayHeader(s)}, ${formatTime(s)}–${formatTime(e)}`;
}

/**
 * Pixel geometry of a lesson block inside the column of `day`: lessons spanning midnight are
 * clipped to the day (00:00–24:00 of that day).
 */
export function blockGeom(
	l: Timed,
	day: Date,
	hourHeight = HOUR_HEIGHT,
): { top: number; height: number } {
	const s = new Date(l.start);
	const e = new Date(l.end);
	const minOf = (d: Date) => d.getHours() * 60 + d.getMinutes();
	const m0 = sameDay(s, day) ? minOf(s) : 0;
	const m1 = sameDay(e, day) ? minOf(e) : 24 * 60;
	const top = (m0 / 60) * hourHeight;
	return { top, height: Math.max(0, ((m1 - m0) / 60) * hourHeight) };
}

/**
 * Union of two ranges, clamped to the server's 400-day calendar limit (R-104 API). The calendar
 * always loads the visible range plus the 90-day "upcoming" window, so the list and the
 * unavailability section have their data in every view.
 */
export function unionRange(
	a: { from: Date; to: Date },
	b: { from: Date; to: Date },
): { from: Date; to: Date } {
	const from = new Date(Math.min(a.from.getTime(), b.from.getTime()));
	const to = new Date(Math.max(a.to.getTime(), b.to.getTime()));
	const maxTo = new Date(from.getTime() + 400 * DAY_MS);
	return { from, to: to > maxTo ? maxTo : to };
}

/** The value of a `datetime-local` input for a local date: "2026-11-05T09:05". */
export function toLocalInput(d: Date): string {
	return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** How many lesson colours the stylesheet has (`.cal-c0` to `.cal-c5`). */
const PERSON_COLORS = 6;

/**
 * A stable colour class for the other person of a lesson (R-136): the student for the
 * teacher, the teacher for the student, so each student's lessons share a colour.
 */
export function personColor(l: {
	role: string;
	student: string;
	teacher: string;
}): string {
	const name = (l.role === "teacher" ? l.student : l.teacher).toLowerCase();
	let h = 0;
	for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
	return `cal-c${h % PERSON_COLORS}`;
}
