import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { exprLatex, parseExpr } from "./board/expr";
import {
	COEF_LIMIT,
	DOM_LIMIT,
	FN_KINDS,
	FN_PRESETS,
	fnFormula,
	MAX_FNS,
	newFn,
	type PlaneFn,
} from "./board/functions";
import { drawMath, loadMath, mathShape } from "./board/math";
import {
	type PlanePoint,
	pointAt,
	pointText,
	SPOT_NAMES,
} from "./board/plane-points";
import type { StylePatch } from "./board/style";
import { ColorRow } from "./color-row";
import { Icon } from "./icon";
import { newId } from "./new-id";
import { formatStepValue, Slider, snapValue } from "./slider";

/** The colours a new function takes in turn, none of them the black of the axes. */
export const FN_COLORS = [
	"#d32f2f",
	"#1976d2",
	"#388e3c",
	"#f57c00",
	"#7b1fa2",
	"#00838f",
	"#c2185b",
	"#5d4037",
];

/** Function coefficients snap to hundredths when typed or converted (R-092). */
const COEF_STEP = 0.01;

const snapCoef = (n: number) =>
	snapValue(n, -COEF_LIMIT, COEF_LIMIT, COEF_STEP);

/** The coefficients of a quadratic written the other way (vertex form ⇄ ax² + bx + c), same curve. */
function convertQuad(f: PlaneFn, canon: boolean): PlaneFn {
	const [a, u, v] = f.c;
	let c: number[];
	if (canon) c = a === 0 ? [a, 0, v] : [a, -u / (2 * a), v - (u * u) / (4 * a)];
	else c = [a, -2 * a * u, a * u * u + v];
	const out: PlaneFn = { ...f, c: c.map(snapCoef) };
	if (canon) out.canon = true;
	else delete out.canon;
	return out;
}

/** A decimal coefficient field: accepts dot or comma and snaps to hundredths (0.01). */
function CoefField({
	label,
	value,
	onCommit,
}: {
	label: string;
	value: number;
	onCommit: (v: number) => void;
}) {
	const shown = formatStepValue(value, COEF_STEP);
	const [draft, setDraft] = useState<string | null>(null);
	const lastSent = useRef(value);
	if (draft === null) lastSent.current = value;
	const commit = (el: HTMLInputElement) => {
		const trimmed = el.value.trim();
		setDraft(null);
		const typed = Number(trimmed.replace(",", "."));
		if (trimmed === "" || !Number.isFinite(typed)) {
			el.value = shown;
			return;
		}
		const v = snapCoef(typed);
		el.value = formatStepValue(v, COEF_STEP);
		if (v !== value && v !== lastSent.current) {
			lastSent.current = v;
			onCommit(v);
		}
	};
	return (
		<input
			class="fn-coef-field"
			type="text"
			inputMode="decimal"
			autoComplete="off"
			spellcheck={false}
			aria-label={label}
			value={draft ?? shown}
			onFocus={(e) => {
				lastSent.current = value;
				e.currentTarget.select();
			}}
			onInput={(e) => setDraft(e.currentTarget.value)}
			onChange={(e) => commit(e.currentTarget)}
			onBlur={(e) => commit(e.currentTarget)}
			onKeyDown={(e) => {
				if (e.key === "Escape") {
					e.stopPropagation();
					e.currentTarget.value = shown;
					setDraft(null);
				}
				if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
			}}
		/>
	);
}

/** A formula set as LaTeX (the board's own engine, loaded on first use); the text until then. */
function Formula({ tex, text }: { tex: string; text: string }) {
	const canvas = useRef<HTMLCanvasElement>(null);
	const [ready, setReady] = useState(false);
	useEffect(() => {
		let live = true;
		void loadMath().then(() => live && setReady(true));
		return () => {
			live = false;
		};
	}, []);
	const shape = ready ? mathShape(tex, false) : null;
	const px = 15;
	const w = shape ? Math.ceil((shape.w * px) / 1000) + 2 : 0;
	const h = shape ? Math.ceil(((shape.h + shape.d) * px) / 1000) + 2 : 0;
	useLayoutEffect(() => {
		const c = canvas.current;
		if (!c || !shape || shape.error) return;
		const dpr = devicePixelRatio || 1;
		c.width = Math.round(w * dpr);
		c.height = Math.round(h * dpr);
		const ctx = c.getContext("2d");
		if (!ctx) return;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.fillStyle = getComputedStyle(c).color;
		drawMath(ctx, shape, 1, 1 + (shape.h * px) / 1000, px);
	});
	if (!shape || shape.error) return <span>{text}</span>;
	return (
		<canvas
			ref={canvas}
			class="fn-tex"
			role="img"
			aria-label={text}
			style={{ width: `${w}px`, height: `${h}px` }}
		/>
	);
}

