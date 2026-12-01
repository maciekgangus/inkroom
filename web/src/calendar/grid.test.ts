import { describe, expect, test } from "vitest";
import {
	addDays,
	addMonths,
	applyTimeToDay,
	blockGeom,
	dayKey,
	formatDayHeader,
	formatLessonRange,
	formatMonthTitle,
	formatTime,
	layoutLanes,
	lessonsOnDay,
	monthMatrix,
	movedRange,
	overlaps,
	sameDay,
	snapDown,
	timeToY,
	toLocalInput,
	unionRange,
	weekdayNames,
	weekStart,
	yToTime,
} from "./grid";

/** Local ISO string, so tests do not depend on the machine timezone. */
const localIso = (y: number, m: number, d: number, h = 0, min = 0) =>
	new Date(y, m, d, h, min).toISOString();

describe("weekStart (R-130)", () => {
	test("Wednesday belongs to the Monday of the same week, at 00:00", () => {
		const monday = weekStart(new Date(2026, 10, 4)); // 2026-11-04 is a Wednesday
		expect(monday.getDay()).toBe(1);
		expect(sameDay(monday, new Date(2026, 10, 2))).toBe(true);
		expect(monday.getHours()).toBe(0);
	});
	test("Sunday belongs to the Monday six days earlier", () => {
		expect(
			sameDay(weekStart(new Date(2026, 10, 8)), new Date(2026, 10, 2)),
		).toBe(true);
	});
	test("Monday is its own week start", () => {
		expect(
			sameDay(weekStart(new Date(2026, 10, 2)), new Date(2026, 10, 2)),
		).toBe(true);
	});
});

describe("addDays / addMonths (R-130)", () => {
	test("addDays crosses month boundaries", () => {
		expect(
			sameDay(addDays(new Date(2026, 10, 30), 1), new Date(2026, 11, 1)),
		).toBe(true);
	});
	test("addMonths clamps the day (Jan 31 + 1 month = Feb 28)", () => {
		expect(
			sameDay(addMonths(new Date(2026, 0, 31), 1), new Date(2026, 1, 28)),
		).toBe(true);
	});
});

describe("monthMatrix (R-130)", () => {
	test("November 2026 starts on Monday 2026-10-26 (Nov 1 is a Sunday) and has 6 rows", () => {
		const m = monthMatrix(new Date(2026, 10, 15));
		expect(m.length).toBe(6);
		expect(m.every((week) => week.length === 7)).toBe(true);
		expect(sameDay(m[0][0], new Date(2026, 9, 26))).toBe(true);
		expect(sameDay(m[5][6], new Date(2026, 11, 6))).toBe(true);
	});
	test("every day of the month is in the matrix exactly once", () => {
		const m = monthMatrix(new Date(2026, 1, 10)); // February 2026
		const keys = m.flat().map(dayKey);
		expect(new Set(keys).size).toBe(42);
		expect(keys.filter((k) => k.startsWith("2026-02")).length).toBe(28);
	});
});

describe("dayKey / sameDay (R-130)", () => {
	test("dayKey is the local YYYY-MM-DD", () => {
		expect(dayKey(new Date(2026, 10, 5, 23, 59))).toBe("2026-11-05");
	});
	test("sameDay ignores the time", () => {
		expect(sameDay(new Date(2026, 10, 5, 1), new Date(2026, 10, 5, 23))).toBe(
			true,
		);
		expect(sameDay(new Date(2026, 10, 5), new Date(2026, 10, 6))).toBe(false);
	});
});

describe("overlaps (R-130)", () => {
	test("strict overlap: touching intervals do not overlap (like the server conflict check)", () => {
		const a = [new Date(2026, 10, 5, 10), new Date(2026, 10, 5, 11)];
		const b = [new Date(2026, 10, 5, 11), new Date(2026, 10, 5, 12)];
		expect(overlaps(a[0], a[1], b[0], b[1])).toBe(false);
		const c = [new Date(2026, 10, 5, 10, 30), new Date(2026, 10, 5, 12)];
		expect(overlaps(a[0], a[1], c[0], c[1])).toBe(true);
		expect(overlaps(c[0], c[1], a[0], a[1])).toBe(true);
	});
});

