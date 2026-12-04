import { type ComponentChildren, Fragment, render } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
	DIM_MAX,
	DIM_MIN,
	defaultSolid,
	SPACE_COLORS,
	SPACE_KINDS,
	type SpaceKind,
	type SpaceSolid,
	solidLabel,
} from "./board/space";
import type { StylePatch, spaceOf } from "./board/style";
import { ColorRow } from "./color-row";
import { Icon, type IconName } from "./icon";
import { Slider } from "./slider";

/** The picture of each solid, in its list and over the ready tasks. */
export const SOLID_ICONS: Record<SpaceKind, IconName> = {
	cube: "space",
	cuboid: "solid-cuboid",
	prism3: "solid-prism3",
	prism6: "solid-prism6",
	pyr4: "solid-pyr",
	pyr6: "solid-pyr6",
	tetra: "solid-tetra",
	frustum4: "solid-frustum",
	octa: "solid-octa",
	cylinder: "solid-cylinder",
	cone: "solid-cone",
	conefr: "solid-conefr",
	sphere: "solid-sphere",
};

/** The solids in families, as a textbook lists them. */
const SOLID_GROUPS: { title: string; kinds: SpaceKind[] }[] = [
	{ title: "Graniastosłupy", kinds: ["cube", "cuboid", "prism3", "prism6"] },
	{ title: "Ostrosłupy", kinds: ["pyr4", "pyr6", "frustum4"] },
	{ title: "Wielościany foremne", kinds: ["tetra", "octa"] },
	{ title: "Bryły obrotowe", kinds: ["cylinder", "cone", "conefr", "sphere"] },
];

const labelOf = (k: SpaceKind) =>
	SPACE_KINDS.find((s) => s.k === k)?.label ?? k;

/**
 * Its children shown on the page itself, outside the menu: the menu scrolls and cuts off what
 * sticks out of it. A root of their own (not preact/compat's portal, which changes how fields
 * report changes everywhere).
 */
function OnPage({ children }: { children: ComponentChildren }) {
	const host = useRef<HTMLDivElement | null>(null);
	useLayoutEffect(() => {
		const el = document.createElement("div");
		document.body.append(el);
		host.current = el;
		return () => {
			render(null, el);
			el.remove();
			host.current = null;
		};
	}, []);
	useLayoutEffect(() => {
		if (host.current) render(children, host.current);
	});
	return null;
}

/**
 * The solid of the sheet: a button with its picture and name that opens the list of solids under
 * it, in the panel itself (a native list did not open in the panel on the iPad and looked out of
 * place), like the list of ready tasks.
 */
