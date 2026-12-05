import type { Mark } from "./board/fig-marks";
import { MARK_COLORS } from "./board/fig-mode";
import { Icon, type IconName } from "./icon";
import "./space-strip.css";
import "./figure-strip.css";

interface Props {
	tool: "draw" | "move";
	color: string;
	selected: Mark | null;
	/** Offered on a touch screen: lets a finger draw where there is no pen. */
	finger?: { on: boolean; set(on: boolean): void };
	onLabels(): void;
	onTool(tool: "draw" | "move"): void;
	onColor(color: string): void;
	onRename(text: string): void;
	onDash(): void;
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

/** The bar of the mode of points and segments on a figure (R-158). */
export function FigureStrip(p: Props) {
	const m = p.selected;
	const field = m?.kind === "pt" ? "Litera punktu" : "Podpis odcinka";
	const value = m ? (m.kind === "pt" ? m.name : (m.label ?? "")) : "";
	return (
		<div
			class="space-strip figure-strip"
			role="toolbar"
			aria-label="Punkty i kąty"
		>
			<div class="space-strip-line">
				<Tile icon="tag" label="Litery" onClick={p.onLabels} />
				<Tile
					icon="con-move"
					label="Przesuń"
					on={p.tool === "move"}
					onClick={() => p.onTool(p.tool === "move" ? "draw" : "move")}
				/>
				{p.finger && (
					<Tile
						icon="pan"
						label="Palec rysuje"
						on={p.finger.on}
						onClick={() => p.finger?.set(!p.finger.on)}
					/>
				)}
				<span class="space-strip-sep" />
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
			{m ? (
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
			) : (
				<div class="space-strip-hint">
					{p.tool === "move"
						? "Przeciągnij punkt, aby go przesunąć"
						: "Dotknij, aby postawić punkt. Przeciągnij, aby połączyć."}
				</div>
			)}
		</div>
	);
}
