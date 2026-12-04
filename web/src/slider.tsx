import { useState } from "preact/hooks";
import { clamp } from "./board/clamp";
import { Icon, type IconName } from "./icon";

/** Decimal places of a positive step (0 for 1 or 5, 1 for 0.5 or 0.1, 2 for 0.01). */
export function stepDecimals(step: number): number {
	if (!Number.isFinite(step) || step <= 0) return 0;
	const s = step.toString().toLowerCase();
	if (s.includes("e-")) {
		const [mantissa, exp] = s.split("e-");
		const frac = mantissa.includes(".") ? mantissa.split(".")[1].length : 0;
		return frac + Number(exp);
	}
	const dot = s.indexOf(".");
	return dot === -1 ? 0 : s.length - dot - 1;
}

/**
 * Clamps `value` to `[min, max]` and snaps it to the nearest multiple of `step` from `min`,
 * using integer scaling so IEEE-754 drift (like `1.15 - 0.5 = 0.6499999999999999`) never misrounds.
 */
export function snapValue(
	value: number,
	min: number,
	max: number,
	step: number,
): number {
	const clamped = clamp(value, min, max);
	if (!Number.isFinite(step) || step <= 0) return clamped + 0;
	const decimals = Math.max(stepDecimals(step), stepDecimals(min));
	const scale = 10 ** decimals;
	const sMin = Math.round(min * scale);
	const sMax = Math.round(max * scale);
	const sStep = Math.max(1, Math.round(step * scale));
	const steps = Math.round((clamped * scale - sMin) / sStep);
	let sOut = sMin + steps * sStep;
	if (sOut > sMax) sOut = sMin + Math.floor((sMax - sMin) / sStep) * sStep;
	if (sOut < sMin) sOut = sMin;
	return Number((sOut / scale).toFixed(decimals)) + 0;
}

/** Formats a value to at most the decimal places of `step`, stripping trailing zeros and `-0`. */
export function formatStepValue(value: number, step: number): string {
	return String(Number(value.toFixed(stepDecimals(step))) + 0);
}

/** Character width of the widest value reachable in `[min, max]` at `step` (including sign & dot). */
export function maxFieldChars(min: number, max: number, step: number): number {
	const decimals = stepDecimals(step);
	const intChars = (n: number) =>
		(n < 0 ? 1 : 0) + String(Math.floor(Math.abs(n))).length;
	const wholeMax = Math.max(intChars(min), intChars(max));
	if (decimals === 0) return wholeMax;
	const loFrac = min < max ? Math.min(max, min + step) : min;
	const hiFrac = min < max ? Math.max(min, max - step) : max;
	const fracInt = Math.max(
		Number.isInteger(min) ? intChars(loFrac) : intChars(min),
		Number.isInteger(max) ? intChars(hiFrac) : intChars(max),
	);
	return Math.max(wholeMax, fracInt + 1 + decimals);
}

/** A slider with its value next to it: `input` while moving, `change` on release. */
export function Slider({
	icon,
	label,
	min,
	max,
	step = 1,
	inputStep,
	value,
	unit,
	editable,
	onInput,
	onChange,
}: {
	/** An icon in front, saying what the slider is for. */
	icon?: IconName;
	label: string;
	min: number;
	max: number;
	/** How far one notch moves the slider; a finer step shows the fraction. */
	step?: number;
	/**
	 * Precision that typed values snap to (defaults to `step`). Lets a coarse slider (e.g. 0.5)
	 * accept finer typed fractions (e.g. 0.1) while still snapping and sizing the field.
	 */
	inputStep?: number;
	value: number;
	unit: string;
	/**
	 * The value can be typed (R-031, R-038): Enter or leaving the field sets it once, through
	 * `onChange`, clamped and snapped to `inputStep ?? step`; Escape brings the old value back.
	 */
	editable?: boolean;
	onInput: (v: number) => void;
	onChange: (v: number) => void;
}) {
	// The thumb's middle travels from half a thumb to half a thumb short of the end, so the fill
	// is drawn to that point: `--p` is the position along that travel (see the CSS).
	const span = max - min;
	const p = span > 0 ? clamp((value - min) / span, 0, 1) : 0;
	const editStep = inputStep ?? step;
	const shown = formatStepValue(value, editStep);
	const chars = maxFieldChars(min, max, editStep);
	// What is being typed; null when the field shows the value.
	const [draft, setDraft] = useState<string | null>(null);
	const commit = (el: HTMLInputElement) => {
		const text = el.value;
		setDraft(null);
		// A Polish keyboard types a decimal comma.
		const trimmed = text.trim();
		const typed = Number(trimmed.replace(",", "."));
		if (trimmed === "" || !Number.isFinite(typed)) {
			el.value = shown;
			return;
		}
		const v = snapValue(typed, min, max, editStep);
		el.value = formatStepValue(v, editStep);
		if (v !== value) onChange(v);
	};
	return (
		<div class="slider">
			{icon && (
				<span class="slider-icon">
					<Icon name={icon} />
				</span>
			)}
			<input
				style={{ "--p": String(p) }}
				type="range"
				aria-label={label}
				min={min}
				max={max}
				step={step}
				value={value}
				onInput={(e) =>
					onInput(snapValue(Number(e.currentTarget.value), min, max, step))
				}
				onChange={(e) =>
					onChange(snapValue(Number(e.currentTarget.value), min, max, step))
				}
			/>
			<span class="value">
				{editable ? (
					<input
						class="slider-field"
						style={{ "--chars": String(chars) }}
						type="text"
						inputMode="decimal"
						autoComplete="off"
						spellcheck={false}
						aria-label={`${label} value`}
						value={draft ?? shown}
						onFocus={(e) => e.currentTarget.select()}
						onInput={(e) => setDraft(e.currentTarget.value)}
						onBlur={(e) => commit(e.currentTarget)}
						onKeyDown={(e) => {
							if (e.key === "Escape") {
								e.stopPropagation();
								e.currentTarget.value = shown;
								setDraft(null);
							}
							if (e.key === "Enter" || e.key === "Escape")
								e.currentTarget.blur();
						}}
					/>
				) : (
					shown
				)}
				{unit}
			</span>
		</div>
	);
}
