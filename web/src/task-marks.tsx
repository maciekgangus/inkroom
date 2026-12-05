import { useEffect, useState } from "preact/hooks";
import {
	CARD_COLORS,
	CARD_FILL,
	CARD_PAD,
	CARD_PATTERNS,
	type CardColor,
	type CardLook,
	type CardPattern,
} from "./board/card";
import type { Task, TaskActions } from "./board/tasks";
import type { Viewport } from "./board/viewport";
import { useTheme } from "./theme";

/** Room (screen px) between a task and its dashed frame. */
const FRAME_PAD = 10;
/** Room (screen px) between the edge of a card and the frame round it. */
const CARD_GAP = 4;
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
				// Round a card the frame goes just outside its edge.
				const pad = t.card ? CARD_PAD * viewport.scale + CARD_GAP : FRAME_PAD;
				const left = x0 - pad;
				const top = y0 - pad;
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
									width: `${x1 - x0 + 2 * pad}px`,
									height: `${y1 - y0 + 2 * pad}px`,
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

const COLOR_NAMES: Record<CardColor, string> = {
	white: "Białe tło",
	yellow: "Żółte tło",
	blue: "Niebieskie tło",
	green: "Zielone tło",
	pink: "Różowe tło",
	violet: "Fioletowe tło",
};
const PATTERN_NAMES: Record<CardPattern, string> = {
	plain: "Gładkie",
	grid: "Kratka",
	lines: "Linie",
	dots: "Kropki",
};

/** The colour and the pattern of a task's card (R-152); picking one keeps the other. */
function CardChoices({
	card,
	onCard,
}: {
	card: CardLook | null;
	onCard: (card: CardLook | null) => void;
}) {
	const theme = useTheme();
	return (
		<fieldset class="task-card-panel" aria-label="Tło zadania">
			<div class="task-card-row">
				<button
					type="button"
					class="task-swatch"
					aria-label="Bez tła"
					title="Bez tła"
					aria-pressed={!card}
					onClick={() => onCard(null)}
				>
					∅
				</button>
				{CARD_COLORS.map((color) => (
					<button
						key={color}
						type="button"
						class="task-swatch"
						aria-label={COLOR_NAMES[color]}
						title={COLOR_NAMES[color]}
						aria-pressed={card?.color === color}
						style={{ "--swatch": CARD_FILL[theme][color] }}
						onClick={() => onCard({ color, pattern: card?.pattern ?? "plain" })}
					/>
				))}
			</div>
			<div class="task-card-row">
				{CARD_PATTERNS.map((pattern) => (
					<button
						key={pattern}
						type="button"
						aria-pressed={card?.pattern === pattern}
						onClick={() => onCard({ color: card?.color ?? "white", pattern })}
					>
						{PATTERN_NAMES[pattern]}
					</button>
				))}
			</div>
		</fieldset>
	);
}

interface BarProps {
	actions: TaskActions;
	onCreate: () => void;
	onAdd: () => void;
	onRelease: () => void;
	onPrompt: (on: boolean) => void;
	onCard: (card: CardLook | null) => void;
	/** Given when the selection took writing along: lets go of it (R-163). */
	onOnlyObject?: () => void;
}

/** What can be done with the tasks of the selection, at the bottom of the screen (R-150). */
export function TaskBar({
	actions,
	onCreate,
	onAdd,
	onRelease,
	onPrompt,
	onCard,
	onOnlyObject,
}: BarProps) {
	const { create, addTo, release, prompt, card } = actions;
	const [choosing, setChoosing] = useState(false);
	const whole = card !== undefined;
	useEffect(() => {
		if (!whole) setChoosing(false);
	}, [whole]);
	if (!create && !addTo && !release && !onOnlyObject) return null;
	return (
		<div class="task-bar" role="toolbar" aria-label="Zaznaczenie">
			{onOnlyObject && (
				<button type="button" onClick={onOnlyObject}>
					Tylko obiekt
				</button>
			)}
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
			{whole && (
				<button
					type="button"
					aria-expanded={choosing}
					onClick={() => setChoosing(!choosing)}
				>
					Tło
				</button>
			)}
			{release && (
				<button type="button" onClick={onRelease}>
					{release === "dissolve" ? "Rozgrupuj" : "Wyjmij z zadania"}
				</button>
			)}
			{choosing && whole && <CardChoices card={card} onCard={onCard} />}
		</div>
	);
}
