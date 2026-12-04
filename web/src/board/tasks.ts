/**
 * Tasks on a board (R-150, ADR 0051): a task is the elements that carry its id. It lasts as long
 * as it has an element, and its number is its place among the ids, which start with the time.
 */
import type { Stroke } from "./board";
import { type Card, type CardLook, cardRect, parseCard } from "./card";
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
	/** The card it lies on (R-152): that of its first element in drawing order. */
	card?: CardLook & { anchor: [number, number] };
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
	/** For a whole task: the card it lies on, or null when it has none (R-152). */
	card?: CardLook | null;
}

const NO_ACTIONS: TaskActions = {
	create: false,
	addTo: null,
	release: null,
	prompt: null,
};

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function tasksOf(strokes: Stroke[]): Task[] {
	const found = new Map<
		string,
		{ ids: string[]; box: Rect; card?: Task["card"] }
	>();
	for (const s of strokes) {
		if (!s.task) continue;
		const b = worldBounds(s);
		const t = found.get(s.task);
		if (t) {
			t.ids.push(s.id);
			t.box = unionRect(t.box, b);
			continue;
		}
		const look = parseCard(s.card);
		found.set(s.task, {
			ids: [s.id],
			box: b,
			...(look ? { card: { ...look, anchor: [b.minX, b.minY] } } : {}),
		});
	}
	return [...found.keys()].sort(byId).map((id, i) => {
		const t = found.get(id) as Omit<Task, "id" | "number">;
		return { id, number: i + 1, ...t };
	});
}

/** The cards to paint under the board (R-152), the later task's on top. */
export function cardsOf(tasks: Task[]): Card[] {
	return tasks.flatMap((t) => (t.card ? [{ ...t.card, box: t.box }] : []));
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
		return {
			...NO_ACTIONS,
			release: "dissolve",
			card: task.card
				? { color: task.card.color, pattern: task.card.pattern }
				: null,
		};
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
			const next = { ...t, box: unionRect(rest, moved) };
			// The pattern of a card is counted from its first element, so it goes where that goes.
			if (t.card && ids.has(t.ids[0]))
				next.card = { ...t.card, anchor: movedAnchor(t, drafts, offset) };
			return next;
		});
	};
}

/** Where the pattern of a dragged task's card is counted from now. */
function movedAnchor(
	task: Task,
	drafts: Stroke[],
	offset?: [number, number],
): [number, number] {
	const [x, y] = (task.card as NonNullable<Task["card"]>).anchor;
	if (offset) return [x + offset[0], y + offset[1]];
	const first = drafts.find((s) => s.id === task.ids[0]);
	if (!first) return [x, y];
	const b = worldBounds(first);
	return [b.minX, b.minY];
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

/**
 * The element in `task` (or in none), as part of its prompt or not, and with the task's card
 * (R-152); an element that stays in its task keeps the one it has.
 */
export function withTask(
	el: Stroke,
	task: string | undefined,
	prompt = !!el.prompt,
	card = el.task === task ? el.card : undefined,
): Stroke {
	const { task: _t, prompt: _p, card: _c, ...rest } = el;
	if (!task) return rest;
	return {
		...rest,
		task,
		...(prompt ? { prompt } : {}),
		...(card ? { card } : {}),
	};
}

/** The element with this card, or with none. */
export function withCard(el: Stroke, card: string | undefined): Stroke {
	const { card: _c, ...rest } = el;
	return card ? { ...rest, card } : rest;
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
 * The task a new element started at `at` joins. On a card it is that card's task (R-152); where
 * cards overlap, the one among them with an element within reach, else the one on top. Off the
 * cards it is as `taskNear` says.
 */
export function taskToJoin(
	near: Stroke[],
	tasks: Task[],
	at: [number, number],
	reach: number,
): string | undefined {
	const [x, y] = at;
	const under = tasks.filter((t) => {
		if (!t.card) return false;
		const r = cardRect(t.box);
		return x >= r.minX && x <= r.maxX && y >= r.minY && y <= r.maxY;
	});
	if (under.length === 0) return taskNear(near, at, reach);
	const top = under[under.length - 1].id;
	if (under.length === 1) return top;
	const ids = new Set(under.map((t) => t.id));
	const among = near.filter((s) => s.task && ids.has(s.task));
	return taskNear(among, at, reach) ?? top;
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
