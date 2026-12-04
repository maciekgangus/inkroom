import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { Lesson } from "../api";
import { MonthView } from "./month-view";

const lesson = (role: Lesson["role"] = "teacher"): Lesson => ({
	id: 7,
	title: "Matematyka",
	start: new Date(2026, 10, 4, 16, 0).toISOString(),
	end: new Date(2026, 10, 4, 17, 30).toISOString(),
	status: "scheduled",
	teacher: "ania",
	student: "bartek",
	role,
	note: "",
	homework: "",
});

const touch = (type: string, x: number, y: number) =>
	new PointerEvent(type, {
		bubbles: true,
		cancelable: true,
		pointerId: 1,
		pointerType: "touch",
		clientX: x,
		clientY: y,
	});

const renderMonth = async (l: Lesson) => {
	const onMove = vi.fn();
	const onChipMenu = vi.fn();
	const onLessonClick = vi.fn();
	const root = document.createElement("div");
	document.body.appendChild(root);
	await act(async () => {
		render(
			<MonthView
				cursor={new Date(2026, 10, 1)}
				lessons={[l]}
				today={new Date(2026, 10, 2)}
				onDayClick={vi.fn()}
				onLessonClick={onLessonClick}
				onMove={onMove}
				onMoreClick={vi.fn()}
				onChipMenu={onChipMenu}
				onDayMenu={vi.fn()}
			/>,
			root,
		);
	});
	const chip = root.querySelector(".cal-ev") as HTMLElement;
	/** Pretend the finger is over the day cell of 2026-11-<day>. */
	const pointAtDay = (day: number) => {
		const cell = [...root.querySelectorAll(".cal-day")].find(
			(c) =>
				c.getAttribute("data-day") ===
				`2026-11-${String(day).padStart(2, "0")}`,
		);
		document.elementFromPoint = vi.fn(() => cell ?? null);
	};
	return { root, chip, pointAtDay, onMove, onChipMenu, onLessonClick };
};

afterEach(() => {
	document.body.innerHTML = "";
	// @ts-expect-error the property is optional at runtime
	delete document.elementFromPoint;
	vi.useRealTimers();
});

describe("MonthView with a finger (R-140)", () => {
	test("hold, then drag a chip to another day keeps its time of day", async () => {
		vi.useFakeTimers();
		const { chip, pointAtDay, onMove, onChipMenu, onLessonClick } =
			await renderMonth(lesson());
		await act(async () => {
			chip.dispatchEvent(touch("pointerdown", 100, 100));
			vi.advanceTimersByTime(600);
		});
		expect(chip.classList.contains("is-lifted")).toBe(true);
		pointAtDay(6);
		await act(async () => {
			chip.dispatchEvent(touch("pointermove", 180, 100));
			chip.dispatchEvent(touch("pointermove", 260, 100));
			chip.dispatchEvent(touch("pointerup", 260, 100));
			chip.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		});
		expect(onMove).toHaveBeenCalledWith(
			7,
			new Date(2026, 10, 6, 16, 0),
			new Date(2026, 10, 6, 17, 30),
		);
		expect(onChipMenu).not.toHaveBeenCalled();
		expect(onLessonClick).not.toHaveBeenCalled();
	});

	test("held and let go in place opens the menu; only a lifted chip stops scrolling", async () => {
		vi.useFakeTimers();
		const { chip, onChipMenu, onMove } = await renderMonth(lesson());
		const touchmove = () => {
			const e = new Event("touchmove", { bubbles: true, cancelable: true });
			chip.dispatchEvent(e);
			return e.defaultPrevented;
		};
		await act(async () => {
			chip.dispatchEvent(touch("pointerdown", 100, 100));
		});
		expect(touchmove()).toBe(false);
		await act(async () => {
			vi.advanceTimersByTime(600);
		});
		expect(touchmove()).toBe(true);
		await act(async () => {
			chip.dispatchEvent(touch("pointerup", 100, 100));
		});
		expect(onChipMenu).toHaveBeenCalledOnce();
		expect(onMove).not.toHaveBeenCalled();
		expect(touchmove()).toBe(false);
	});

	test("a lesson the caller cannot move opens its menu on a long press", async () => {
		vi.useFakeTimers();
		const { chip, onChipMenu } = await renderMonth(lesson("student"));
		await act(async () => {
			chip.dispatchEvent(touch("pointerdown", 100, 100));
			vi.advanceTimersByTime(600);
		});
		expect(onChipMenu).toHaveBeenCalledOnce();
		expect(chip.classList.contains("is-lifted")).toBe(false);
	});
});