function SolidPicker({
	kind,
	name,
	onPick,
}: {
	kind: SpaceKind;
	/** The name shown on the button: a changed solid's general one (R-134). */
	name: string;
	onPick: (k: SpaceKind) => void;
}) {
	const [open, setOpen] = useState(false);
	const [at, setAt] = useState<{
		left: number;
		width: number;
		top?: number;
		bottom?: number;
		maxHeight: number;
	} | null>(null);
	const wrap = useRef<HTMLDivElement>(null);
	const button = useRef<HTMLButtonElement>(null);
	const pop = useRef<HTMLDivElement>(null);
	// The list floats over the menu, under the button (above it when there is more room there): the
	// menu scrolls and cuts off what sticks out of it, so the list lives on the page itself.
	useLayoutEffect(() => {
		if (!open) return setAt(null);
		const r = button.current?.getBoundingClientRect();
		if (!r) return;
		const below = innerHeight - r.bottom - 12;
		const above = r.top - 12;
		const up = below < 320 && above > below;
		setAt({
			left: r.left,
			width: r.width,
			...(up ? { bottom: innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
			maxHeight: Math.max(160, up ? above : below),
		});
	}, [open]);
	useEffect(() => {
		if (!open) return;
		const inside = (t: EventTarget | null) =>
			!!t &&
			(wrap.current?.contains(t as Node) || pop.current?.contains(t as Node));
		const outside = (e: PointerEvent) => {
			if (!inside(e.target)) setOpen(false);
		};
		const esc = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			e.stopPropagation();
			setOpen(false);
		};
		// The menu scrolled or the window changed: the list would hang where the button was.
		const moved = (e: Event) => {
			if (!pop.current?.contains(e.target as Node)) setOpen(false);
		};
		addEventListener("pointerdown", outside, true);
		addEventListener("keydown", esc, true);
		addEventListener("scroll", moved, true);
		addEventListener("resize", moved);
		return () => {
			removeEventListener("pointerdown", outside, true);
			removeEventListener("keydown", esc, true);
			removeEventListener("scroll", moved, true);
			removeEventListener("resize", moved);
		};
	}, [open]);
	return (
		<div class="space-kind" ref={wrap}>
			<span class="prop-label">Bryła</span>
			<button
				ref={button}
				type="button"
				aria-label="prop solid"
				aria-haspopup="listbox"
				aria-expanded={open}
				class="space-kind-button"
				onClick={() => setOpen(!open)}
			>
				<Icon name={SOLID_ICONS[kind]} />
				<span class="space-kind-name">{name}</span>
				<Icon name="chevron-down" />
			</button>
			{open && (
				<OnPage>
					{
						<div
							class="space-kind-pop"
							ref={pop}
							style={
								at
									? {
											left: `${at.left}px`,
											width: `${at.width}px`,
											top: at.top === undefined ? "auto" : `${at.top}px`,
											bottom:
												at.bottom === undefined ? "auto" : `${at.bottom}px`,
											maxHeight: `${at.maxHeight}px`,
										}
									: { visibility: "hidden" }
							}
						>
							<div class="space-kind-list" role="listbox" aria-label="Bryła">
								{SOLID_GROUPS.map((g) => (
									<div class="space-kind-group" key={g.title}>
										<div class="space-kind-title">{g.title}</div>
										{g.kinds.map((k) => (
											<button
												type="button"
												role="option"
												aria-selected={k === kind}
												key={k}
												class={k === kind ? "active" : ""}
												onClick={() => {
													setOpen(false);
													onPick(k);
												}}
											>
												<Icon name={SOLID_ICONS[k]} />
												{labelOf(k)}
											</button>
										))}
									</div>
								))}
							</div>
						</div>
					}
				</OnPage>
			)}
		</div>
	);
}

/** The short name of a size, as on a drawing: the last word of "Krawędź podstawy a" is "a". */
const symbolOf = (label: string) => label.split(" ").at(-1) ?? label;

/**
 * The 3D sheet's part of the object menu (R-132): turning it, the solid and its sizes, its colour,
 * and the switches (names, hidden edges, faces, grid, axes, numbers, perspective).
 */
export function SpaceControls({
	space,
	display,
	onPreview,
	onChange,
	onTurn,
	onReshape,
	onPersp,
}: {
	space: ReturnType<typeof spaceOf>;
	display: (color: string) => string;
	onPreview: (patch: StylePatch) => void;
	onChange: (patch: StylePatch) => void;
	/** Begins the turning mode. */
	onTurn?: () => void;
	/** Begins the turning mode with the shape's handles (R-134). */
	onReshape?: () => void;
	/** Switches the perspective: part of the shared view, never an undo step. */
	onPersp?: (on: boolean) => void;
}) {
	const { solid } = space;
	const spec = SPACE_KINDS.find((s) => s.k === solid.k) ?? SPACE_KINDS[0];
	const pickKind = (k: SpaceKind) => {
		if (k !== solid.k)
			onChange({ solid: { ...defaultSolid(k), color: solid.color } });
	};
	const withDim = (i: number, v: number): SpaceSolid => ({
		...solid,
		d: solid.d.map((x, j) => (j === i ? v : x)),
	});
	const shape = solid.shape;
	const withH = (h: number): SpaceSolid =>
		shape ? { ...solid, shape: { ...shape, h } } : solid;
	// A changed solid (R-134): its base is its own, so only the height slides; a cone keeps its radius.
	const dims = shape
		? spec.dims.flatMap((dim, i) =>
				dim.label.startsWith("Wysokość") || (solid.k === "cone" && i === 0)
					? [{ dim, i }]
					: [],
			)
		: spec.dims.map((dim, i) => ({ dim, i }));
	if (shape && !dims.some((x) => x.dim.label.startsWith("Wysokość")))
		dims.push({ dim: { label: "Wysokość H", def: 0 }, i: -1 });
	const { shape: _, ...regular } = solid;
	/** Whether a slider sets the changed solid's own height rather than a size. */
	const ownH = (i: number, label: string) =>
		!!shape && (i < 0 || label.startsWith("Wysokość"));
	const sized = (i: number, label: string, v: number) =>
		ownH(i, label) ? withH(v) : withDim(i, v);
	const on = (active: boolean) => (active ? "active" : "");
	const toggle = (
		key: "labels" | "hidden" | "faces" | "grid" | "showAxes" | "numbered",
		value: boolean,
		label: string,
		title: string,
		icon: preact.ComponentChildren,
		digits = false,
	) => (
		<button
			type="button"
			aria-label={label}
			aria-pressed={value}
			title={title}
			class={`icon ${digits ? "digits " : ""}${on(value)}`}
			onClick={() => onChange({ [key]: !value })}
		>
			{icon}
		</button>
	);
	return (
		<>
			{onTurn && (
				<div class="prop-group">
					<button type="button" class="space-turn" onClick={onTurn}>
						<Icon name="orbit" />
						Obracaj w 3D
					</button>
				</div>
			)}
			<div class="prop-group">
				<SolidPicker
					kind={solid.k}
					name={solidLabel(solid)}
					onPick={pickKind}
				/>
			</div>
			{(onReshape || shape) && (
				<div class="prop-group">
					{onReshape && (
						<button type="button" class="space-reshape" onClick={onReshape}>
							Zmień kształt
						</button>
					)}
					{shape && (
						<button
							type="button"
							class="space-reshape"
							onClick={() => onChange({ solid: regular })}
						>
							Przywróć prawidłową
						</button>
					)}
				</div>
			)}
			<div class="prop-group sliders">
				{dims.map(({ dim, i }) => (
					<Fragment key={`${solid.k}-${dim.label}`}>
						<span class="slider-icon dim-name" title={dim.label}>
							{symbolOf(dim.label)}
						</span>
						<Slider
							label={dim.label}
							min={DIM_MIN}
							max={DIM_MAX}
							step={0.5}
							inputStep={0.1}
							value={ownH(i, dim.label) ? (shape?.h ?? 0) : solid.d[i]}
							unit=""
							editable
							onInput={(v) => onPreview({ solid: sized(i, dim.label, v) })}
							onChange={(v) => onChange({ solid: sized(i, dim.label, v) })}
						/>
					</Fragment>
				))}
			</div>
			<div class="prop-group">
				<span class="prop-label">Kolor bryły</span>
				<ColorRow
					prefix="prop solid color"
					current={solid.color}
					colors={SPACE_COLORS}
					display={display}
					onPreview={(c) => onPreview({ solid: { ...solid, color: c } })}
					onPick={(c) =>
						c !== null && onChange({ solid: { ...solid, color: c } })
					}
				/>
			</div>
			<div class="prop-group split">
				<div class="prop-cluster">
					{toggle(
						"labels",
						space.labels,
						"prop labels",
						"Nazwy wierzchołków",
						"AB",
					)}
					{toggle(
						"hidden",
						space.hidden,
						"prop hidden edges",
						"Krawędzie niewidoczne",
						<Icon name="style-dashed" />,
					)}
					{toggle(
						"faces",
						space.faces,
						"prop faces",
						"Wypełnienie ścian",
						<Icon name="space" />,
					)}
				</div>
				<span class="prop-sep" />
				<div class="prop-cluster">
					{toggle(
						"grid",
						space.grid,
						"prop grid",
						"Siatka",
						<Icon name="grid" />,
					)}
					{toggle(
						"showAxes",
						space.axes,
						"prop axes",
						"Osie",
						<Icon name="axes" />,
					)}
					{toggle(
						"numbered",
						space.numbered,
						"prop numbers",
						"Numeracja 1 2 3",
						"123",
						true,
					)}
				</div>
			</div>
			{onPersp && (
				<div class="prop-group">
					<button
						type="button"
						aria-label="prop perspective"
						aria-pressed={space.persp}
						class={`space-persp ${on(space.persp)}`}
						onClick={() => onPersp(!space.persp)}
					>
						Perspektywa
					</button>
				</div>
			)}
		</>
	);
}
