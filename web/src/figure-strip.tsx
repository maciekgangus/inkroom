import { useState } from "preact/hooks";
import { CONSTRUCTIONS, type ConName } from "./board/fig-cons";
import type { Mark } from "./board/fig-marks";
import { type FigureTool, MARK_COLORS } from "./board/fig-mode";
import { Icon, type IconName } from "./icon";
import "./space-strip.css";
import "./figure-strip.css";

/** The letters and signs of angles, hard to type on a tablet. */
const ANGLE_NAMES = ["α", "β", "γ", "δ"];

interface Props {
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
	on,
	onClick,
}: {
	icon: IconName;
	label: string;
	on?: boolean;
	onClick(): void;
}) {
	return (
		<button
			type="button"
			class={`figure-tile${on ? " active" : ""}`}
			aria-pressed={on}
			onClick={onClick}
		>
			<Icon name={icon} />
			<span>{label}</span>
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
	const m = p.selected;
	const field = m ? FIELDS[m.kind] : "";
	const value = m ? nameOf(m) : "";
	const building = p.tool in CONSTRUCTIONS;
	const [listed, setListed] = useState(false);
	const open = listed || building;
	const toggle = (tool: FigureTool) => {
		setListed(false);
		p.onTool(p.tool === tool ? "draw" : tool);
	};
	return (
		<div
			class="space-strip figure-strip"
			role="toolbar"
			aria-label="Punkty i kąty"
		>
			<div class="space-strip-line">
				<Tile icon="tag" label="Litery" onClick={p.onLabels} />
				<Tile
					icon="con-ang"
					label="Kąt"
					on={p.tool === "angle"}
					onClick={() => toggle("angle")}
				/>
				<Tile
					icon="con-tick"
					label="Kreski"
					on={p.tool === "tick"}
					onClick={() => toggle("tick")}
				/>
				<Tile
					icon="con-build"
					label="Konstrukcje"
					on={open}
					onClick={() => {
						setListed(!open);
						if (building) p.onTool("draw");
					}}
				/>
				<Tile
					icon="con-move"
					label="Przesuń"
					on={p.tool === "move"}
					onClick={() => toggle("move")}
				/>
				<Tile
					icon="width"
					label="Miary"
					on={p.measures}
					onClick={p.onMeasures}
				/>
				{p.finger && (
					<Tile
						icon="pan"
						label="Palec rysuje"
						on={p.finger.on}
						onClick={() => p.finger?.set(!p.finger.on)}
					/>
				)}
			</div>
			{open && (
				<div class="space-strip-line figure-strip-row">
					{p.tools.map((t) => (
						<button
							type="button"
							key={t}
							class={p.tool === t ? "active" : ""}
							aria-pressed={p.tool === t}
							onClick={() => p.onTool(p.tool === t ? "draw" : t)}
						>
							{CONSTRUCTIONS[t].label}
						</button>
					))}
				</div>
			)}
			<div class="space-strip-line figure-strip-row">
				<div class="space-strip-colors">
					{MARK_COLORS.map((c) => {
						const on = (m?.color ?? p.color) === c;
						return (
							<button
								type="button"
								key={c}
								class={`swatch${on ? " active" : ""}`}
								aria-label={`kolor ${c}`}
								aria-pressed={on}
								style={{ "--swatch": c }}
								onClick={() => p.onColor(c)}
							/>
						);
					})}
				</div>
				<span class="space-strip-sep" />
				<button type="button" class="done" onClick={p.onDone}>
					Gotowe
				</button>
			</div>
			{m && (
				<div class="space-strip-line figure-strip-row figure-strip-selected">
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
								<button
									type="button"
									key={n}
									class={m.name === n ? "active" : ""}
									onClick={() => p.onRename(m.name === n ? "" : n)}
								>
									{n}
								</button>
							))}
							<button
								type="button"
								class={m.double ? "active" : ""}
								aria-pressed={!!m.double}
								onClick={p.onDouble}
							>
								Podwójny łuk
							</button>
						</>
					)}
					{m.kind === "seg" && (
						<button
							type="button"
							class={m.dashed ? "active" : ""}
							aria-pressed={!!m.dashed}
							onClick={p.onDash}
						>
							<Icon name="style-dashed" />
							Przerywana
						</button>
					)}
					<button type="button" onClick={p.onRemove}>
						<Icon name="trash" />
						Usuń
					</button>
				</div>
			)}
			{(!m || (p.tool !== "draw" && p.tool !== "move")) && (
				<div class="space-strip-hint" aria-live="polite">
					{p.hint}
				</div>
			)}
		</div>
	);
}
