import type { ComponentChildren } from "preact";
import type { Stroke } from "./board/board";
import {
	capabilities,
	dashOptions,
	planeOf,
	type StylePatch,
	spaceOf,
	styleOf,
} from "./board/style";
import type { Rect } from "./board/viewport";
import { ColorRow } from "./color-row";
import {
	heldOffset,
	isVisible,
	menuPlace,
	panelTitle,
	pickSide,
	type Side,
	sidePosition,
} from "./floating-panel";
import { FunctionEditor } from "./function-editor";
import { Icon } from "./icon";
import { Slider } from "./slider";
import { SpaceControls } from "./space-controls";
import "./properties-panel.css";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
	ARROW_CHOICES,
	LINE_STYLES,
	PEN_DOTS,
	SIZES,
	WIDTH_SHOWN,
} from "./stroke-controls";

/** The menu's width (up to 320px) with room to spare, for choosing its side. */
const MENU_WIDTH = 340;
/** The same for a coordinate plane, whose menu is wider (up to 400px) for its formulas. */
const WIDE_MENU_WIDTH = 420;
/** The side of the tile that opens the menu again (44px on a touch screen). */
const TILE = 44;

/** Where the column of tools on the left edge of an upright tablet ends (R-082), or 0 without it. */
const railEnd = (): number => {
	const rail = document.querySelector(".toolbar.rail");
	return rail ? Math.ceil(rail.getBoundingClientRect().right) + 8 : 0;
};

interface Props {
	/** The selected elements; the panel shows the values of the first. */
	elements: Stroke[];
	colors: string[];
	/** The whole palette offered under the current colour; defaults to `colors`. */
	palette?: string[];
	/** How a stored colour is shown (dark mode swaps black and white); defaults to as is. */
	display?: (color: string) => string;
	/**
	 * Where the object being edited is on screen. With it the panel is attached to the object
	 * (R-042); without it, it sits in the corner.
	 */
	anchor?: Rect | null;
	/** A change that is still being made (a slider moving): shown, but not yet final. */
	onPreview?: (patch: StylePatch) => void;
	/** Puts the panel away until something else is selected (the cross in its title). */
	onClose?: () => void;
	/** Shut: only a small tile is left by the object; pressing it calls `onExpand` (R-060). */
	collapsed?: boolean;
	onExpand?: () => void;
	/** A final change: a click, or a slider released. */
	onChange: (patch: StylePatch) => void;
	/** For a flat figure (R-158): begins drawing points and segments on it. */
	onMarks?: () => void;
	/** For a 3D sheet (R-132): begins turning it. */
	onTurn?: () => void;
	/** Begins putting points on a coordinate plane's graphs (R-162). */
	onPoints?: () => void;
	/** Begins turning a 3D sheet with its shape's handles (R-134). */
	onReshape?: () => void;
	/** For a 3D sheet: switches its perspective (part of the shared view, no undo step). */
	onPersp?: (on: boolean) => void;
}

