/** The numbers and frames of tasks, and the buttons that change them (R-150). */
import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Task, TaskActions } from "./board/tasks";
import { Viewport } from "./board/viewport";
import { TaskBar, TaskMarks } from "./task-marks";

const tasks: Task[] = [
	{
		id: "a",
		number: 1,
		ids: ["s1", "s2"],
		box: { minX: 100, minY: 100, maxX: 300, maxY: 200 },
	},
	{
		id: "b",
		number: 2,
		ids: ["s3"],
		box: { minX: 5000, minY: 100, maxX: 5100, maxY: 200 },
	},
	{
		id: "c",
		number: 3,
		ids: ["s4"],
		box: { minX: 400, minY: 300, maxX: 500, maxY: 400 },
	},
];

let root: HTMLElement;
beforeEach(() => {
	document.body.replaceChildren();
	root = document.createElement("div");
	document.body.append(root);
});

const chips = () => [...root.querySelectorAll<HTMLButtonElement>(".task-chip")];
const frames = () => [...root.querySelectorAll<HTMLElement>(".task-frame")];

describe("TaskMarks", () => {
	const onPick = vi.fn();
	const mount = (
		extra: Partial<Parameters<typeof TaskMarks>[0]> = {},
		viewport = new Viewport(),
	) =>
		act(() =>
			render(
				<TaskMarks
					tasks={tasks}
					viewport={viewport}
					selected={new Set()}
					flash={null}
					active
					onPick={onPick}
					{...extra}
				/>,
				root,
			),
		);

	test("each task in view has its number, and no frame while at rest", () => {
		mount();
		expect(chips().map((c) => c.textContent)).toEqual(["1", "3"]);
		expect(chips()[0].getAttribute("aria-label")).toBe("Zadanie 1");
		expect(frames()).toHaveLength(0);
	});

	test("the frame goes round the task as the view shows it", () => {
		const viewport = new Viewport();
		viewport.x = 50;
		viewport.y = 40;
		viewport.scale = 2;
		mount({ flash: "a" }, viewport);
		// The box on the screen is (100, 120) to (500, 320), with 10 px of room around it.
		expect(frames()[0].style.cssText).toContain("left: 90px");
		expect(frames()[0].style.cssText).toContain("top: 110px");
		expect(frames()[0].style.cssText).toContain("width: 420px");
		expect(frames()[0].style.cssText).toContain("height: 220px");
		// The number is a tab just above the frame's left end.
		expect(chips()[0].style.cssText).toContain("left: 116px");
		expect(chips()[0].style.cssText).toContain("top: 96px");
	});

	test("round a task with a card, the frame goes round the card", () => {
		const viewport = new Viewport();
		viewport.scale = 2;
		const [first] = tasks;
		mount(
			{
				flash: "a",
				tasks: [
					{
						...first,
						card: { color: "yellow", pattern: "plain", anchor: [100, 100] },
					},
				],
			},
			viewport,
		);
		// The card reaches 24 board units beyond the box (48 px here); the frame 4 px beyond that.
		expect(frames()[0].style.cssText).toContain("left: 148px");
		expect(frames()[0].style.cssText).toContain("width: 504px");
	});

	test("a task with a selected element shows its frame", () => {
		mount({ selected: new Set(["s4"]) });
		expect(frames()).toHaveLength(1);
		expect(frames()[0].dataset.task).toBe("c");
	});

	test("the number under the pointer shows its task's frame", () => {
		mount();
		act(() => {
			chips()[0].dispatchEvent(new Event("pointerenter"));
		});
		expect(frames().map((f) => f.dataset.task)).toEqual(["a"]);
		act(() => {
			chips()[0].dispatchEvent(new Event("pointerleave"));
		});
		expect(frames()).toHaveLength(0);
	});

	test("a tap on the number picks the task", () => {
		mount();
		chips()[1].click();
		expect(onPick).toHaveBeenCalledWith("c");
	});

	test("when not choosing, the numbers let the pointer through and pick nothing", () => {
		onPick.mockClear();
		mount({ active: false });
		expect(chips()[0].dataset.active).toBe("false");
		expect(chips()[0].tabIndex).toBe(-1);
		chips()[0].click();
		expect(onPick).not.toHaveBeenCalled();
	});
});

