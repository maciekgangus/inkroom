import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { Lesson } from "../api";
import { HOUR_HEIGHT } from "./grid";
import { TimeGrid } from "./time-grid";

// 2026-11-02 is a Monday, 2026-11-03 a Tuesday.
const days = [new Date(2026, 10, 2), new Date(2026, 10, 3)];
const today = new Date(2026, 10, 2);

const lesson = (role: Lesson["role"] = "teacher"): Lesson => ({
	id: 7,
	title: "Matematyka",
	start: new Date(2026, 10, 2, 10, 0).toISOString(),
	end: new Date(2026, 10, 2, 11, 0).toISOString(),
	status: "scheduled",
	teacher: "ania",
	student: "bartek",
	role,
	note: "",
	homework: "",
});

/** jsdom PointerEvent with the mouse fields Preact handlers read. */
const pe = (type: string, init: PointerEventInit) =>
	new PointerEvent(type, {
		bubbles: true,
		cancelable: true,
		pointerId: 1,
		pointerType: "mouse",
		...init,
	});

const renderGrid = async (l: Lesson) => {
	const onCreate = vi.fn();
	const onLessonClick = vi.fn();
	const onMove = vi.fn();
	const onBlockMenu = vi.fn();
	const onSlotMenu = vi.fn();
	const root = document.createElement("div");
	document.body.appendChild(root);
	await act(async () => {
		render(
			<TimeGrid
				days={days}
				lessons={[l]}
				today={today}
				now={today}
				onCreate={onCreate}
				onLessonClick={onLessonClick}
				onMove={onMove}
				onBlockMenu={onBlockMenu}
				onSlotMenu={onSlotMenu}
			/>,
			root,
		);
	});
	return { root, onCreate, onLessonClick, onMove, onBlockMenu, onSlotMenu };
};

/** Pretend the pointer is over the second day column. */
const pointAtSecondColumn = (root: HTMLElement) => {
	const cols = root.querySelectorAll(".cal-time-col");
	document.elementFromPoint = vi.fn(() => cols[1]);
};

afterEach(() => {
	document.body.innerHTML = "";
	// jsdom has no elementFromPoint — remove the mock so other tests are unaffected.
	// @ts-expect-error the property is optional at runtime
	delete document.elementFromPoint;
});

/** A pointer y at hh:mm on the grid (jsdom rects are 0, so clientY is the grid y). */
const yAt = (h: number, m = 0) => ((h * 60 + m) / 60) * HOUR_HEIGHT;

/** Press, move and release one pointer on `el`. */
const drag = async (
	el: Element,
	from: { x: number; y: number },
	to: { x: number; y: number },
	init: PointerEventInit = {},
) => {
	await act(async () => {
		el.dispatchEvent(
			pe("pointerdown", {
				button: 0,
				clientX: from.x,
				clientY: from.y,
				...init,
			}),
		);
		el.dispatchEvent(
			pe("pointermove", { button: 0, clientX: to.x, clientY: to.y, ...init }),
		);
		el.dispatchEvent(
			pe("pointerup", { button: 0, clientX: to.x, clientY: to.y, ...init }),
		);
		el.dispatchEvent(
			new MouseEvent("click", { bubbles: true, cancelable: true }),
		);
	});
};

