import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { CONSTRUCTIONS, type ConName } from "./board/fig-cons";
import type { Mark } from "./board/fig-marks";
import { type FigureTool, MARK_COLORS } from "./board/fig-mode";
import { CustomColor } from "./custom-color";
import { Icon, type IconName } from "./icon";
import "./space-strip.css";
import "./figure-strip.css";

/** The letters of angles, hard to type on a tablet. */
const ANGLE_NAMES = ["α", "β", "γ", "δ"];

/** The tools that draw by hand, before the ready constructions. */
const TOOLS: { t: FigureTool; label: string; icon: IconName; tip: string }[] = [
	{
		t: "draw",
		label: "Odcinek",
		icon: "con-seg",
		tip: "Przeciągnij od miejsca do miejsca; dotknięcie stawia punkt",
	},
	{
		t: "move",
		label: "Przesuń",
		icon: "con-move",
		tip: "Złap punkt i przeciągnij go po boku albo wnętrzu",
	},
	{
		t: "angle",
		label: "Kąt",
		icon: "con-ang",
		tip: "Kąt z trzech punktów albo dwóch boków",
	},
	{ t: "tick", label: "Kreski", icon: "con-tick", tip: "Równe odcinki" },
];

interface Place {
	/** The middle of the figure on the screen, and its upper and lower edge with its letters. */
	x: number;
	top: number;
	bottom: number;
}

/** The space left between the bar and its figure, and between the bar and the window. */
const GAP = 12;
const EDGE = 8;
/** Above this the bar would lie on the toolbar. */
const TOOLBAR = 68;

/**
 * Where the bar stands: under the middle of its figure, like the one of a solid; above it when
 * there is no room under it; at the lower edge of the window when there is room neither way.
 */
export function stripPlace(
	at: Place,
	size: { w: number; h: number },
	win: { w: number; h: number },
): { left: number; top: number } {
	const half = Math.min(size.w / 2, win.w / 2 - EDGE);
	const left = Math.min(Math.max(at.x, half + EDGE), win.w - half - EDGE);
	const lowest = win.h - size.h - EDGE;
	const under = Math.max(at.bottom + GAP, EDGE);
	const over = at.top - GAP - size.h;
	const top = under <= lowest ? under : over >= TOOLBAR ? over : lowest;
	return { left, top };
}

interface Props {
	at: Place;
	tool: FigureTool;
	color: string;
	selected: Mark | null;
	/** The ready constructions of the figure. */
	tools: ConName[];
	/** What to do with the tool in hand. */
	hint: string;
	measures: boolean;
	/** Offered on a touch screen: lets a finger draw where there is no pen. */
	finger?: { on: boolean; set(on: boolean): void };
	onLabels(): void;
	onTool(tool: FigureTool): void;
	onMeasures(): void;
	onColor(color: string): void;
	onRename(text: string): void;
	onDash(): void;
	onDouble(): void;
	onRemove(): void;
	onDone(): void;
}

/** A tool of the bar: an icon over its name, like the tools that draw on a solid. */
function Tile({
	icon,
	label,
	tip,
	on,
	onClick,
}: {
	icon: IconName;
	label: string;
	tip?: string;
	on?: boolean;
	onClick(): void;
}) {
	return (
		<button
			type="button"
			class={on ? "active" : ""}
			aria-pressed={on}
			title={tip}
			onClick={onClick}
		>
			<Icon name={icon} />
			<span>{label}</span>
		</button>
	);
}

/** A switch or an action written as a word. */
function Word({
	label,
	tip,
	on,
	onClick,
}: {
	label: string;
	tip?: string;
	on?: boolean;
	onClick(): void;
}) {
	return (
		<button
			type="button"
			class={on ? "active" : ""}
			aria-pressed={on}
			title={tip}
			onClick={onClick}
		>
			{label}
		</button>
	);
}

const nameOf = (m: Mark): string =>
	m.kind === "seg" ? (m.label ?? "") : m.name;
const FIELDS = {
	pt: "Litera punktu",
	seg: "Podpis odcinka",
	ang: "Opis kąta",
};