describe("TaskBar", () => {
	const none: TaskActions = {
		create: false,
		addTo: null,
		release: null,
		prompt: null,
	};
	const calls = {
		onCreate: vi.fn(),
		onAdd: vi.fn(),
		onRelease: vi.fn(),
		onPrompt: vi.fn(),
		onCard: vi.fn(),
	};
	const mount = (actions: Partial<TaskActions>) =>
		act(() =>
			render(<TaskBar actions={{ ...none, ...actions }} {...calls} />, root),
		);
	const labels = () =>
		[...root.querySelectorAll("button")].map((b) => b.textContent);
	const press = (label: string) =>
		[...root.querySelectorAll("button")]
			.find((b) => b.textContent === label)
			?.click();

	test("is not there when there is nothing to do", () => {
		mount({});
		expect(root.childElementCount).toBe(0);
	});

	test("offers a new task for loose elements", () => {
		mount({ create: true });
		expect(labels()).toEqual(["Nowe zadanie"]);
		press("Nowe zadanie");
		expect(calls.onCreate).toHaveBeenCalled();
	});

	test("offers to add to the task that is in the selection", () => {
		mount({ addTo: { id: "b", number: 2 } });
		expect(labels()).toEqual(["Dodaj do zadania 2"]);
		press("Dodaj do zadania 2");
		expect(calls.onAdd).toHaveBeenCalled();
	});

	test("marks a part of a task as the prompt, or takes it out", () => {
		mount({ release: "remove", prompt: true });
		expect(labels()).toEqual(["To polecenie", "Wyjmij z zadania"]);
		press("To polecenie");
		expect(calls.onPrompt).toHaveBeenCalledWith(true);
		press("Wyjmij z zadania");
		expect(calls.onRelease).toHaveBeenCalled();
		mount({ release: "remove", prompt: false });
		press("To nie polecenie");
		expect(calls.onPrompt).toHaveBeenCalledWith(false);
	});

	test("a whole task is ungrouped", () => {
		mount({ release: "dissolve" });
		expect(labels()).toEqual(["Rozgrupuj"]);
	});

	/** Presses a button by what it is called, whether by its text or its label. */
	const choose = (name: string) =>
		act(() => {
			(
				[...root.querySelectorAll("button")].find(
					(b) => (b.getAttribute("aria-label") ?? b.textContent) === name,
				) as HTMLButtonElement
			).click();
		});
	const pressed = () =>
		[...root.querySelectorAll('button[aria-pressed="true"]')].map(
			(b) => b.getAttribute("aria-label") ?? b.textContent,
		);

	test("a whole task offers a background, behind a button (R-152)", () => {
		mount({ release: "dissolve", card: null });
		expect(labels()).toEqual(["Tło", "Rozgrupuj"]);
		choose("Tło");
		expect(pressed()).toEqual(["Bez tła"]);
		choose("Żółte tło");
		expect(calls.onCard).toHaveBeenLastCalledWith({
			color: "yellow",
			pattern: "plain",
		});
		// A pattern alone starts on a white sheet.
		choose("Kratka");
		expect(calls.onCard).toHaveBeenLastCalledWith({
			color: "white",
			pattern: "grid",
		});
	});

	test("the background in use is marked, and each choice keeps the other", () => {
		mount({ release: "dissolve", card: { color: "blue", pattern: "lines" } });
		choose("Tło");
		expect(pressed()).toEqual(["Niebieskie tło", "Linie"]);
		choose("Zielone tło");
		expect(calls.onCard).toHaveBeenLastCalledWith({
			color: "green",
			pattern: "lines",
		});
		choose("Kropki");
		expect(calls.onCard).toHaveBeenLastCalledWith({
			color: "blue",
			pattern: "dots",
		});
		choose("Bez tła");
		expect(calls.onCard).toHaveBeenLastCalledWith(null);
	});

	test("the choices close when the selection is no longer a whole task", () => {
		mount({ release: "dissolve", card: null });
		choose("Tło");
		mount({ create: true });
		mount({ release: "dissolve", card: null });
		expect(root.querySelector(".task-card-panel")).toBeNull();
	});
});

describe("TaskBar with writing taken along (R-163)", () => {
	const none: TaskActions = {
		create: false,
		addTo: null,
		release: null,
		prompt: null,
		card: undefined,
	};
	const mount = (onOnlyObject?: () => void) =>
		act(() =>
			render(
				<TaskBar
					actions={none}
					onCreate={vi.fn()}
					onAdd={vi.fn()}
					onRelease={vi.fn()}
					onPrompt={vi.fn()}
					onCard={vi.fn()}
					onOnlyObject={onOnlyObject}
				/>,
				root,
			),
		);

	test("offers 'only the object' when the selection took writing along", () => {
		const only = vi.fn();
		mount(only);
		const button = [...root.querySelectorAll("button")].find(
			(b) => b.textContent === "Tylko obiekt",
		);
		button?.click();
		expect(only).toHaveBeenCalledOnce();
	});

	test("is not shown when there is nothing to offer", () => {
		mount();
		expect(root.querySelector(".task-bar")).toBeNull();
	});
});