/** A number as a field shows it; empty for an end of the domain that is not set. */
const showEnd = (v: number | undefined): string =>
	v === undefined || Math.abs(v) >= DOM_LIMIT ? "" : String(v);

/**
 * The formula of one's own (R-155): a field for the right side of y = …, set as a formula under
 * it or with what is wrong, and the domain from … to …. A good formula draws while typing.
 */
function OwnFormula({
	f,
	onPreview,
	onChange,
}: {
	f: PlaneFn;
	onPreview: (next: PlaneFn) => void;
	onChange: (next: PlaneFn) => void;
}) {
	const [draft, setDraft] = useState<string | null>(null);
	const text = draft ?? f.e ?? "";
	const parsed = parseExpr(text);
	const commit = () => {
		if (draft === null) return;
		if (!parsed.ok) return;
		setDraft(null);
		if (draft !== f.e) onChange({ ...f, e: draft });
	};
	const setEnd = (i: 0 | 1, raw: string) => {
		const trimmed = raw.trim().replace(",", ".");
		const v =
			trimmed === "" ? (i === 0 ? -DOM_LIMIT : DOM_LIMIT) : Number(trimmed);
		const dom: [number, number] = [...(f.dom ?? [-DOM_LIMIT, DOM_LIMIT])];
		if (!Number.isFinite(v) || Math.abs(v) > DOM_LIMIT) return false;
		dom[i] = v;
		if (dom[0] >= dom[1]) return false;
		const next = { ...f };
		if (dom[0] <= -DOM_LIMIT && dom[1] >= DOM_LIMIT) delete next.dom;
		else next.dom = dom;
		if (JSON.stringify(next.dom) !== JSON.stringify(f.dom)) onChange(next);
		return true;
	};
	return (
		<div class="fn-own">
			<label class="fn-own-row">
				<span class="fn-name">y =</span>
				<input
					class="fn-expr-field"
					type="text"
					autoComplete="off"
					autoCapitalize="off"
					spellcheck={false}
					aria-label={`fn ${f.id} expr`}
					aria-invalid={!parsed.ok}
					value={text}
					onInput={(e) => {
						const v = e.currentTarget.value;
						setDraft(v);
						if (parseExpr(v).ok) onPreview({ ...f, e: v });
					}}
					onChange={commit}
					onBlur={commit}
					onKeyDown={(e) => {
						if (e.key === "Escape") {
							e.stopPropagation();
							setDraft(null);
							onPreview(f);
						}
						if (e.key === "Enter") e.currentTarget.blur();
					}}
				/>
			</label>
			{parsed.ok ? (
				<div class="fn-own-preview">
					<Formula tex={`y=${exprLatex(parsed.node)}`} text={`y = ${text}`} />
				</div>
			) : (
				<p class="fn-own-error" role="status">
					{parsed.error}
				</p>
			)}
			<div class="fn-own-row fn-dom">
				<span class="fn-row-label">Dziedzina od</span>
				{([0, 1] as const).map((i) => [
					i === 1 && (
						<span key="to" class="fn-row-label">
							do
						</span>
					),
					<input
						key={`${i}${f.dom?.[i]}`}
						class="fn-coef-field"
						type="text"
						inputMode="decimal"
						autoComplete="off"
						placeholder={i === 0 ? "−∞" : "+∞"}
						aria-label={`fn ${f.id} dom ${i}`}
						defaultValue={showEnd(f.dom?.[i])}
						onChange={(e) => {
							const el = e.currentTarget;
							if (!setEnd(i, el.value)) el.value = showEnd(f.dom?.[i]);
						}}
						onKeyDown={(e) => {
							if (e.key === "Enter") e.currentTarget.blur();
						}}
					/>,
				])}
			</div>
		</div>
	);
}

/** The names of a function's coefficients as the fields show them. */
const namesOf = (f: PlaneFn): string[] =>
	f.k === "quad" && f.canon ? ["a", "p", "q"] : FN_PRESETS[f.k].names;