describe("lessonsOnDay (R-130)", () => {
	const lessons = [
		{ id: 1, start: localIso(2026, 10, 5, 10), end: localIso(2026, 10, 5, 11) },
		{ id: 2, start: localIso(2026, 10, 5, 23), end: localIso(2026, 10, 6, 1) },
		{ id: 3, start: localIso(2026, 10, 6, 9), end: localIso(2026, 10, 6, 10) },
		{ id: 4, start: localIso(2026, 10, 7, 9), end: localIso(2026, 10, 7, 10) },
	];
	test("a lesson counts on every day it touches, sorted by start", () => {
		expect(
			lessonsOnDay(lessons, new Date(2026, 10, 5)).map((l) => l.id),
		).toEqual([1, 2]);
		expect(
			lessonsOnDay(lessons, new Date(2026, 10, 6)).map((l) => l.id),
		).toEqual([2, 3]);
		expect(lessonsOnDay(lessons, new Date(2026, 10, 8))).toEqual([]);
	});
});

describe("layoutLanes (R-130)", () => {
	const item = (id: number, sh: number, eh: number) => ({
		id,
		start: localIso(2026, 10, 5, sh),
		end: localIso(2026, 10, 5, eh),
	});
	test("non-overlapping lessons get one lane", () => {
		const lanes = layoutLanes([item(1, 9, 10), item(2, 10, 11)]);
		expect(lanes.get(1)).toEqual({ lane: 0, lanes: 1 });
		expect(lanes.get(2)).toEqual({ lane: 0, lanes: 1 });
	});
	test("overlapping lessons share the block and split into lanes", () => {
		const lanes = layoutLanes([
			item(1, 9, 11),
			item(2, 10, 12),
			item(3, 9, 10),
		]);
		expect(lanes.get(1)?.lanes).toBe(2);
		expect(lanes.get(2)?.lanes).toBe(2);
		expect(lanes.get(1)?.lane).not.toBe(lanes.get(2)?.lane);
		// 9–10 overlaps 9–11, so it cannot share lane 0; it takes the lane freed at 10:00.
		expect(lanes.get(3)?.lane).toBe(lanes.get(2)?.lane);
	});
	test("three mutually overlapping lessons need three lanes", () => {
		const lanes = layoutLanes([
			item(1, 9, 12),
			item(2, 9, 12),
			item(3, 10, 11),
		]);
		expect(lanes.get(3)?.lanes).toBe(3);
	});
});

describe("snapDown / timeToY / yToTime (R-130)", () => {
	test("snapDown floors to the step in minutes", () => {
		expect(snapDown(new Date(2026, 10, 5, 10, 7), 15).getMinutes()).toBe(0);
		expect(snapDown(new Date(2026, 10, 5, 10, 59), 15).getMinutes()).toBe(45);
	});
	test("yToTime and timeToY are inverse for whole hours", () => {
		const hourHeight = 48;
		expect(yToTime(0, hourHeight)).toEqual({ h: 0, m: 0 });
		expect(yToTime(2 * hourHeight, hourHeight)).toEqual({ h: 2, m: 0 });
		expect(timeToY(new Date(2026, 10, 5, 2, 0), hourHeight)).toBe(
			2 * hourHeight,
		);
		expect(timeToY(new Date(2026, 10, 5, 0, 30), hourHeight)).toBe(
			hourHeight / 2,
		);
	});
});

