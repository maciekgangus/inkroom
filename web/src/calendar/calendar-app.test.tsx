import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Lesson } from "../api";
import * as api from "../api";
import { CalendarApp } from "./calendar-app";

vi.mock("../api", () => ({
	getCalendar: vi.fn(),
	listContacts: vi.fn(),
	createLesson: vi.fn(),
	createSeries: vi.fn(),
	updateLesson: vi.fn(),
	deleteLesson: vi.fn(),
	linkLessonBoard: vi.fn(),
	requestMove: vi.fn(),
	answerRequest: vi.fn(),
	addUnavailable: vi.fn(),
	deleteUnavailable: vi.fn(),
	addContact: vi.fn(),
	errorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

const at = (d: Date) => d.toISOString();

const todayAt = (h: number, m = 0) => {
	const d = new Date();
	d.setHours(h, m, 0, 0);
	return d;
};

const lesson: Lesson = {
	id: 7,
	title: "Matematyka",
	start: at(todayAt(10)),
	end: at(todayAt(11)),
	status: "scheduled",
	teacher: "ania",
	student: "bartek",
	role: "teacher",
	note: "",
	homework: "",
};

const renderPage = async () => {
	const root = document.createElement("div");
	document.body.appendChild(root);
	// Render inside act so the mount effect runs; a macrotask flushes the whole
	// load().catch().finally() chain.
	await act(async () => {
		render(<CalendarApp navigate={vi.fn()} />, root);
		await new Promise((r) => setTimeout(r, 0));
	});
	return root;
};

const click = async (el: Element | null) => {
	expect(el).not.toBeNull();
	await act(async () => {
		(el as HTMLElement).click();
		await new Promise((r) => setTimeout(r, 0));
	});
};

const weekLater = (d: Date) => {
	const r = new Date(d);
	r.setDate(r.getDate() + 7);
	return r;
};

const key = async (k: string, target: EventTarget = window) => {
	await act(async () => {
		target.dispatchEvent(
			new KeyboardEvent("keydown", { key: k, bubbles: true }),
		);
		await new Promise((r) => setTimeout(r, 0));
	});
};

const openChipMenu = async (root: HTMLElement) => {
	const chip = root.querySelector(".cal-ev") as HTMLElement;
	await act(async () => {
		chip.dispatchEvent(
			new MouseEvent("contextmenu", {
				bubbles: true,
				cancelable: true,
				clientX: 9,
				clientY: 9,
			}),
		);
	});
	return root.querySelector(".context-menu") as HTMLElement;
};

beforeEach(() => {
	vi.mocked(api.getCalendar).mockReset();
	vi.mocked(api.getCalendar).mockResolvedValue({
		lessons: [lesson],
		unavailable: [],
		requests: [],
	});
	vi.mocked(api.listContacts).mockReset();
	vi.mocked(api.listContacts).mockResolvedValue({ contacts: [] });
	vi.mocked(api.createLesson).mockReset();
	vi.mocked(api.createLesson).mockResolvedValue(lesson);
	vi.mocked(api.updateLesson).mockReset();
	vi.mocked(api.updateLesson).mockResolvedValue(lesson);
	localStorage.clear();
});

describe("CalendarApp (R-136)", () => {
	test("month view is the default, shows the lesson as a chip and marks today red", async () => {
		const root = await renderPage();
		const chip = root.querySelector(".cal-ev");
		expect(chip?.textContent).toContain("Matematyka");
		expect(chip?.textContent).toContain("10:00");
		expect(root.querySelector(".cal-today-num")?.textContent).toBe(
			String(new Date().getDate()),
		);
		expect(root.querySelector(".calendar-period")?.textContent).toMatch(
			/2026|2025|202\d/,
		);
	});

	test("the list view shows the upcoming lesson", async () => {
		// Tomorrow 10:00 — today's fixture is already over by the evening.
		const s = new Date();
		s.setDate(s.getDate() + 1);
		s.setHours(10, 0, 0, 0);
		const e = new Date(s);
		e.setHours(11, 0, 0, 0);
		vi.mocked(api.getCalendar).mockResolvedValue({
			lessons: [{ ...lesson, start: s.toISOString(), end: e.toISOString() }],
			unavailable: [],
			requests: [],
		});
		const root = await renderPage();
		await click(
			[...root.querySelectorAll(".segmented button")].find(
				(b) => b.textContent === "Lista",
			) ?? null,
		);
		const item = root.querySelector(".cal-list-item");
		expect(item?.textContent).toContain("Matematyka");
		expect(item?.textContent).toContain("uczeń: bartek");
	});

	test("the week view renders the lesson as a time block", async () => {
		const root = await renderPage();
		await click(
			[...root.querySelectorAll(".segmented button")].find(
				(b) => b.textContent === "Tydzień",
			) ?? null,
		);
		const block = root.querySelector(".cal-block");
		expect(block?.textContent).toContain("Matematyka");
		expect(block?.textContent).toContain("10:00");
	});

	test("clicking a day opens the create dialog prefilled with the next full hour", async () => {
		const root = await renderPage();
		await click(root.querySelector(".cal-day.cal-today .cal-day-bg"));
		expect(root.querySelector(".org-dialog-title")?.textContent).toBe(
			"Nowe zajęcia",
		);
		// Fill in the student and submit.
		const student = root.querySelector(
			'input[list="cal-contacts"]',
		) as HTMLInputElement;
		await act(async () => {
			student.value = "bartek";
			student.dispatchEvent(new Event("input", { bubbles: true }));
		});
		const form = root.querySelector(".cal-form") as HTMLFormElement;
		await act(async () => {
			form.dispatchEvent(
				new Event("submit", { bubbles: true, cancelable: true }),
			);
		});
		expect(api.createLesson).toHaveBeenCalledOnce();
		const arg = vi.mocked(api.createLesson).mock.calls[0][0];
		expect(arg.student).toBe("bartek");
		const expectedStart = new Date();
		expectedStart.setMinutes(0, 0, 0);
		expectedStart.setHours(expectedStart.getHours() + 1);
		expect(new Date(arg.start).getTime()).toBe(expectedStart.getTime());
		expect(new Date(arg.end).getTime()).toBe(
			expectedStart.getTime() + 60 * 60000,
		);
	});

	test("clicking a lesson chip opens the details: role pill, board button, no journal, teacher actions", async () => {
		const root = await renderPage();
		await click(root.querySelector(".cal-ev"));
		const dialog = root.querySelector(".org-dialog");
		expect(dialog?.textContent).toContain("Uczeń: bartek");
		expect(dialog?.querySelector(".cal-role-pill")?.textContent).toBe(
			"prowadzący",
		);
		// The board is a button, not a link (R-136).
		expect(dialog?.querySelector("a[href^='/b/']")).toBeNull();
		expect(dialog?.querySelector(".cal-board-btn")).not.toBeNull();
		// The journal (note/homework, R-108) is not in the calendar view (user request 2026-12-01).
		expect(dialog?.textContent).not.toContain("Notatka z lekcji");
		expect(dialog?.textContent).not.toContain("Praca domowa");
		expect(dialog?.textContent).toContain("Prośba o zmianę terminu");
		expect(dialog?.textContent).toContain("Usuń zajęcia");
	});

	test("right-click on a lesson chip opens the context menu (teacher sees delete)", async () => {
		const root = await renderPage();
		const chip = root.querySelector(".cal-ev") as HTMLElement;
		expect(chip).not.toBeNull();
		await act(async () => {
			chip.dispatchEvent(
				new MouseEvent("contextmenu", {
					bubbles: true,
					cancelable: true,
					clientX: 100,
					clientY: 100,
				}),
			);
		});
		const menu = root.querySelector(".context-menu");
		expect(menu).not.toBeNull();
		expect(menu?.textContent).toContain("Szczegóły");
		expect(menu?.textContent).toContain("Usuń zajęcia");
	});

	test("right-click on an empty day opens the context menu with Nowe zajęcia", async () => {
		const root = await renderPage();
		const day = root.querySelector(
			".cal-day:not(.cal-today) .cal-day-bg",
		) as HTMLElement;
		expect(day).not.toBeNull();
		await act(async () => {
			day.dispatchEvent(
				new MouseEvent("contextmenu", {
					bubbles: true,
					cancelable: true,
					clientX: 50,
					clientY: 50,
				}),
			);
		});
		const menu = root.querySelector(".context-menu");
		expect(menu?.textContent).toContain("Nowe zajęcia");
	});
});

describe("CalendarApp (R-136)", () => {
	test("the lesson menu duplicates the lesson to the next week", async () => {
		const root = await renderPage();
		const menu = await openChipMenu(root);
		const dup = [...menu.querySelectorAll("button")].find((b) =>
			b.textContent?.includes("Powiel za tydzień"),
		);
		await click(dup ?? null);
		expect(api.createLesson).toHaveBeenCalledWith({
			title: "Matematyka",
			student: "bartek",
			start: weekLater(todayAt(10)).toISOString(),
			end: weekLater(todayAt(11)).toISOString(),
		});
	});

	test("a student's lesson menu has no duplicate", async () => {
		vi.mocked(api.getCalendar).mockResolvedValue({
			lessons: [{ ...lesson, role: "student" }],
			unavailable: [],
			requests: [],
		});
		const root = await renderPage();
		const menu = await openChipMenu(root);
		expect(menu.textContent).not.toContain("Powiel");
	});

	test("'i N więcej' in a month day opens that day in the day view", async () => {
		const many = [1, 2, 3, 4].map((i) => ({
			...lesson,
			id: i,
			start: at(todayAt(8 + i)),
			end: at(todayAt(8 + i, 30)),
		}));
		vi.mocked(api.getCalendar).mockResolvedValue({
			lessons: many,
			unavailable: [],
			requests: [],
		});
		const root = await renderPage();
		await click(root.querySelector(".cal-day.cal-today .cal-ev-more"));
		expect(root.querySelectorAll(".cal-time-col")).toHaveLength(1);
		expect(root.querySelectorAll(".cal-block")).toHaveLength(4);
	});

	test("keys switch views (m/w/d/l), step periods (arrows) and go back to today (t)", async () => {
		const root = await renderPage();
		const period = () => root.querySelector(".calendar-period")?.textContent;
		const start = period();
		await key("ArrowRight");
		expect(period()).not.toBe(start);
		await key("t");
		expect(period()).toBe(start);
		await key("w");
		expect(root.querySelectorAll(".cal-time-col")).toHaveLength(7);
		await key("d");
		expect(root.querySelectorAll(".cal-time-col")).toHaveLength(1);
		await key("l");
		expect(root.querySelector(".cal-time-col")).toBeNull();
		await key("m");
		expect(root.querySelector(".cal-month")).not.toBeNull();
	});

	test("keys do nothing while typing in a field or with a dialog open", async () => {
		const root = await renderPage();
		await click(root.querySelector(".cal-ev"));
		const input = root.querySelector(".org-dialog input") as HTMLInputElement;
		await key("w", input);
		await key("w");
		expect(root.querySelector(".cal-month")).not.toBeNull();
	});

	test("a slow answer for an older range does not overwrite a newer one", async () => {
		let resolveOld: (v: api.CalendarData) => void = () => {};
		vi.mocked(api.getCalendar)
			.mockImplementationOnce(
				() =>
					new Promise((r) => {
						resolveOld = r;
					}),
			)
			.mockResolvedValue({ lessons: [lesson], unavailable: [], requests: [] });
		const root = await renderPage();
		await key("ArrowRight");
		await key("ArrowLeft");
		await act(async () => {
			resolveOld({ lessons: [], unavailable: [], requests: [] });
			await new Promise((r) => setTimeout(r, 0));
		});
		expect(root.querySelector(".cal-ev")?.textContent).toContain("Matematyka");
	});

	test("dragging a month chip with the left button moves the lesson to that day, same time", async () => {
		const root = await renderPage();
		const chip = root.querySelector(".cal-ev") as HTMLElement;
		const today = new Date();
		const target = new Date(
			today.getFullYear(),
			today.getMonth(),
			today.getDate() + (today.getDate() > 20 ? -2 : 2),
		);
		const key = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, "0")}-${String(target.getDate()).padStart(2, "0")}`;
		document.elementFromPoint = vi.fn(() =>
			root.querySelector(`.cal-day[data-day="${key}"]`),
		);
		const pe = (type: string, x: number) =>
			new PointerEvent(type, {
				bubbles: true,
				cancelable: true,
				pointerId: 1,
				pointerType: "mouse",
				button: 0,
				clientX: x,
				clientY: 10,
			});
		try {
			await act(async () => {
				chip.dispatchEvent(pe("pointerdown", 10));
				chip.dispatchEvent(pe("pointermove", 80));
				chip.dispatchEvent(pe("pointerup", 80));
				chip.dispatchEvent(new MouseEvent("click", { bubbles: true }));
				await new Promise((r) => setTimeout(r, 0));
			});
		} finally {
			// @ts-expect-error jsdom has no elementFromPoint
			delete document.elementFromPoint;
		}
		const s = new Date(target);
		s.setHours(10, 0, 0, 0);
		expect(api.updateLesson).toHaveBeenCalledWith(7, {
			start: s.toISOString(),
			end: new Date(s.getTime() + 3600000).toISOString(),
		});
		expect(root.querySelector(".org-dialog")).toBeNull(); // the drag did not open the details
	});

	test("lessons get a stable colour per student", async () => {
		vi.mocked(api.getCalendar).mockResolvedValue({
			lessons: [
				lesson,
				{ ...lesson, id: 8, start: at(todayAt(12)), end: at(todayAt(13)) },
			],
			unavailable: [],
			requests: [],
		});
		const root = await renderPage();
		const [a, b] = [...root.querySelectorAll(".cal-ev")].map((c) =>
			[...c.classList].find((k) => /^cal-c\d$/.test(k)),
		);
		expect(a).toBeDefined();
		expect(a).toBe(b);
	});
});
