import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { VIEWS } from "./board/space";
import {
	BUILD_COLORS,
	BUILD_TOOLS,
	type BuildTool,
	TEMPLATES,
} from "./board/space-build";
import { CustomColor } from "./custom-color";
import { Icon, type IconName } from "./icon";
import { SOLID_ICONS } from "./space-controls";
import "./space-strip.css";

type ViewName = keyof typeof VIEWS;

const BUTTONS: { view: ViewName; label: string; key: string }[] = [
	{ view: "front", label: "Przód", key: "1" },
	{ view: "side", label: "Bok", key: "2" },
	{ view: "top", label: "Góra", key: "3" },
	{ view: "iso", label: "3/4", key: "0" },
];

/** What each tool does, shown when the pointer rests on it. */
const TOOL_TIPS: Record<BuildTool, string> = {
	move: "Złap punkt i przeciągnij go po krawędzi albo ścianie",
	seg: "Odcinek między dwoma punktami bryły",
	pt: "Punkt na krawędzi, ścianie albo w środku odcinka",
	ang: "Kąt między dwoma odcinkami o wspólnym końcu",
	lp: "Kąt nachylenia odcinka do płaszczyzny ściany",
	dih: "Kąt dwuścienny między dwiema ścianami",
	poly: "Wielokąt o wierzchołkach w punktach bryły",
	cut: "Przekrój bryły płaszczyzną przez trzy punkty",
	erase: "Usuwa konstrukcję, w którą trafisz",
};

/** The ready tasks under the name of their solid, in the order they are listed. */
const TASK_GROUPS = (() => {
	const groups: {
		title: string;
		icon: IconName;
		tasks: { i: number; title: string }[];
	}[] = [];
	TEMPLATES.forEach((t, i) => {
		const cut = t.label.indexOf(": ");
		const title = cut < 0 ? t.label : t.label.slice(0, cut);
		const task = cut < 0 ? t.label : t.label.slice(cut + 2);
		let g = groups.find((x) => x.title === title);
		if (!g) {
			g = { title, icon: SOLID_ICONS[t.solid.k], tasks: [] };
			groups.push(g);
		}
		g.tasks.push({ i, title: task[0].toUpperCase() + task.slice(1) });
	});
	return groups;
})();

/** What the strip shows of the constructions (R-133): null while they are off. */
export interface StripBuild {
	tool: BuildTool | null;
	color: string;
	values: boolean;
	finger: boolean;
	hint: { text: string; warn: boolean };
}

/** What the strip shows of the mode Kształt (R-134). */
export interface StripShape {
	on: boolean;
	/** The switch Prawidłowa as shown: off for a changed solid. */
	regular: boolean;
	/** The solid has a free shape (the others have only their sizes, and no switch). */
	canFree: boolean;
	/** The solid is changed: it can be brought back to the regular one. */
	edited: boolean;
	hint: string;
}

export type ShapeChange =
	| { on: boolean }
	| { regular: boolean }
	| { restore: true };

type BuildChange =
	| { tool: BuildTool | null }
	| { color: string }
	| { values: boolean }
	| { finger: boolean }
	| { template: number };

/**
 * The strip under a 3D sheet being turned (R-132): the ready views, the perspective and Gotowe;
 * with Konstrukcje on, the tools that draw on the solid, their colour and the ready tasks (R-133).
 * `at` is the middle of the sheet's lower edge on the screen; the strip keeps on the screen.
 */