describe("applyTimeToDay / movedRange (R-130 follow-up: move by right-drag)", () => {
	test("applyTimeToDay keeps the calendar day and sets the time of day", () => {
		const d = applyTimeToDay(new Date(2026, 10, 5, 18, 45), 9 * 60 + 30);
		expect(sameDay(d, new Date(2026, 10, 5))).toBe(true);
		expect(d.getHours()).toBe(9);
		expect(d.getMinutes()).toBe(30);
		expect(d.getSeconds()).toBe(0);
	});
	test("applyTimeToDay clamps to the last minute of the day", () => {
		const d = applyTimeToDay(new Date(2026, 10, 5), 25 * 60);
		expect(d.getHours()).toBe(23);
		expect(d.getMinutes()).toBe(59);
		expect(sameDay(d, new Date(2026, 10, 5))).toBe(true);
	});
	test("movedRange snaps the target start down to 15 min and preserves the duration", () => {
		const r = movedRange(
			new Date(2026, 10, 5, 10, 0),
			new Date(2026, 10, 5, 11, 30),
			new Date(2026, 10, 7, 8, 20),
			14 * 60 + 37,
		);
		expect(sameDay(r.start, new Date(2026, 10, 7))).toBe(true);
		expect(r.start.getHours()).toBe(14);
		expect(r.start.getMinutes()).toBe(30);
		expect(r.end.getTime() - r.start.getTime()).toBe(90 * 60000);
	});
	test("movedRange keeps the duration across midnight", () => {
		const r = movedRange(
			new Date(2026, 10, 5, 23, 0),
			new Date(2026, 10, 6, 1, 0),
			new Date(2026, 10, 9),
			23 * 60 + 45,
		);
		expect(r.start.getHours()).toBe(23);
		expect(r.start.getMinutes()).toBe(45);
		expect(sameDay(r.end, new Date(2026, 10, 10))).toBe(true);
		expect(r.end.getHours()).toBe(1);
		expect(r.end.getMinutes()).toBe(45);
	});
	test("movedRange honors a custom snap step", () => {
		const r = movedRange(
			new Date(2026, 10, 5, 10, 0),
			new Date(2026, 10, 5, 10, 30),
			new Date(2026, 10, 6),
			10 * 60 + 20,
			30,
		);
		expect(r.start.getHours()).toBe(10);
		expect(r.start.getMinutes()).toBe(0);
		expect(r.end.getTime() - r.start.getTime()).toBe(30 * 60000);
	});
});

describe("labels (R-130)", () => {
	test("month title in Polish, lowercase nominative with year", () => {
		expect(formatMonthTitle(new Date(2026, 10, 15))).toBe("listopad 2026");
	});
	test("weekday names start on Monday", () => {
		const names = weekdayNames();
		expect(names.length).toBe(7);
		expect(names[0]).toBe("pon");
	});
	test("formatTime is 24h HH:MM", () => {
		expect(formatTime(new Date(2026, 10, 5, 9, 5))).toBe("09:05");
		expect(formatTime(new Date(2026, 10, 5, 14, 30))).toBe("14:30");
	});
	test("formatDayHeader is weekday + day + short month", () => {
		expect(formatDayHeader(new Date(2026, 10, 4))).toBe("śr 4 lis"); // Wednesday
	});
	test("formatLessonRange joins day and times", () => {
		expect(
			formatLessonRange({
				start: localIso(2026, 10, 5, 14, 30),
				end: localIso(2026, 10, 5, 15, 30),
			}),
		).toBe("czw 5 lis, 14:30–15:30");
	});
	test("toLocalInput is the datetime-local value", () => {
		expect(toLocalInput(new Date(2026, 10, 5, 9, 5))).toBe("2026-11-05T09:05");
	});
});

describe("unionRange (R-130)", () => {
	test("merges overlapping and disjoint ranges", () => {
		const u = unionRange(
			{ from: new Date(2026, 10, 1), to: new Date(2026, 10, 30) },
			{ from: new Date(2026, 11, 5), to: new Date(2027, 1, 20) },
		);
		expect(u.from).toEqual(new Date(2026, 10, 1));
		expect(u.to).toEqual(new Date(2027, 1, 20));
	});
	test("clamps to the 400-day server limit", () => {
		const u = unionRange(
			{ from: new Date(2026, 0, 1), to: new Date(2026, 0, 31) },
			{ from: new Date(2027, 0, 1), to: new Date(2027, 5, 1) },
		);
		expect(u.to.getTime() - u.from.getTime()).toBeLessThanOrEqual(
			400 * 24 * 3600 * 1000,
		);
	});
});

describe("blockGeom (R-130)", () => {
	test("a lesson inside the day maps to its hours", () => {
		const g = blockGeom(
			{ start: localIso(2026, 10, 5, 10), end: localIso(2026, 10, 5, 11) },
			new Date(2026, 10, 5),
		);
		expect(g.top).toBe(10 * 48);
		expect(g.height).toBe(48);
	});
	test("a lesson spanning midnight is clipped to each day", () => {
		const l = {
			start: localIso(2026, 10, 5, 23),
			end: localIso(2026, 10, 6, 1),
		};
		const first = blockGeom(l, new Date(2026, 10, 5));
		expect(first.top).toBe(23 * 48);
		expect(first.height).toBe(48);
		const second = blockGeom(l, new Date(2026, 10, 6));
		expect(second.top).toBe(0);
		expect(second.height).toBe(48);
	});
});
