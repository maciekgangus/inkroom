import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Settings } from "./board/controller";
import { SHAPE_GROUPS, SHAPES, saveShape } from "./board/shapes";
import { ColorWell } from "./color-well";
import { CustomColor } from "./custom-color";
import { closeOnDismiss } from "./dismiss";
import { getExtraColor, setExtraColor } from "./extra-color";
import { cardShift } from "./floating-panel";
import { Icon } from "./icon";
import { ImageControls, type ImageControlsProps } from "./image-controls";
import { ShapeIcon } from "./shape-icon";
import { saveSnapShapes } from "./shape-snap";
import { toolKey } from "./shortcuts";
import { StrokeControls } from "./stroke-controls";
import { displayColor, useTheme } from "./theme";
import {
	HIGHLIGHTER_MORE_COLORS,
	HIGHLIGHTER_QUICK_COLORS,
	rememberArrow,
	rememberColor,
	rememberLineStyle,
	rememberOpacity,
	rememberSize,
	switchTool,
} from "./tool-style";
import { useToolbarLayout } from "./toolbar-layout";

export const COLORS = ["#111111", "#d32f2f", "#1976d2", "#388e3c", "#f57c00"];
/** The colours at hand in the bar; the rest of COLORS and MORE_COLORS are behind the plus. */
export const QUICK_COLORS = COLORS.slice(0, 3);
/** Extra colours behind the palette button (R-025). */
export const MORE_COLORS = [
	"#6b7280",
	"#8d5a2b",
	"#e91e63",
	"#c026d3",
	"#7c3aed",
	"#3f51b5",
	"#0ea5e9",
	"#0d9488",
	"#22c55e",
	"#84cc16",
	"#eab308",
	"#ff7043",
];
export { SIZES } from "./stroke-controls";
export { HIGHLIGHTER_MORE_COLORS, HIGHLIGHTER_QUICK_COLORS };

export type PenTool = "pen" | "highlighter" | "laser";

export const PEN_TOOLS: { tool: PenTool; label: string }[] = [
	{ tool: "pen", label: "Pióro" },
	{ tool: "highlighter", label: "Zakreślacz" },
	{ tool: "laser", label: "Wskaźnik" },
];

const isPenTool = (t: Settings["tool"]): t is PenTool =>
	t === "pen" || t === "highlighter" || t === "laser";

interface Props {
	settings: Settings;
	/** True while something is selected: the properties panel then owns colour and size. */
	hasSelection?: boolean;
	/** The image group (add, and on a tablet paste and delete); left out, there is none. */
	images?: ImageControlsProps;
	/** Called after the tool changed, so the board can show the matching cursor at once. */
	onToolChange?: () => void;
	onUndo: () => void;
	onRedo: () => void;
}

const TOOLS: { tool: Settings["tool"]; label: string }[] = [
	{ tool: "select", label: "Zaznacz" },
	{ tool: "pen", label: "Pióro" },
	{ tool: "eraser", label: "Gumka" },
	{ tool: "pan", label: "Ręka" },
	{ tool: "line", label: "Linia" },
	{ tool: "shape", label: "Kształty" },
	{ tool: "plane", label: "Układ współrzędnych" },
	{ tool: "space", label: "Przestrzeń 3D" },
	{ tool: "text", label: "Tekst" },
];

/** Tools that draw something in the chosen colour. */
const colourTools: Settings["tool"][] = [
	"pen",
	"highlighter",
	"line",
	"shape",
	"text",
	"plane",
	"space",
];