/**
 * The function graphs of the selected coordinate plane (R-092): a list of the curves with their
 * coefficients as fields and sliders, a colour and a width each, and a button that adds one from
 * the ready formulas. A change is the whole new list, so it goes to the others like any property.
 */
export function FunctionEditor({
	fns,
	fnPoints = [],
	pi = false,
	display = (c) => c,
	onPreview,
	onChange,
	onPoints,
}: {
	fns: PlaneFn[];
	/** The points on the graphs (R-162). */
	fnPoints?: PlanePoint[];
	/** The x axis is numbered in π. */
	pi?: boolean;
	/** Begins putting points on the graphs. */
	onPoints?: () => void;
	/** How a stored colour is shown (dark mode swaps black and white). */
	display?: (color: string) => string;
	onPreview: (patch: StylePatch) => void;
	onChange: (patch: StylePatch) => void;
}) {
	const [picking, setPicking] = useState(false);
	/** The curve whose colours are open: they are behind its dot, one tap away. */
	const [colorsOf, setColorsOf] = useState<string | null>(null);
	const replace = (id: string, next: PlaneFn) =>
		fns.map((f) => (f.id === id ? next : f));
	const full = fns.length >= MAX_FNS;
	return (
		<div class="prop-group fns">
			<div class="fns-head">
				<span class="fns-label">Funkcje</span>
				{onPoints && fns.length > 0 && (
					<button
						type="button"
						class="fn-points"
						aria-label="fn points"
						title="Dodaj punkty na wykresie"
						onClick={onPoints}
					>
						Punkty
					</button>
				)}
				<button
					type="button"
					class={`fn-add${picking ? " active" : ""}`}
					aria-label="fn add"
					aria-expanded={picking}
					title={full ? `Najwyżej ${MAX_FNS} funkcji` : "Dodaj funkcję"}
					disabled={full}
					onClick={() => setPicking(!picking)}
				>
					<Icon name="plus" />
					Dodaj
				</button>
			</div>
			{picking && !full && (
				<div class="fn-presets">
					{FN_KINDS.map((k) => (
						<button
							type="button"
							key={k}
							aria-label={`fn add ${k}`}
							onClick={() => {
								const free =
									FN_COLORS.find((c) => !fns.some((f) => f.color === c)) ??
									FN_COLORS[fns.length % FN_COLORS.length];
								onChange({ fns: [...fns, newFn(k, newId(), free)] });
								setPicking(false);
							}}
						>
							<span>{FN_PRESETS[k].label}</span>
							<small>{FN_PRESETS[k].formula}</small>
						</button>
					))}
				</div>
			)}
			{fns.map((f) => (
				<div class="fn" key={f.id} data-fn={f.id}>
					<div class="fn-title">
						<span class="fn-formula">
							{f.k === "expr" ? "Własny wzór" : fnFormula(f)}
						</span>
						<button
							type="button"
							class="icon fn-remove"
							aria-label={`fn remove ${f.id}`}
							title="Usuń funkcję"
							onClick={() =>
								onChange({ fns: fns.filter((x) => x.id !== f.id) })
							}
						>
							<Icon name="trash" />
						</button>
					</div>
					<div class="fn-row fn-color-row">
						<button
							type="button"
							class="swatch"
							style={{ "--swatch": display(f.color) }}
							aria-label={`fn ${f.id} colors`}
							aria-expanded={colorsOf === f.id}
							title="Kolor wykresu"
							onClick={() => setColorsOf(colorsOf === f.id ? null : f.id)}
						/>
						<span class="fn-row-label">Kolor wykresu</span>
					</div>
					<div class={`fn-colors-wrap${colorsOf === f.id ? " open" : ""}`}>
						<div class="fn-colors">
							<ColorRow
								prefix={`fn ${f.id} color`}
								current={f.color}
								colors={FN_COLORS.slice(0, 7)}
								display={display}
								onPreview={(c) =>
									onPreview({ fns: replace(f.id, { ...f, color: c }) })
								}
								onPick={(c) =>
									c !== null &&
									onChange({ fns: replace(f.id, { ...f, color: c }) })
								}
								onChosen={() => setColorsOf(null)}
							/>
						</div>
					</div>
					{f.k === "quad" && (
						<button
							type="button"
							class={`fn-canon${f.canon ? " active" : ""}`}
							aria-label={`fn canon ${f.id}`}
							aria-pressed={f.canon === true}
							onClick={() =>
								onChange({ fns: replace(f.id, convertQuad(f, !f.canon)) })
							}
						>
							Postać kanoniczna
						</button>
					)}
					{f.k === "expr" && (
						<OwnFormula
							f={f}
							onPreview={(next) => onPreview({ fns: replace(f.id, next) })}
							onChange={(next) => onChange({ fns: replace(f.id, next) })}
						/>
					)}
					{namesOf(f).map((name, i) => {
						const v = f.c[i];
						const lim = Math.min(
							COEF_LIMIT,
							Math.max(10, Math.ceil(Math.abs(v))),
						);
						const set = (n: number) => {
							const c = [...f.c];
							c[i] = snapCoef(n);
							return { ...f, c };
						};
						return (
							<div class="fn-coef" key={name}>
								<span class="fn-name">{name}</span>
								<CoefField
									label={`fn ${f.id} coef ${i}`}
									value={v}
									onCommit={(n) => onChange({ fns: replace(f.id, set(n)) })}
								/>
								<Slider
									label={`fn ${f.id} slider ${i}`}
									min={-lim}
									max={lim}
									step={0.1}
									value={v}
									unit=""
									onInput={(n) => onPreview({ fns: replace(f.id, set(n)) })}
									onChange={(n) => onChange({ fns: replace(f.id, set(n)) })}
								/>
							</div>
						);
					})}
					<Slider
						icon="width"
						label={`fn ${f.id} width`}
						min={0.5}
						max={10}
						step={0.5}
						value={f.w}
						unit=" px"
						onInput={(w) => onPreview({ fns: replace(f.id, { ...f, w }) })}
						onChange={(w) => onChange({ fns: replace(f.id, { ...f, w }) })}
					/>
				</div>
			))}
			{fnPoints.length > 0 && (
				<PointList
					fns={fns}
					fnPoints={fnPoints}
					pi={pi}
					display={display}
					onChange={(next) => onChange({ fnPoints: next })}
				/>
			)}
		</div>
	);
}