/** The bar of the mode of points, lines and angles on a figure (R-158). */
export function FigureStrip(p: Props) {
	// Its own size, measured, so it is held inside the window (it wraps on a phone).
	const ref = useRef<HTMLDivElement>(null);
	const [size, setSize] = useState({ w: 640, h: 130 });
	const [picking, setPicking] = useState(false);
	const measure = () => {
		const el = ref.current;
		if (el)
			setSize((s) =>
				s.w === el.offsetWidth && s.h === el.offsetHeight
					? s
					: { w: el.offsetWidth, h: el.offsetHeight },
			);
	};
	useLayoutEffect(measure);
	// The colour picker grows the bar without rendering it anew.
	useLayoutEffect(() => {
		if (!ref.current || typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(measure);
		ro.observe(ref.current);
		return () => ro.disconnect();
	}, []);
	const { left, top } = stripPlace(p.at, size, {
		w: innerWidth,
		h: innerHeight,
	});
	const m = p.selected;
	const field = m ? FIELDS[m.kind] : "";
	const value = m ? nameOf(m) : "";
	const current = m?.color ?? p.color;
	return (
		<div
			ref={ref}
			class="space-strip figure-strip"
			role="toolbar"
			aria-label="Punkty i kąty"
			style={{ left: `${left}px`, top: `${top}px` }}
		>
			<div class="figure-strip-tiles">
				<div class="space-strip-tools">
					<Tile
						icon="tag"
						label="Litery"
						tip="Opisuje wierzchołki literami"
						onClick={p.onLabels}
					/>
					<span class="space-strip-sep" />
					{TOOLS.map((t) => (
						<Tile
							key={t.t}
							icon={t.icon}
							label={t.label}
							tip={t.tip}
							on={p.tool === t.t}
							onClick={() => p.onTool(t.t)}
						/>
					))}
				</div>
				<span class="space-strip-sep" />
				<div class="space-strip-tools">
					{p.tools.map((t) => (
						<Tile
							key={t}
							icon={`con-${t}`}
							label={CONSTRUCTIONS[t].label}
							on={p.tool === t}
							onClick={() => p.onTool(p.tool === t ? "draw" : t)}
						/>
					))}
				</div>
			</div>
			<div class="space-strip-line">
				<div class="space-strip-colors">
					{MARK_COLORS.map((c) => (
						<button
							type="button"
							key={c}
							class={`swatch${current === c ? " active" : ""}`}
							aria-label={`kolor ${c}`}
							aria-pressed={current === c}
							style={{ "--swatch": c }}
							onClick={() => p.onColor(c)}
						/>
					))}
					<CustomColor
						label="Własny kolor konstrukcji"
						current={current}
						own={!MARK_COLORS.includes(current)}
						display={(c) => c}
						open={picking}
						popover
						onToggle={() => setPicking(!picking)}
						// Stored once the slider is let go: one step to undo.
						onInput={() => {}}
						onChange={p.onColor}
					/>
				</div>
				<span class="space-strip-sep" />
				<Word
					label="Miary"
					tip="Długości (w kratkach) i miary kątów, widoczne tylko u Ciebie"
					on={p.measures}
					onClick={p.onMeasures}
				/>
				{p.finger && (
					<Word
						label="Palec rysuje"
						tip="Palec też rysuje, a przesuwa się dwoma palcami"
						on={p.finger.on}
						onClick={() => p.finger?.set(!p.finger.on)}
					/>
				)}
				<button
					type="button"
					class="done"
					title="Gotowe (Esc)"
					onClick={p.onDone}
				>
					Gotowe
				</button>
			</div>
			{m && (
				<div class="space-strip-line figure-strip-selected">
					<input
						key={`${m.id}:${value}`}
						aria-label={field}
						placeholder={field}
						maxLength={8}
						defaultValue={value}
						autocomplete="off"
						spellcheck={false}
						onChange={(e) => p.onRename(e.currentTarget.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter") e.currentTarget.blur();
						}}
					/>
					{m.kind === "ang" && (
						<>
							{ANGLE_NAMES.map((n) => (
								<Word
									key={n}
									label={n}
									on={m.name === n}
									onClick={() => p.onRename(m.name === n ? "" : n)}
								/>
							))}
							<Word label="Podwójny łuk" on={!!m.double} onClick={p.onDouble} />
						</>
					)}
					{m.kind === "seg" && (
						<Word label="Przerywana" on={!!m.dashed} onClick={p.onDash} />
					)}
					<button type="button" onClick={p.onRemove}>
						<Icon name="trash" />
						Usuń
					</button>
				</div>
			)}
			<div class="space-strip-hint" aria-live="polite">
				{p.hint}
			</div>
		</div>
	);
}
