/**
 * Tasks on a board (R-150, ADR 0051): a task is the elements that carry its id. It lasts as long
 * as it has an element, and its number is its place among the ids, which start with the time.
 */
import type { Stroke } from "./board";
import { unionRect, worldBounds } from "./transform";
import type { Rect } from "./viewport";

/** How far (screen px) from an element of a task a new one may start and still join it. */
export const TASK_REACH_PX = 48;

export interface Task {
	id: string;
	number: number;
	/** The ids of its elements, in drawing order. */
	ids: string[];
	/** The box around them, in board units. */
	box: Rect;
}

/** What may be done with the tasks of a selection. */
export interface TaskActions {
	/** Make a new task of it. */
	create: boolean;
	/** The one task in it, which its loose elements may be added to. */
	addTo: { id: string; number: number } | null;
	/** Take it out of its tasks; "dissolve" when it is exactly one whole task. */
	release: "remove" | "dissolve" | null;
	/** For a part of one task: what the prompt button would set. */
	prompt: boolean | null;
}

const NO_ACTIONS: TaskActions = {
	create: false,
	addTo: null,
	release: null,
	prompt: null,
};

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function tasksOf(strokes: Stroke[]): Task[] {
	const found = new Map<string, { ids: string[]; box: Rect | null }>();
	for (const s of strokes) {
		if (!s.task) continue;
		let t = found.get(s.task);
		if (!t) {
			t = { ids: [], box: null };
			found.set(s.task, t);
		}
		t.ids.push(s.id);
		t.box = unionRect(t.box, worldBounds(s));
	}
	return [...found.keys()].sort(byId).map((id, i) => {
		const t = found.get(id) as { ids: string[]; box: Rect };
		return { id, number: i + 1, ids: t.ids, box: t.box };
	});
}

export function taskActions(selected: Stroke[], tasks: Task[]): TaskActions {
	if (selected.length === 0) return NO_ACTIONS;
	const ids = new Set(selected.flatMap((s) => (s.task ? [s.task] : [])));
	const loose = selected.some((s) => !s.task);
	if (ids.size === 0) return { ...NO_ACTIONS, create: true };
	if (ids.size > 1)
		return { ...NO_ACTIONS, create: true, release: loose ? null : "remove" };
	const task = tasks.find((t) => ids.has(t.id));
	if (!task) return NO_ACTIONS;
	if (loose)
		return { ...NO_ACTIONS, addTo: { id: task.id, number: task.number } };
	if (selected.length === task.ids.length)
		return { ...NO_ACTIONS, release: "dissolve" };
	return {
		...NO_ACTIONS,
		release: "remove",
		prompt: !selected.every((s) => s.prompt),
	};
}

/**
 * The tasks while some of their elements (`held`, as they are on the board) are being dragged:
 * returns what the tasks look like with those elements as `drafts`, or just shifted by `offset`.
 * What stays put is measured once, so a step of a move costs nothing per element.
 */
export function carryTasks(
	tasks: Task[],
	strokes: Stroke[],
	held: Stroke[],
): (drafts: Stroke[], offset?: [number, number]) => Task[] {
	const ids = new Set(held.map((s) => s.id));
	const stays = boxesByTask(strokes.filter((s) => !ids.has(s.id)));
	const start = boxesByTask(held);
	return (drafts, offset) => {
		const now = offset
			? new Map([...start].map(([id, b]) => [id, shifted(b, offset)]))
			: boxesByTask(drafts);
		return tasks.map((t) => {
			const moved = now.get(t.id);
			if (!moved) return t;
			const rest = stays.get(t.id) ?? null;
			return { ...t, box: unionRect(rest, moved) };
		});
	};
}

/** The box around the elements of each task among `strokes`. */
function boxesByTask(strokes: Stroke[]): Map<string, Rect> {
	const boxes = new Map<string, Rect>();
	for (const s of strokes)
		if (s.task)
			boxes.set(s.task, unionRect(boxes.get(s.task) ?? null, worldBounds(s)));
	return boxes;
}

const shifted = (r: Rect, [dx, dy]: [number, number]): Rect => ({
	minX: r.minX + dx,
	minY: r.minY + dy,
	maxX: r.maxX + dx,
	maxY: r.maxY + dy,
});

/** The element in `task` (or in none), and as part of its prompt or not. */
export function withTask(
	el: Stroke,
	task: string | undefined,
	prompt = !!el.prompt,
): Stroke {
	const { task: _t, prompt: _p, ...rest } = el;
	return task ? { ...rest, task, ...(prompt ? { prompt } : {}) } : rest;
}

/**
 * The task a new element started at `at` joins: the one with the element nearest to it, no further
 * than `reach` board units; of two as near, the one drawn later. `near` is in drawing order.
 */
export function taskNear(
	near: Stroke[],
	[x, y]: [number, number],
	reach: number,
): string | undefined {
	let task: string | undefined;
	let best = reach;
	for (const s of near) {
		if (!s.task) continue;
		const b = worldBounds(s);
		const d = Math.hypot(
			Math.max(b.minX - x, 0, x - b.maxX),
			Math.max(b.minY - y, 0, y - b.maxY),
		);
		if (d <= best) {
			best = d;
			task = s.task;
		}
	}
	return task;
}

/**
 * Elements as they are copied: those of a task that is copied whole stay together, the others are
 * loose.
 */
export function forCopy(selected: Stroke[], all: Stroke[]): Stroke[] {
	if (!selected.some((s) => s.task)) return selected;
	const picked = new Set(selected.map((s) => s.id));
	const partial = new Set(
		all.flatMap((s) => (s.task && !picked.has(s.id) ? [s.task] : [])),
	);
	return selected.map((s) =>
		s.task && partial.has(s.task) ? withTask(s, undefined) : s,
	);
}

/** Copies get tasks of their own, in the order of those they were copied from. */
export function retask(copies: Stroke[], newTaskId: () => string): Stroke[] {
	const old = [...new Set(copies.flatMap((s) => (s.task ? [s.task] : [])))];
	const renamed = new Map(old.sort(byId).map((id) => [id, newTaskId()]));
	return copies.map((s) =>
		s.task ? { ...s, task: renamed.get(s.task) as string } : s,
	);
}
