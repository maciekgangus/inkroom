import { useState } from "preact/hooks";
import type { Task, TaskActions } from "./board/tasks";
import type { Viewport } from "./board/viewport";

/** Room (screen px) between a task and its dashed frame. */
const FRAME_PAD = 10;
/**
 * Where the number sits from the frame's top left corner (screen px): above it like a tab, clear
 * of the handles of a selection.
 */
const CHIP_DX = 26;
const CHIP_DY = -14;
/** A task this far (screen px) outside the window is not drawn at all. */
const OFFSCREEN = 40;

interface MarksProps {
	tasks: Task[];
	viewport: Viewport;
	/** The ids of the selected elements: their tasks show their frames. */
	selected: Set<string>;
	/** A task that something has just joined. */
	flash: string | null;
	/** The numbers can be pressed (the select tool); otherwise the pointer goes through them. */
	active: boolean;
	onPick: (id: string) => void;
}

/**
 * The numbers of the tasks on the board (R-150), and the dashed frame of the one being looked at.
 * HTML above the board, so neither is ever part of a picture of it (an export, a preview, a video).
 */
export function TaskMarks({
	tasks,
	viewport,
	selected,
	flash,
	active,
	onPick,
}: MarksProps) {
	const [hovered, setHovered] = useState<string | null>(null);
	return (
		<div class="tasks">
			{tasks.map((t) => {
				const [x0, y0] = viewport.toScreen(t.box.minX, t.box.minY);
				const [x1, y1] = viewport.toScreen(t.box.maxX, t.box.maxY);
				if (
					x1 < -OFFSCREEN ||
					y1 < -OFFSCREEN ||
					x0 > innerWidth + OFFSCREEN ||
					y0 > innerHeight + OFFSCREEN
				)
					return null;
				const left = x0 - FRAME_PAD;
				const top = y0 - FRAME_PAD;
				const framed =
					flash === t.id ||
					(active && hovered === t.id) ||
					t.ids.some((id) => selected.has(id));
				return (
					<div key={t.id}>
						{framed && (
							<div
								class="task-frame"
								data-task={t.id}
								style={{
									left: `${left}px`,
									top: `${top}px`,
									width: `${x1 - x0 + 2 * FRAME_PAD}px`,
									height: `${y1 - y0 + 2 * FRAME_PAD}px`,
								}}
							/>
						)}
						<button
							type="button"
							class="task-chip"
							data-active={active}
							data-framed={framed}
							aria-label={`Zadanie ${t.number}`}
							tabIndex={active ? 0 : -1}
							style={{
								left: `${left + CHIP_DX}px`,
								top: `${top + CHIP_DY}px`,
							}}
							onPointerEnter={() => setHovered(t.id)}
							onPointerLeave={() => setHovered(null)}
							onClick={() => {
								if (active) onPick(t.id);
							}}
						>
							<span>{t.number}</span>
						</button>
					</div>
				);
			})}
		</div>
	);
}

interface BarProps {
	actions: TaskActions;
	onCreate: () => void;
	onAdd: () => void;
	onRelease: () => void;
	onPrompt: (on: boolean) => void;
}

/** What can be done with the tasks of the selection, at the bottom of the screen (R-150). */
export function TaskBar({
	actions,
	onCreate,
	onAdd,
	onRelease,
	onPrompt,
}: BarProps) {
	const { create, addTo, release, prompt } = actions;
	if (!create && !addTo && !release) return null;
	return (
		<div class="task-bar" role="toolbar" aria-label="Zadanie">
			{create && (
				<button type="button" onClick={onCreate}>
					Nowe zadanie
				</button>
			)}
			{addTo && (
				<button type="button" onClick={onAdd}>
					Dodaj do zadania {addTo.number}
				</button>
			)}
			{prompt !== null && (
				<button type="button" onClick={() => onPrompt(prompt)}>
					{prompt ? "To polecenie" : "To nie polecenie"}
				</button>
			)}
			{release && (
				<button type="button" onClick={onRelease}>
					{release === "dissolve" ? "Rozgrupuj" : "Wyjmij z zadania"}
				</button>
			)}
		</div>
	);
}
