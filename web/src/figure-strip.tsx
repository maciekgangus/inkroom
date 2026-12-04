import type { Mark } from "./board/fig-marks";
import { MARK_COLORS } from "./board/fig-mode";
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

/** The bar of the mode of points and segments on a figure (R-157). */
export function FigureStrip(p: Props) {
	const m = p.selected;
	const field = m?.kind === "pt" ? "Litera punktu" : "Podpis odcinka";
	const value = m ? (m.kind === "pt" ? m.name : (m.label ?? "")) : "";
	return (
		<div class="figure-strip" role="toolbar" aria-label="Punkty i kąty">
			<div class="figure-strip-line">
				<button type="button" onClick={p.onLabels}>
					Litery
				</button>
				<button
					type="button"
					aria-pressed={p.tool === "move"}
					onClick={() => p.onTool(p.tool === "move" ? "draw" : "move")}
				>
					Przesuń
				</button>
				{p.finger && (
					<button
						type="button"
						aria-pressed={p.finger.on}
						onClick={() => p.finger?.set(!p.finger.on)}
					>
						Palec rysuje
					</button>
				)}
				<button type="button" class="figure-strip-done" onClick={p.onDone}>
					Gotowe
				</button>
			</div>
			<div class="figure-strip-line">
				{MARK_COLORS.map((c) => (
					<button
						type="button"
						key={c}
						class="figure-strip-color"
						aria-label={`kolor ${c}`}
						aria-pressed={(m?.color ?? p.color) === c}
						style={{ "--swatch": c }}
						onClick={() => p.onColor(c)}
					/>
				))}
			</div>
			{m ? (
				<div class="figure-strip-line">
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
						<button type="button" aria-pressed={!!m.dashed} onClick={p.onDash}>
							Przerywana
						</button>
					)}
					<button type="button" onClick={p.onRemove}>
						Usuń
					</button>
				</div>
			) : (
				<div class="figure-strip-hint">
					{p.tool === "move"
						? "Przeciągnij punkt, aby go przesunąć"
						: "Dotknij, aby postawić punkt. Przeciągnij, aby połączyć."}
				</div>
			)}
		</div>
	);
}