describe("TimeGrid left-button move and resize (R-136)", () => {
	test("dragging a block keeps the grab point: the start lands where the block top is, snapped to 15 min", async () => {
		const { root, onMove, onLessonClick } = await renderGrid(lesson());
		pointAtSecondColumn(root);
		const block = root.querySelector(".cal-block") as HTMLElement;
		// Grabbed in the middle (10:30) of 10:00–11:00, dropped at 14:40 → top at 14:10 → 14:15.
		await drag(block, { x: 200, y: yAt(10, 30) }, { x: 400, y: yAt(14, 40) });
		expect(onMove).toHaveBeenCalledOnce();
		const [id, start, end] = onMove.mock.calls[0];
		expect(id).toBe(7);
		expect(start).toEqual(new Date(2026, 10, 3, 14, 15));
		expect(end).toEqual(new Date(2026, 10, 3, 15, 15));
		// The click that ends a drag does not open the details.
		expect(onLessonClick).not.toHaveBeenCalled();
	});

	test("dragging away and back to the same slot saves nothing and opens nothing", async () => {
		const { root, onMove, onLessonClick } = await renderGrid(lesson());
		document.elementFromPoint = vi.fn(
			() => root.querySelectorAll(".cal-time-col")[0],
		);
		const block = root.querySelector(".cal-block") as HTMLElement;
		await act(async () => {
			block.dispatchEvent(
				pe("pointerdown", { button: 0, clientX: 200, clientY: yAt(10, 45) }),
			);
			block.dispatchEvent(
				pe("pointermove", { button: 0, clientX: 200, clientY: yAt(13) }),
			);
			block.dispatchEvent(
				pe("pointerup", { button: 0, clientX: 200, clientY: yAt(10, 47) }),
			);
			block.dispatchEvent(
				new MouseEvent("click", { bubbles: true, cancelable: true }),
			);
		});
		expect(onMove).not.toHaveBeenCalled();
		expect(onLessonClick).not.toHaveBeenCalled();
	});

	test("the ghost shows the lesson's new top in the target column", async () => {
		const { root } = await renderGrid(lesson());
		pointAtSecondColumn(root);
		const block = root.querySelector(".cal-block") as HTMLElement;
		await act(async () => {
			block.dispatchEvent(
				pe("pointerdown", { button: 0, clientX: 200, clientY: yAt(10) }),
			);
			block.dispatchEvent(
				pe("pointermove", { button: 0, clientX: 400, clientY: yAt(14) }),
			);
		});
		const ghost = root.querySelector(
			'.cal-time-col[data-day="2026-11-03"] .cal-drag',
		);
		expect((ghost as HTMLElement).style.top).toBe(`${yAt(14)}px`);
	});

	test("a click without moving opens the details and moves nothing", async () => {
		const { root, onMove, onLessonClick, onCreate } = await renderGrid(
			lesson(),
		);
		const block = root.querySelector(".cal-block") as HTMLElement;
		await drag(block, { x: 100, y: yAt(10) }, { x: 100, y: yAt(10) });
		expect(onMove).not.toHaveBeenCalled();
		expect(onCreate).not.toHaveBeenCalled();
		expect(onLessonClick).toHaveBeenCalledWith(7);
	});

	test("dropping outside the visible days cancels the move", async () => {
		const { root, onMove } = await renderGrid(lesson());
		document.elementFromPoint = vi.fn(() => null);
		const block = root.querySelector(".cal-block") as HTMLElement;
		await drag(block, { x: 200, y: yAt(10) }, { x: 2, y: yAt(14) });
		expect(onMove).not.toHaveBeenCalled();
	});

	test("Esc and pointercancel abort the drag", async () => {
		const { root, onMove } = await renderGrid(lesson());
		pointAtSecondColumn(root);
		const block = root.querySelector(".cal-block") as HTMLElement;
		await act(async () => {
			block.dispatchEvent(
				pe("pointerdown", { button: 0, clientX: 200, clientY: yAt(10) }),
			);
			block.dispatchEvent(
				pe("pointermove", { button: 0, clientX: 400, clientY: yAt(14) }),
			);
			window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
			block.dispatchEvent(
				pe("pointerup", { button: 0, clientX: 400, clientY: yAt(14) }),
			);
		});
		await act(async () => {
			block.dispatchEvent(
				pe("pointerdown", { button: 0, clientX: 200, clientY: yAt(10) }),
			);
			block.dispatchEvent(
				pe("pointermove", { button: 0, clientX: 400, clientY: yAt(14) }),
			);
			block.dispatchEvent(
				pe("pointercancel", { button: 0, clientX: 400, clientY: yAt(14) }),
			);
		});
		expect(onMove).not.toHaveBeenCalled();
	});

	test("a student's block does not move, and the right button never moves", async () => {
		const student = await renderGrid(lesson("student"));
		pointAtSecondColumn(student.root);
		await drag(
			student.root.querySelector(".cal-block") as HTMLElement,
			{ x: 200, y: yAt(10) },
			{ x: 400, y: yAt(14) },
		);
		expect(student.onMove).not.toHaveBeenCalled();
		document.body.innerHTML = "";

		const teacher = await renderGrid(lesson());
		pointAtSecondColumn(teacher.root);
		await drag(
			teacher.root.querySelector(".cal-block") as HTMLElement,
			{ x: 200, y: yAt(10) },
			{ x: 400, y: yAt(14) },
			{ button: 2 },
		);
		expect(teacher.onMove).not.toHaveBeenCalled();
	});

	test("dragging the bottom edge changes the end, snapped, at least 15 minutes", async () => {
		const { root, onMove } = await renderGrid(lesson());
		const handle = root.querySelector(".cal-block-resize") as HTMLElement;
		expect(handle).not.toBeNull();
		await drag(handle, { x: 200, y: yAt(11) }, { x: 200, y: yAt(12, 20) });
		expect(onMove).toHaveBeenCalledOnce();
		expect(onMove.mock.calls[0][1]).toEqual(new Date(2026, 10, 2, 10, 0));
		expect(onMove.mock.calls[0][2]).toEqual(new Date(2026, 10, 2, 12, 15));

		onMove.mockClear();
		await drag(handle, { x: 200, y: yAt(11) }, { x: 200, y: yAt(9) });
		expect(onMove.mock.calls[0][2]).toEqual(new Date(2026, 10, 2, 10, 15));
	});

	test("a student's block has no resize handle", async () => {
		const { root } = await renderGrid(lesson("student"));
		expect(root.querySelector(".cal-block-resize")).toBeNull();
	});

	test("a long press with a finger opens the block menu; a tap opens the details", async () => {
		vi.useFakeTimers();
		try {
			const { root, onBlockMenu, onLessonClick } = await renderGrid(lesson());
			const block = root.querySelector(".cal-block") as HTMLElement;
			const touch = { pointerType: "touch", clientX: 120, clientY: yAt(10) };
			await act(async () => {
				block.dispatchEvent(pe("pointerdown", touch));
				vi.advanceTimersByTime(600);
				block.dispatchEvent(pe("pointerup", touch));
				block.dispatchEvent(new MouseEvent("click", { bubbles: true }));
			});
			expect(onBlockMenu).toHaveBeenCalledOnce();
			expect(onLessonClick).not.toHaveBeenCalled();

			await act(async () => {
				block.dispatchEvent(pe("pointerdown", touch));
				vi.advanceTimersByTime(100);
				block.dispatchEvent(pe("pointerup", touch));
				block.dispatchEvent(new MouseEvent("click", { bubbles: true }));
			});
			expect(onBlockMenu).toHaveBeenCalledOnce();
			expect(onLessonClick).toHaveBeenCalledWith(7);
		} finally {
			vi.useRealTimers();
		}
	});

	test("hold, then drag with a finger moves the lesson (R-140)", async () => {
		vi.useFakeTimers();
		try {
			const { root, onMove, onBlockMenu, onLessonClick } = await renderGrid(
				lesson(),
			);
			pointAtSecondColumn(root);
			const block = root.querySelector(".cal-block") as HTMLElement;
			const at = (y: number) => ({
				pointerType: "touch",
				clientX: 120,
				clientY: y,
			});
			await act(async () => {
				block.dispatchEvent(pe("pointerdown", at(yAt(10, 15))));
				vi.advanceTimersByTime(600);
			});
			expect(block.classList.contains("is-lifted")).toBe(true);
			await act(async () => {
				block.dispatchEvent(pe("pointermove", at(yAt(12, 15))));
				block.dispatchEvent(pe("pointermove", at(yAt(14, 15))));
			});
			expect(root.querySelector(".cal-drag")).not.toBeNull();
			await act(async () => {
				block.dispatchEvent(pe("pointerup", at(yAt(14, 15))));
				block.dispatchEvent(new MouseEvent("click", { bubbles: true }));
			});
			expect(onMove).toHaveBeenCalledWith(
				7,
				new Date(2026, 10, 3, 14, 0),
				new Date(2026, 10, 3, 15, 0),
			);
			expect(onBlockMenu).not.toHaveBeenCalled();
			expect(onLessonClick).not.toHaveBeenCalled();
			expect(block.classList.contains("is-lifted")).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});

	test("only a lifted block stops the finger from scrolling the grid (R-140)", async () => {
		vi.useFakeTimers();
		try {
			const { root } = await renderGrid(lesson());
			const block = root.querySelector(".cal-block") as HTMLElement;
			const touchmove = () => {
				const e = new Event("touchmove", { bubbles: true, cancelable: true });
				block.dispatchEvent(e);
				return e.defaultPrevented;
			};
			const at = { pointerType: "touch", clientX: 120, clientY: yAt(10) };
			await act(async () => {
				block.dispatchEvent(pe("pointerdown", at));
			});
			expect(touchmove()).toBe(false); // not held long enough: the grid scrolls
			await act(async () => {
				vi.advanceTimersByTime(600);
			});
			expect(touchmove()).toBe(true);
			await act(async () => {
				block.dispatchEvent(pe("pointerup", at));
			});
			expect(touchmove()).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});

	test("a lesson the caller cannot move opens its menu on a long press (R-140)", async () => {
		vi.useFakeTimers();
		try {
			const { root, onBlockMenu, onMove } = await renderGrid(lesson("student"));
			pointAtSecondColumn(root);
			const block = root.querySelector(".cal-block") as HTMLElement;
			const at = (y: number) => ({
				pointerType: "touch",
				clientX: 120,
				clientY: y,
			});
			await act(async () => {
				block.dispatchEvent(pe("pointerdown", at(yAt(10))));
				vi.advanceTimersByTime(600);
			});
			expect(onBlockMenu).toHaveBeenCalledOnce();
			expect(block.classList.contains("is-lifted")).toBe(false);
			await act(async () => {
				block.dispatchEvent(pe("pointermove", at(yAt(13))));
				block.dispatchEvent(pe("pointerup", at(yAt(13))));
			});
			expect(onMove).not.toHaveBeenCalled();
		} finally {
			vi.useRealTimers();
		}
	});

	test("the long-press context menu of Android does not open the menu twice (R-140)", async () => {
		vi.useFakeTimers();
		try {
			const { root, onBlockMenu } = await renderGrid(lesson());
			const block = root.querySelector(".cal-block") as HTMLElement;
			const at = { pointerType: "touch", clientX: 120, clientY: yAt(10) };
			await act(async () => {
				block.dispatchEvent(pe("pointerdown", at));
				vi.advanceTimersByTime(600);
				block.dispatchEvent(
					new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
				);
				block.dispatchEvent(pe("pointerup", at));
			});
			expect(onBlockMenu).toHaveBeenCalledOnce();
		} finally {
			vi.useRealTimers();
		}
	});

	test("a finger that scrolls does not open the menu", async () => {
		vi.useFakeTimers();
		try {
			const { root, onBlockMenu } = await renderGrid(lesson());
			const block = root.querySelector(".cal-block") as HTMLElement;
			await act(async () => {
				block.dispatchEvent(
					pe("pointerdown", {
						pointerType: "touch",
						clientX: 120,
						clientY: yAt(10),
					}),
				);
				block.dispatchEvent(
					pe("pointermove", {
						pointerType: "touch",
						clientX: 120,
						clientY: yAt(10) + 30,
					}),
				);
				vi.advanceTimersByTime(600);
			});
			expect(onBlockMenu).not.toHaveBeenCalled();
		} finally {
			vi.useRealTimers();
		}
	});

	test("the browser context menu never opens on the grid or on a block", async () => {
		const { root } = await renderGrid(lesson());
		const block = root.querySelector(".cal-block") as HTMLElement;
		for (const el of [root.querySelector(".cal-time-scroll"), block]) {
			const e = new MouseEvent("contextmenu", {
				bubbles: true,
				cancelable: true,
			});
			await act(async () => {
				el?.dispatchEvent(e);
			});
			expect(e.defaultPrevented).toBe(true);
		}
	});

	test("left drag on a column creates the dragged range", async () => {
		const { root, onCreate } = await renderGrid(lesson());
		const col = root.querySelectorAll(".cal-time-col")[1];
		await drag(col, { x: 400, y: yAt(10) }, { x: 400, y: yAt(12) });
		expect(onCreate).toHaveBeenCalledOnce();
		expect(onCreate.mock.calls[0]).toEqual([
			new Date(2026, 10, 3, 10, 0),
			new Date(2026, 10, 3, 12, 0),
		]);
	});

	test("a create drag to the bottom of the grid ends at midnight of the next day, not 00:00 of the same day", async () => {
		const { root, onCreate } = await renderGrid(lesson());
		const col = root.querySelectorAll(".cal-time-col")[1];
		await drag(col, { x: 400, y: yAt(23) }, { x: 400, y: yAt(24) + 20 });
		expect(onCreate.mock.calls[0]).toEqual([
			new Date(2026, 10, 3, 23, 0),
			new Date(2026, 10, 4, 0, 0),
		]);
	});

	test("right-click on a block opens the block menu; on an empty slot the slot menu", async () => {
		const { root, onBlockMenu, onSlotMenu } = await renderGrid(lesson());
		const block = root.querySelector(".cal-block") as HTMLElement;
		await act(async () => {
			block.dispatchEvent(
				new MouseEvent("contextmenu", {
					bubbles: true,
					cancelable: true,
					clientX: 120,
					clientY: 10 * HOUR_HEIGHT,
				}),
			);
		});
		expect(onBlockMenu).toHaveBeenCalledOnce();
		expect(onBlockMenu.mock.calls[0][0].id).toBe(7);
		expect(onBlockMenu.mock.calls[0][1]).toBe(120);

		const col = root.querySelectorAll(".cal-time-col")[1];
		await act(async () => {
			col.dispatchEvent(
				new MouseEvent("contextmenu", {
					bubbles: true,
					cancelable: true,
					clientX: 400,
					clientY: 10 * HOUR_HEIGHT + 7,
				}),
			);
		});
		expect(onSlotMenu).toHaveBeenCalledOnce();
		// 10:07 snaps down to 10:00 → 600 minutes from midnight.
		expect(onSlotMenu.mock.calls[0][1]).toBe(600);
	});

	test("a left pointer press on a block never reaches the column's create handler", async () => {
		const { root, onLessonClick, onCreate, onMove } = await renderGrid(
			lesson(),
		);
		const block = root.querySelector(".cal-block") as HTMLElement;
		await act(async () => {
			block.dispatchEvent(
				pe("pointerdown", {
					button: 0,
					clientX: 100,
					clientY: 10 * HOUR_HEIGHT,
				}),
			);
			block.dispatchEvent(
				pe("pointerup", { button: 0, clientX: 100, clientY: 10 * HOUR_HEIGHT }),
			);
			block.click();
		});
		// Details opened, but no quick-create and no move.
		expect(onLessonClick).toHaveBeenCalledWith(7);
		expect(onCreate).not.toHaveBeenCalled();
		expect(onMove).not.toHaveBeenCalled();
	});
});