export function SpaceStrip({
	at,
	persp,
	onView,
	onPersp,
	onDone,
	build,
	onBuild,
	shape,
	onShape,
}: {
	at: { x: number; y: number };
	persp: boolean;
	onView: (view: ViewName) => void;
	onPersp: () => void;
	onDone: () => void;
	build: StripBuild;
	onBuild: (change: BuildChange) => void;
	shape: StripShape;
	onShape: (change: ShapeChange) => void;
}) {
	// Its own size, measured, so it is held inside the window (it wraps on a phone).
	const ref = useRef<HTMLDivElement>(null);
	const [size, setSize] = useState({ w: 460, h: 54 });
	const [picking, setPicking] = useState(false);
	useLayoutEffect(() => {
		const el = ref.current;
		if (el && (el.offsetWidth !== size.w || el.offsetHeight !== size.h))
			setSize({ w: el.offsetWidth, h: el.offsetHeight });
	});
	const half = Math.min(size.w / 2, innerWidth / 2 - 8);
	const left = Math.min(Math.max(at.x, half + 8), innerWidth - half - 8);
	const top = Math.min(Math.max(at.y + 12, 8), innerHeight - size.h - 8);
	return (
		<div
			ref={ref}
			class="space-strip"
			role="toolbar"
			aria-label="Obracanie bryły"
			style={{ left: `${left}px`, top: `${top}px` }}
		>
			<div class="space-strip-line">
				{BUTTONS.map((b) => (
					<button
						type="button"
						key={b.view}
						title={`${b.label} (${b.key})`}
						onClick={() => onView(b.view)}
					>
						{b.label}
					</button>
				))}
				<span class="space-strip-sep" />
				<button
					type="button"
					aria-pressed={persp}
					class={persp ? "active" : ""}
					title="Perspektywa (P)"
					onClick={onPersp}
				>
					Perspektywa
				</button>
				<button
					type="button"
					aria-pressed={build.tool !== null}
					class={build.tool !== null ? "active" : ""}
					title="Rysowanie na bryle: punkty, odcinki, kąty, przekroje"
					onClick={() => onBuild({ tool: build.tool ? null : "seg" })}
				>
					Konstrukcje
				</button>
				<button
					type="button"
					aria-pressed={shape.on}
					class={shape.on ? "active" : ""}
					title="Uchwyty na bryle: wysokość, krawędzie, wierzchołek nad podstawą"
					onClick={() => onShape({ on: !shape.on })}
				>
					Kształt
				</button>
				<button
					type="button"
					class="done"
					title="Gotowe (Esc)"
					onClick={onDone}
				>
					Gotowe
				</button>
			</div>
			{shape.on && (
				<>
					{shape.canFree && (
						<div class="space-strip-line">
							<button
								type="button"
								aria-pressed={shape.regular}
								class={shape.regular ? "active" : ""}
								title="Włączone: uchwyty zmieniają wymiary. Wyłączone: wierzchołek i rogi podstawy przesuwają się swobodnie"
								onClick={() => onShape({ regular: !shape.regular })}
							>
								Prawidłowa
							</button>
							{shape.edited && (
								<button
									type="button"
									title="Bryła prawidłowa z ostatnimi wymiarami"
									onClick={() => onShape({ restore: true })}
								>
									Przywróć prawidłową
								</button>
							)}
						</div>
					)}
					{shape.hint && (
						<div class="space-strip-hint" aria-live="polite">
							{shape.hint}
						</div>
					)}
				</>
			)}
			{build.tool && (
				<>
					<div class="space-strip-tools">
						{BUILD_TOOLS.map((t) => (
							<button
								type="button"
								key={t.t}
								aria-pressed={build.tool === t.t}
								class={build.tool === t.t ? "active" : ""}
								title={TOOL_TIPS[t.t]}
								onClick={() => onBuild({ tool: t.t })}
							>
								<Icon name={t.t === "erase" ? "eraser" : `con-${t.t}`} />
								<span>{t.label}</span>
							</button>
						))}
					</div>
					<div class="space-strip-line">
						<div class="space-strip-colors">
							{BUILD_COLORS.map((c) => (
								<button
									type="button"
									key={c}
									class={`swatch${build.color === c ? " active" : ""}`}
									aria-label={`Kolor konstrukcji ${c}`}
									aria-pressed={build.color === c}
									style={{ "--swatch": c }}
									onClick={() => onBuild({ color: c })}
								/>
							))}
							<CustomColor
								label="Własny kolor konstrukcji"
								current={build.color}
								own={!BUILD_COLORS.includes(build.color)}
								display={(c) => c}
								open={picking}
								popover
								onToggle={() => setPicking(!picking)}
								onInput={(c) => onBuild({ color: c })}
								onChange={(c) => onBuild({ color: c })}
							/>
						</div>
						<span class="space-strip-sep" />
						<button
							type="button"
							aria-pressed={build.values}
							class={build.values ? "active" : ""}
							title="Długości i miary kątów, widoczne tylko u Ciebie"
							onClick={() => onBuild({ values: !build.values })}
						>
							Wartości
						</button>
						<button
							type="button"
							aria-pressed={build.finger}
							class={build.finger ? "active" : ""}
							title="Palec też rysuje, a obraca się dwoma palcami"
							onClick={() => onBuild({ finger: !build.finger })}
						>
							Palec rysuje
						</button>
						<span class="space-strip-sep" />
						<TaskMenu
							up={top > innerHeight / 2}
							onPick={(i) => onBuild({ template: i })}
						/>
					</div>
					{build.hint.text && (
						<div
							class={`space-strip-hint${build.hint.warn ? " warn" : ""}`}
							aria-live="polite"
						>
							{build.hint.text}
						</div>
					)}
				</>
			)}
		</div>
	);
}

/**
 * The ready tasks of the matura (R-133): a button that opens their list, grouped by solid like the
 * shapes of the toolbar; it opens upwards when the strip is in the lower half of the window.
 */
function TaskMenu({
	up,
	onPick,
}: {
	up: boolean;
	onPick: (i: number) => void;
}) {
	const [open, setOpen] = useState(false);
	const wrap = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!open) return;
		const outside = (e: PointerEvent) => {
			if (!wrap.current?.contains(e.target as Node)) setOpen(false);
		};
		const esc = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			e.stopPropagation();
			setOpen(false);
		};
		addEventListener("pointerdown", outside, true);
		addEventListener("keydown", esc, true);
		return () => {
			removeEventListener("pointerdown", outside, true);
			removeEventListener("keydown", esc, true);
		};
	}, [open]);
	return (
		<div class="space-tasks" ref={wrap}>
			<button
				type="button"
				aria-haspopup="menu"
				aria-expanded={open}
				class={open ? "active" : ""}
				onClick={() => setOpen(!open)}
			>
				Gotowe zadania
				<Icon name="chevron-down" />
			</button>
			{open && (
				<div
					class={`space-tasks-list${up ? " up" : ""}`}
					role="menu"
					aria-label="Gotowe zadania"
				>
					{TASK_GROUPS.map((g) => (
						<div class="space-tasks-group" key={g.title}>
							<div class="space-tasks-title">
								<Icon name={g.icon} />
								{g.title}
							</div>
							{g.tasks.map((t) => (
								<button
									type="button"
									role="menuitem"
									key={t.i}
									onClick={() => {
										setOpen(false);
										onPick(t.i);
									}}
								>
									{t.title}
								</button>
							))}
						</div>
					))}
				</div>
			)}
		</div>
	);
}