/** Tool palette: tools, color, size, undo/redo. Mutates `settings` in place. */
export function Toolbar({
	settings,
	hasSelection = false,
	images,
	onToolChange,
	onUndo,
	onRedo,
}: Props) {
	const [, rerender] = useState(0);
	const set = (patch: Partial<Settings>) => {
		const { tool, color, ...rest } = patch;
		Object.assign(settings, rest);
		if (tool) switchTool(settings, tool);
		// A colour picked together with a tool is the one chosen, not the one the tool had (R-097).
		if (color) {
			settings.color = color;
			rememberColor(settings.tool, color);
		}
		if (patch.lineStyle) rememberLineStyle(settings.tool, patch.lineStyle);
		if (patch.arrow) rememberArrow(patch.arrow);
		// Thickness and opacity are kept for the tool at once, so they survive a reload (R-097).
		if (patch.size !== undefined) rememberSize(settings.tool, patch.size);
		if (patch.opacity !== undefined)
			rememberOpacity(settings.tool, patch.opacity);
		if (patch.snapShapes !== undefined) saveSnapShapes(patch.snapShapes);
		rerender((n) => n + 1);
		if (patch.tool) onToolChange?.();
	};
	const layout = useToolbarLayout();
	const compact = layout !== "full";
	const [settingsOpen, setSettingsOpen] = useState(false);
	// The list of settings belongs to the narrow bar: Escape or a press outside closes it. Set up
	// at once (not after the next paint), so a key pressed right after it opens already counts.
	useLayoutEffect(() => {
		if (!compact || !settingsOpen) return;
		return closeOnDismiss(".settings-wrap", () => setSettingsOpen(false));
	}, [compact, settingsOpen]);
	const [paletteOpen, setPaletteOpen] = useState(false);
	const paletteRef = useRef<HTMLDivElement>(null);
	// A palette that would stick out of the screen is moved back; its arrow still points at the place.
	useLayoutEffect(() => {
		const el = paletteRef.current;
		if (!paletteOpen || !el) return;
		el.style.setProperty("--shift", "0px");
		const r = el.getBoundingClientRect();
		el.style.setProperty(
			"--shift",
			`${cardShift(r.left, r.right, innerWidth)}px`,
		);
	}, [paletteOpen]);
	// The palette shuts on Escape and on a press outside it and its fourth place (which toggles it).
	useLayoutEffect(() => {
		if (!paletteOpen) return;
		return closeOnDismiss(".palette, .swatch.more", () =>
			setPaletteOpen(false),
		);
	}, [paletteOpen]);
	const [penOpen, setPenOpen] = useState(false);
	const lastPenRef = useRef<PenTool>(
		isPenTool(settings.tool) ? settings.tool : "pen",
	);
	if (isPenTool(settings.tool)) lastPenRef.current = settings.tool;
	const activePen = lastPenRef.current;
	const penListOpen = penOpen && isPenTool(settings.tool);
	useEffect(() => {
		if (!isPenTool(settings.tool) && penOpen) setPenOpen(false);
	}, [settings.tool, penOpen]);
	useEffect(() => {
		if (!penListOpen) return;
		return closeOnDismiss(".pen-wrap", () => setPenOpen(false));
	}, [penListOpen]);

	const [shapesOpen, setShapesOpen] = useState(false);
	// The list belongs to the shape tool: leaving it closes the list.
	const listOpen = shapesOpen && settings.tool === "shape";
	useEffect(() => {
		if (!listOpen) return;
		return closeOnDismiss(".shape-wrap", () => setShapesOpen(false));
	}, [listOpen]);
	const theme = useTheme();
	const on = (active: boolean) => (active ? "active" : "");
	const drawing = colourTools.includes(settings.tool);
	const isHighlighter = settings.tool === "highlighter";
	const quickColors = isHighlighter ? HIGHLIGHTER_QUICK_COLORS : QUICK_COLORS;
	const moreColors = isHighlighter
		? HIGHLIGHTER_MORE_COLORS
		: [...COLORS.slice(3), ...MORE_COLORS];
	const allColors = isHighlighter
		? [...HIGHLIGHTER_QUICK_COLORS, ...HIGHLIGHTER_MORE_COLORS]
		: [...COLORS, ...MORE_COLORS];
	const extraKind = isHighlighter ? "highlighter" : "pen";
	const custom = !quickColors.includes(settings.color);
	// Picking a colour while erasing or panning goes back to the pen; highlighter, shapes and text stay.
	const pick = (color: string) => {
		// A colour from beyond the quick ones is kept in the fourth slot (R-079, R-131).
		if (!quickColors.includes(color)) setExtraColor(color, extraKind);
		set({
			color,
			tool: colourTools.includes(settings.tool) ? settings.tool : "pen",
		});
	};
	const extra = custom ? settings.color : getExtraColor(extraKind);
	const swatch = (c: string, after?: () => void) => (
		<button
			type="button"
			key={c}
			aria-label={`color ${c}`}
			title={
				quickColors.includes(c)
					? `Kolor ${quickColors.indexOf(c) + 1} (klawisz ${quickColors.indexOf(c) + 1})`
					: undefined
			}
			aria-pressed={drawing && settings.color === c}
			class={`swatch ${on(drawing && settings.color === c)}`}
			style={{ background: displayColor(c, theme) }}
			onClick={() => {
				pick(c);
				after?.();
			}}
		/>
	);

	// The tile for any other colour and its picker, in the palette and in the list of settings.
	const [picking, setPicking] = useState(false);
	useEffect(() => {
		if (!paletteOpen && !settingsOpen) setPicking(false);
	}, [paletteOpen, settingsOpen]);
	const customColor = (
		<CustomColor
			label="custom color"
			current={settings.color}
			own={!allColors.includes(settings.color)}
			display={(c) => displayColor(c, theme)}
			open={picking}
			onToggle={() => setPicking(!picking)}
			onInput={pick}
			onChange={pick}
		/>
	);

	return (
		<div class={`toolbar ${layout === "rail" ? "rail" : ""}`}>
			<div class="group">
				{TOOLS.map(({ tool, label }) => {
					if (tool === "pen") {
						const penActive = isPenTool(settings.tool);
						const penMeta =
							PEN_TOOLS.find((p) => p.tool === activePen) ?? PEN_TOOLS[0];
						const penKey = toolKey(activePen);
						return (
							<div class="pen-wrap" key="pen">
								<button
									type="button"
									aria-label={activePen}
									aria-pressed={penActive}
									aria-expanded={penListOpen}
									aria-haspopup="menu"
									title={
										penKey
											? `${penMeta.label} (${penKey.label})`
											: penMeta.label
									}
									class={`${on(penActive)} has-list`}
									onClick={() => {
										setShapesOpen(false);
										if (isPenTool(settings.tool)) {
											setPenOpen((o) => !o);
											return;
										}
										setPenOpen(false);
										set({ tool: lastPenRef.current });
									}}
								>
									<Icon name={activePen} />
								</button>
								{penListOpen && (
									<div class="pen-list" role="menu">
										{PEN_TOOLS.map((p) => {
											const k = toolKey(p.tool);
											return (
												<button
													type="button"
													role="menuitem"
													key={p.tool}
													aria-label={`pen mode ${p.tool}`}
													title={k ? `${p.label} (${k.label})` : p.label}
													class={on(settings.tool === p.tool)}
													onClick={() => {
														setPenOpen(false);
														set({ tool: p.tool });
													}}
												>
													<Icon name={p.tool} />
													<span>{p.label}</span>
													{k && <span class="menu-key">{k.label}</span>}
												</button>
											);
										})}
									</div>
								)}
							</div>
						);
					}
					const isShapeTool = tool === "shape";
					const current =
						SHAPES.find((s) => s.kind === (settings.shape ?? "rect")) ??
						SHAPES[0];
					const button = (
						<button
							type="button"
							key={tool}
							aria-label={tool}
							aria-pressed={settings.tool === tool}
							aria-expanded={isShapeTool ? listOpen : undefined}
							title={
								toolKey(tool) ? `${label} (${toolKey(tool)?.label})` : label
							}
							class={`${on(settings.tool === tool)}${isShapeTool ? " has-list" : ""}`}
							onClick={() => {
								setPenOpen(false);
								// The shape button opens its list when the tool is already on.
								if (isShapeTool && settings.tool === "shape") {
									setShapesOpen(!shapesOpen);
									return;
								}
								setShapesOpen(false);
								set({ tool });
							}}
						>
							{isShapeTool ? (
								<ShapeIcon kind={current.kind} />
							) : (
								<Icon name={tool} />
							)}
						</button>
					);
					if (!isShapeTool) return button;
					return (
						<div class="shape-wrap" key={tool}>
							{button}
							{listOpen && (
								<div class="shape-list" role="menu">
									{SHAPE_GROUPS.map((group) => (
										<div class="shape-group" key={group.title}>
											<div class="shape-group-title">{group.title}</div>
											<div class="shape-grid">
												{group.shapes.map((s) => (
													<button
														type="button"
														role="menuitem"
														key={s.kind}
														aria-label={`shape ${s.kind}`}
														title={s.label}
														class={on(s.kind === current.kind)}
														onClick={() => {
															saveShape(s.kind);
															setShapesOpen(false);
															set({ shape: s.kind, tool: "shape" });
														}}
													>
														<ShapeIcon kind={s.kind} />
													</button>
												))}
											</div>
										</div>
									))}
								</div>
							)}
						</div>
					);
				})}
			</div>
			{compact ? (
				<div class={`group${hasSelection ? " dimmed" : ""}`}>
					<div class="flyout-wrap settings-wrap">
						<button
							type="button"
							aria-label="pen settings"
							aria-expanded={settingsOpen}
							title="Kolor, grubość i styl"
							class={`has-list settings-button ${on(settingsOpen)}`}
							onClick={() => setSettingsOpen(!settingsOpen)}
						>
							<span
								class="settings-color"
								style={{ background: displayColor(settings.color, theme) }}
							/>
							<span
								class="settings-width"
								style={{ height: `${Math.min(8, settings.size * 2 + 1)}px` }}
							/>
						</button>
						{settingsOpen && (
							<div class="settings-list">
								<span class="settings-title">Kolor</span>
								<div class="settings-colors">
									{allColors.map((c) =>
										swatch(c, () => setSettingsOpen(false)),
									)}
									{customColor}
								</div>
								<span class="settings-title">Grubość</span>
								<StrokeControls settings={settings} onChange={set} inline />
							</div>
						)}
					</div>
				</div>
			) : (
				<>
					<div class={`group${hasSelection ? " dimmed" : ""}`}>
						{quickColors.map((c) => swatch(c, () => setPaletteOpen(false)))}
						<div class="flyout-wrap palette-wrap">
							<button
								type="button"
								aria-label="more colors"
								aria-pressed={drawing && custom}
								aria-expanded={paletteOpen}
								aria-haspopup="true"
								title={
									extra
										? "Więcej kolorów: ostatni dodatkowy kolor (klawisz 4); jeszcze raz otwiera paletę"
										: "Więcej kolorów"
								}
								class={`swatch more has-list ${on(drawing && custom)}`}
								style={
									extra ? { "--well": displayColor(extra, theme) } : undefined
								}
								onClick={() => {
									// The kept colour is picked first; pressed again, it opens the palette.
									if (!custom && extra) {
										pick(extra);
										setPaletteOpen(false);
									} else setPaletteOpen(!paletteOpen);
								}}
							>
								<ColorWell empty={!extra} />
							</button>
							{paletteOpen && (
								<div class="palette" ref={paletteRef}>
									{moreColors.map((c) =>
										swatch(c, () => setPaletteOpen(false)),
									)}
									<span class="palette-rule" aria-hidden="true" />
									{customColor}
								</div>
							)}
						</div>
					</div>
					<div class={`group${hasSelection ? " dimmed" : ""}`}>
						<StrokeControls settings={settings} onChange={set} />
					</div>
				</>
			)}
			{images && <ImageControls {...images} />}
			<div class="group">
				<button
					type="button"
					aria-label="undo"
					title="Cofnij (Ctrl+Z)"
					onClick={onUndo}
				>
					<Icon name="undo" />
				</button>
				<button
					type="button"
					aria-label="redo"
					title="Ponów (Ctrl+Y / Ctrl+Shift+Z)"
					onClick={onRedo}
				>
					<Icon name="redo" />
				</button>
			</div>
		</div>
	);
}
