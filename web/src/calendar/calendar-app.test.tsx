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
	localStorage.clear();
});

describe("CalendarApp (R-130)", () => {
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
			"Nowe zajęcie",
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
		// The board is a button, not a link (R-130).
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

	test("right-click on an empty day opens the context menu with Nowe zajęcie", async () => {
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
		expect(menu?.textContent).toContain("Nowe zajęcie");
	});
});