/** Edits the style of the selection: colour, width, line style, fill and opacity. */
export function PropertiesPanel({
	elements,
	colors,
	palette,
	display = (c) => c,
	anchor = null,
	onPreview = () => {},
	onClose,
	collapsed = false,
	onExpand,
	onChange,
	onMarks,
	onTurn,
	onReshape,
	onPersp,
	onPoints,
}: Props) {
	const ref = useRef<HTMLDivElement>(null);
	/** How far the menu has been dragged from its place by the object: for the moment only. */
	const [moved, setMoved] = useState({ x: 0, y: 0, key: "" });
	/** Where a drag of the title began: the pointer and the offset then. */
	const drag = useRef<{
		x: number;
		y: number;
		from: { x: number; y: number };
	} | null>(null);
	const [size, setSize] = useState({ w: 0, h: 0 });
	/**
	 * Where the menu is held while a slider in it is being moved (pointer down on it until up, or the
	 * keys on it until a pause): a slider that makes the object grow must not take the menu from under
	 * the hand. `latest` is what the last render worked out, for the hold to start and end from.
	 */
	const held = useRef<{ left: number; top: number; key: string } | null>(null);
	const latest = useRef<{
		at: { left: number; top: number } | null;
		spot: { left: number; top: number } | null;
		key: string;
	}>({ at: null, spot: null, key: "" });
	const pause = useRef<number | undefined>(undefined);
	const [, redraw] = useState(0);
	useEffect(() => () => window.clearTimeout(pause.current), []);
	// Shut and opened again, or on another object, the menu is back by its object (R-060): the move
	// belongs to the object and to one opening of the menu (the key changes with each).
	const turn = useRef({ collapsed, n: 0 });
	if (turn.current.collapsed !== collapsed)
		turn.current = { collapsed, n: turn.current.n + 1 };
	const opening = turn.current.n;
	const objectKey = `${elements.map((e) => e.id).join(",")}|${opening}`;
	const offset = moved.key === objectKey ? moved : { x: 0, y: 0 };
	// Measured after every render, as the panel grows and shrinks with what it offers.
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		const [w, h] = [el.offsetWidth, el.offsetHeight];
		if (w !== size.w || h !== size.h) setSize({ w, h });
	});
	/** The side of the object the menu and its tile stand on: chosen once per object. */
	const sideOf = useRef<{ key: string; side: Side } | null>(null);
	if (elements.length === 0) return null;
	const view = { w: innerWidth, h: innerHeight };
	const ids = elements.map((e) => e.id).join(",");
	if (anchor && sideOf.current?.key !== ids)
		sideOf.current = {
			key: ids,
			side: pickSide(
				anchor,
				capabilities(elements).plane ? WIDE_MENU_WIDTH : MENU_WIDTH,
				view,
			),
		};
	const side = sideOf.current?.side ?? "right";
	// An object that is off the screen takes its menu and tile with it.
	if (anchor && !isVisible(anchor, view)) return null;
	if (collapsed) {
		const spot = anchor
			? sidePosition(anchor, { w: TILE, h: TILE }, view, side, railEnd())
			: null;
		return (
			<button
				type="button"
				class="panel-tile"
				aria-label="Pokaż menu obiektu"
				title="Pokaż menu obiektu"
				style={
					spot
						? {
								left: `${spot.left}px`,
								top: `${spot.top}px`,
							}
						: undefined
				}
				onMouseDown={(e) => e.preventDefault()}
				onClick={onExpand}
			>
				<Icon name="sliders" />
			</button>
		);
	}
	const spot = anchor
		? sidePosition(anchor, size, view, side, railEnd())
		: null;
	if (held.current && held.current.key !== objectKey) held.current = null;
	const at = menuPlace(spot, offset, held.current);
	latest.current = {
		at: spot ? { left: spot.left + offset.x, top: spot.top + offset.y } : null,
		spot,
		key: objectKey,
	};
	/** Takes hold of the menu's place: from now on the object's growing does not move it. */
	const hold = () => {
		if (held.current || !latest.current.at) return;
		held.current = { ...latest.current.at, key: latest.current.key };
	};
	/** Lets go: the menu stays where it is held and follows its object from there. */
	const letGo = () => {
		window.clearTimeout(pause.current);
		// A moment after the hand lets go: the change that follows the release has been drawn by then.
		pause.current = window.setTimeout(() => {
			const h = held.current;
			held.current = null;
			const { spot: now, key } = latest.current;
			if (h && now && h.key === key) setMoved({ ...heldOffset(h, now), key });
			else redraw((n) => n + 1);
		}, 60);
	};
	const isSlider = (t: EventTarget | null) =>
		t instanceof HTMLInputElement && t.type === "range";
	const can = capabilities(elements);
	const now = styleOf(elements);
	const plane = planeOf(elements);
	const on = (active: boolean) => (active ? "active" : "");
	const sizeAndOpacity = (
		<>
			{can.size &&
				(can.textOnly ? (
					<Slider
						icon="text"
						label="prop font size"
						min={8}
						max={200}
						value={now.fontSize}
						unit=" px"
						onInput={(v) => onPreview({ fontSize: v })}
						onChange={(v) => onChange({ fontSize: v })}
					/>
				) : (
					<Slider
						icon="width"
						label="prop size"
						min={0.25 * WIDTH_SHOWN}
						max={50 * WIDTH_SHOWN}
						step={0.25 * WIDTH_SHOWN}
						inputStep={0.1}
						value={now.size * WIDTH_SHOWN}
						unit=" px"
						editable
						onInput={(v) => onPreview({ size: v / WIDTH_SHOWN })}
						onChange={(v) => onChange({ size: v / WIDTH_SHOWN })}
					/>
				))}
			<Slider
				icon="opacity"
				label="prop opacity"
				min={1}
				max={100}
				value={Math.round(now.opacity * 100)}
				unit="%"
				onInput={(v) => onPreview({ opacity: v / 100 })}
				onChange={(v) => onChange({ opacity: v / 100 })}
			/>
		</>
	);

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: the handler only keeps the focus where it is
		<div
			ref={ref}
			class={`properties${can.plane ? " wide" : ""}${at ? " floating" : ""}`}
			style={
				at
					? {
							left: `${at.left}px`,
							top: `${at.top}px`,
							visibility: size.w === 0 ? "hidden" : undefined,
						}
					: undefined
			}
			onPointerDownCapture={(e) => {
				if (!isSlider(e.target)) return;
				hold();
				const end = () => {
					window.removeEventListener("pointerup", end);
					window.removeEventListener("pointercancel", end);
					letGo();
				};
				window.addEventListener("pointerup", end);
				window.addEventListener("pointercancel", end);
			}}
			onKeyDownCapture={(e) => {
				if (!isSlider(e.target)) return;
				hold();
				letGo();
			}}
			// A click on a button must not take the focus from a text field being edited; a list must
			// still open (prevented, it never does).
			onMouseDown={(e) => {
				const tag = (e.target as HTMLElement).tagName;
				if (tag !== "INPUT" && tag !== "SELECT") e.preventDefault();
			}}
		>
			<div
				class="panel-title"
				onPointerDown={(e) => {
					if ((e.target as HTMLElement).closest(".panel-close")) return;
					drag.current = { x: e.clientX, y: e.clientY, from: offset };
					(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
				}}
				onPointerMove={(e) => {
					const d = drag.current;
					if (d)
						setMoved({
							x: d.from.x + e.clientX - d.x,
							y: d.from.y + e.clientY - d.y,
							key: objectKey,
						});
				}}
				onPointerUp={() => {
					drag.current = null;
				}}
				onPointerCancel={() => {
					drag.current = null;
				}}
			>
				<span>{panelTitle(elements)}</span>
				{onClose && (
					<button
						type="button"
						class="panel-close icon"
						aria-label="close panel"
						title="Zamknij"
						onClick={onClose}
					>
						<Icon name="close" />
					</button>
				)}
			</div>
			<div class="panel-body">
				{onMarks && (
					<div class="prop-group">
						<button type="button" class="space-turn" onClick={onMarks}>
							<Icon name="con-ang" />
							Punkty i kąty
						</button>
					</div>
				)}
				{can.space && (
					<SpaceControls
						space={spaceOf(elements)}
						display={display}
						onPreview={onPreview}
						onChange={onChange}
						onTurn={onTurn}
						onReshape={onReshape}
						onPersp={onPersp}
					/>
				)}
				{can.plane && (
					<Group sliders>
						<Slider
							icon="grid"
							label="prop cell"
							min={10}
							max={200}
							step={5}
							// The wheel and the fingers zoom a graph by any amount (R-126): shown whole.
							value={Math.round(plane.cell)}
							unit=" j."
							onInput={(v) => onPreview({ cell: v })}
							onChange={(v) => onChange({ cell: v })}
						/>
						{sizeAndOpacity}
					</Group>
				)}
				{can.plane && (plane.view[0] !== 0 || plane.view[1] !== 0) && (
					<Group>
						<button
							type="button"
							class="plane-home"
							aria-label="prop view home"
							title="Początek układu z powrotem na środku arkusza"
							onClick={() => onChange({ view: [0, 0] })}
						>
							Wróć do (0, 0)
						</button>
					</Group>
				)}
				{can.color && (
					<Group>
						<span class="prop-label">{can.fill ? "Kontur" : "Kolor"}</span>
						<ColorRow
							prefix="prop color"
							current={now.color}
							colors={palette ?? colors}
							display={display}
							onPreview={(c) => onPreview({ color: c })}
							onPick={(c) => c !== null && onChange({ color: c })}
						/>
					</Group>
				)}
				{can.fill && (
					<Group>
						<span class="prop-label">Wypełnienie</span>
						<ColorRow
							prefix="prop fill"
							allowNone
							current={now.fill}
							colors={palette ?? colors}
							display={display}
							onPreview={(c) => onPreview({ fill: c })}
							onPick={(c) => onChange({ fill: c })}
						/>
					</Group>
				)}
				{((can.size && !can.textOnly && !can.plane) || can.dash) && (
					<Group options>
						{can.size &&
							!can.textOnly &&
							!can.plane &&
							SIZES.map((s, i) => (
								<button
									type="button"
									key={s}
									class={`icon ${on(now.size === s)}`}
									aria-label={`prop size ${s}`}
									aria-pressed={now.size === s}
									title={`Grubość ${s * WIDTH_SHOWN} px`}
									onClick={() => onChange({ size: s })}
								>
									<span
										class="dot"
										style={{
											width: `${PEN_DOTS[i]}px`,
											height: `${PEN_DOTS[i]}px`,
										}}
									/>
								</button>
							))}
						{can.size && !can.textOnly && !can.plane && can.dash && (
							<span class="prop-sep" />
						)}
						{can.dash &&
							LINE_STYLES.filter((s) =>
								dashOptions(elements).includes(s.style),
							).map((s) => (
								<button
									type="button"
									key={s.style}
									title={s.label}
									aria-label={`prop dash ${s.style}`}
									aria-pressed={now.dash === s.style}
									class={`icon ${on(now.dash === s.style)}`}
									onClick={() => onChange({ dash: s.style })}
								>
									<Icon name={s.icon} />
								</button>
							))}
					</Group>
				)}
				{/* The heads have a row of their own: with the widths and styles they do not fit. */}
				{can.arrow && (
					<Group options>
						{ARROW_CHOICES.map((a) => (
							<button
								type="button"
								key={a.arrow}
								title={a.label}
								aria-label={`prop arrow ${a.arrow}`}
								aria-pressed={now.arrow === a.arrow}
								class={`icon ${on(now.arrow === a.arrow)}`}
								onClick={() => onChange({ arrow: a.arrow })}
							>
								<Icon name={a.icon} />
							</button>
						))}
					</Group>
				)}
				{!can.plane && <Group sliders>{sizeAndOpacity}</Group>}
				{can.numbers && !can.plane && (
					<Group>
						<button
							type="button"
							aria-label="prop numbers"
							aria-pressed={now.numbered}
							title="Numeracja 1 2 3"
							class={`icon digits ${on(now.numbered)}`}
							onClick={() => onChange({ numbered: !now.numbered })}
						>
							123
						</button>
					</Group>
				)}
				{can.plane && (
					<>
						<Group split>
							<div class="prop-cluster">
								<button
									type="button"
									aria-label="prop grid"
									aria-pressed={plane.grid}
									title="Siatka"
									class={`icon ${on(plane.grid)}`}
									onClick={() => onChange({ grid: !plane.grid })}
								>
									<Icon name="grid" />
								</button>
								<button
									type="button"
									aria-label="prop axes"
									aria-pressed={plane.showAxes}
									title="Osie"
									class={`icon ${on(plane.showAxes)}`}
									onClick={() => onChange({ showAxes: !plane.showAxes })}
								>
									<Icon name="axes" />
								</button>
							</div>
							<span class="prop-sep" />
							<div class="prop-cluster">
								{(
									[
										["numbers", "123", "Numeracja 1 2 3"],
										["pi", "π", "Numeracja w π"],
										["none", null, "Bez numeracji"],
									] as const
								).map(([how, label, title]) => (
									<button
										type="button"
										key={how}
										aria-label={`prop numbering ${how}`}
										aria-pressed={plane.numbering === how}
										title={title}
										class={`icon ${label === "123" ? "digits " : ""}${on(plane.numbering === how)}`}
										onClick={() => onChange({ numbering: how })}
									>
										{label ?? <Icon name="empty-square" />}
									</button>
								))}
							</div>
						</Group>
						<FunctionEditor
							fns={plane.fns}
							fnPoints={plane.fnPoints}
							pi={plane.numbering === "pi"}
							onPoints={onPoints}
							display={display}
							onPreview={onPreview}
							onChange={onChange}
						/>
					</>
				)}
			</div>
		</div>
	);
}

/** One group of controls, split from the next by a rule, as the groups of the wide bar. */
const Group = ({
	children,
	split = false,
	sliders = false,
	options = false,
}: {
	/** The ready widths and the line styles, two clusters with a rule, the whole row in the middle. */
	options?: boolean;
	children: ComponentChildren;
	/** Two clusters of switches on one line: one by the left edge, one by the right, a rule between. */
	split?: boolean;
	/** Sliders one under another on one grid: icon, track and value in columns of the same widths. */
	sliders?: boolean;
}) => (
	<div
		class={`prop-group${split ? " split" : ""}${sliders ? " sliders" : ""}${options ? " options" : ""}`}
	>
		{children}
	</div>
);