/** The points on the graphs (R-162): a letter to change, where each is, its coordinates on or off. */
function PointList({
	fns,
	fnPoints,
	pi,
	display,
	onChange,
}: {
	fns: PlaneFn[];
	fnPoints: PlanePoint[];
	pi: boolean;
	display: (color: string) => string;
	onChange: (fnPoints: PlanePoint[]) => void;
}) {
	const replace = (next: PlanePoint) =>
		onChange(fnPoints.map((m) => (m.id === next.id ? next : m)));
	return (
		<div class="fn-point-list">
			<span class="fns-label">Punkty</span>
			{fnPoints.map((m) => {
				const at = pointAt(m, fns);
				const color = fns.find((f) => f.id === m.f)?.color ?? "#111111";
				const { hide, ...shown } = m;
				return (
					<div class="fn-point" key={m.id}>
						<input
							class="fn-coef-field"
							style={{ borderColor: display(color) }}
							type="text"
							maxLength={6}
							autoComplete="off"
							spellcheck={false}
							aria-label={`point ${m.id} name`}
							value={m.name}
							onChange={(e) => {
								const name = e.currentTarget.value.trim();
								if (name) replace({ ...m, name });
								else e.currentTarget.value = m.name;
							}}
							onKeyDown={(e) => {
								if (e.key === "Enter") e.currentTarget.blur();
							}}
						/>
						<span class="fn-point-at">
							<small>{SPOT_NAMES[m.kind]}</small>
							{at ? (
								<span>{pointText(at.x, at.y, pi)}</span>
							) : (
								<small>nie ma teraz takiego miejsca</small>
							)}
						</span>
						<button
							type="button"
							class={`icon${hide ? "" : " active"}`}
							aria-label={`point ${m.id} coords`}
							aria-pressed={!hide}
							title="Współrzędne przy punkcie"
							onClick={() => replace(hide ? shown : { ...m, hide: true })}
						>
							<Icon name="eye" />
						</button>
						<button
							type="button"
							class="icon"
							aria-label={`point ${m.id} remove`}
							title="Usuń punkt"
							onClick={() => onChange(fnPoints.filter((x) => x.id !== m.id))}
						>
							<Icon name="trash" />
						</button>
					</div>
				);
			})}
		</div>
	);
}
