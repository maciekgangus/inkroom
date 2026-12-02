import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Lesson } from "./api";
import { dayLabel, UpcomingLessons, upcoming } from "./upcoming-lessons";

const NOW = new Date(2026, 11, 2, 15, 30); // Wednesday 2 Dec 2026, 15:30 local

function lesson(
	id: number,
	start: Date,
	minutes = 60,
	extra: Partial<Lesson> = {},
): Lesson {
	return {
		id,
		title: `Zajęcia ${id}`,
		start: start.toISOString(),
		end: new Date(+start + minutes * 60_000).toISOString(),
		status: "scheduled",
		teacher: "ola",
		student: "kuba",
		role: "teacher",
		note: "",
		homework: "",
		...extra,
	};
}

const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m);

describe("upcoming (R-139)", () => {
	test("keeps the next scheduled lessons, the one going on now first", () => {
		const list = [
			lesson(5, at(9, 10)),
			lesson(1, at(2, 15)), // 15:00–16:00, going on now
			lesson(2, at(2, 14)), // ended 15:00
			lesson(3, at(3, 9), 60, { status: "cancelled" }),
			lesson(4, at(3, 17)),
			lesson(6, at(4, 8)),
			lesson(7, at(5, 8), 60, { status: "done" }),
		];
		expect(upcoming(list, NOW).map((l) => l.id)).toEqual([1, 4, 6]);
		expect(upcoming(list, NOW, 5).map((l) => l.id)).toEqual([1, 4, 6, 5]);
	});
});

describe("dayLabel (R-139)", () => {
	test("says today and tomorrow in words, other days by date", () => {
		expect(dayLabel(at(2, 18), NOW)).toBe("Dziś");
		expect(dayLabel(at(3, 0, 15), NOW)).toBe("Jutro");
		expect(dayLabel(at(7, 9), NOW)).toMatch(/^pon\.? 7 gru/);
	});
});

describe("UpcomingLessons (R-139)", () => {
	const root = document.createElement("div");
	let navigate: ReturnType<typeof vi.fn<(to: string) => void>>;
	let lessons: Lesson[];
	let fetchMock: ReturnType<typeof vi.fn>;

	const json = (body: unknown, status = 200) =>
		new Response(JSON.stringify(body), {
			status,
			headers: { "Content-Type": "application/json" },
		});
	const show = async () => {
		await act(async () => {
			render(<UpcomingLessons navigate={navigate} now={() => NOW} />, root);
		});
		// Let the calendar answer arrive and render.
		await vi.waitFor(async () => {
			await act(async () => {});
			if (lessons.some((l) => l.status === "scheduled"))
				expect(root.querySelector(".upcoming")).not.toBeNull();
		});
	};
	const button = (text: string) =>
		[...root.querySelectorAll("button")].find((b) =>
			b.textContent?.includes(text),
		);

	beforeEach(() => {
		navigate = vi.fn<(to: string) => void>();
		lessons = [];
		fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
			if (url.startsWith("/api/calendar?"))
				return json({ lessons, unavailable: [], requests: [] });
			if (url === "/api/lessons/4/board" && init?.method === "POST")
				return json(lesson(4, at(3, 17), 60, { boardId: "fresh" }));
			return json({ error: "unmocked" }, 404);
		});
		vi.stubGlobal("fetch", fetchMock);
	});
	afterEach(() => {
		render(null, root);
		vi.unstubAllGlobals();
	});

	test("asks for the next two weeks and lists the lessons with the other person", async () => {
		lessons = [
			lesson(1, at(2, 15), 60, { boardId: "b1" }),
			lesson(4, at(3, 17)),
		];
		await show();
		const url = String(fetchMock.mock.calls[0][0]);
		const params = new URL(url, "http://x").searchParams;
		const from = new Date(params.get("from") ?? "");
		const to = new Date(params.get("to") ?? "");
		expect(+from).toBeLessThanOrEqual(+NOW);
		expect(+to - +NOW).toBeGreaterThanOrEqual(14 * 24 * 3600_000);
		const rows = root.querySelectorAll(".upcoming-item");
		expect(rows).toHaveLength(2);
		expect(rows[0].textContent).toContain("Teraz");
		expect(rows[0].textContent).toContain("Zajęcia 1");
		expect(rows[0].textContent).toContain("kuba");
		expect(rows[1].textContent).toContain("Jutro");
		expect(rows[1].textContent).toContain("17:00");
	});

	test("opens the lesson's board, or makes one first", async () => {
		lessons = [
			lesson(1, at(2, 15), 60, { boardId: "b1" }),
			lesson(4, at(3, 17)),
		];
		await show();
		await act(async () => button("Otwórz tablicę")?.click());
		expect(navigate).toHaveBeenCalledWith("/b/b1");
		await act(async () => {
			button("Załóż tablicę")?.click();
			await new Promise((r) => setTimeout(r, 20));
		});
		expect(navigate).toHaveBeenLastCalledWith("/b/fresh");
	});

	test("links to the calendar", async () => {
		lessons = [lesson(4, at(3, 17))];
		await show();
		await act(async () => button("Kalendarz")?.click());
		expect(navigate).toHaveBeenCalledWith("/calendar");
	});

	test("shows nothing without upcoming lessons or when the calendar fails", async () => {
		await show();
		expect(root.querySelector(".upcoming")).toBeNull();
		fetchMock.mockImplementation(async () => json({ error: "x" }, 500));
		render(null, root);
		await show();
		expect(root.querySelector(".upcoming")).toBeNull();
	});
});
