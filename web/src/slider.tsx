import { useState } from "preact/hooks";
import { clamp } from "./board/clamp";
import { Icon, type IconName } from "./icon";

/** A slider with its value next to it: `input` while moving, `change` on release. */
export function Slider({
	icon,
	label,
	min,
	max,
	step = 1,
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
	/** How far one notch moves the value; a finer step shows the fraction. */
	step?: number;
	value: number;
	unit: string;
	/**
	 * The value can be typed (R-031, R-038): Enter or leaving the field sets it once, through
	 * `onChange`, clamped to the range; Escape brings the old value back.
	 */
	editable?: boolean;
	onInput: (v: number) => void;
	onChange: (v: number) => void;
}) {
	// The thumb's middle travels from half a thumb to half a thumb short of the end, so the fill
	// is drawn to that point: `--p` is the position along that travel (see the CSS).
	const span = max - min;
	const p = span > 0 ? clamp((value - min) / span, 0, 1) : 0;
	const shown = String(Number(value.toFixed(2)));
	// What is being typed; null when the field shows the value.
	const [draft, setDraft] = useState<string | null>(null);
	const commit = (text: string) => {
		setDraft(null);
		// A Polish keyboard types a decimal comma.
		const typed = Number(text.replace(",", "."));
		if (text === shown || text.trim() === "" || !Number.isFinite(typed)) return;
		const v = clamp(typed, min, max);
		if (v !== value) onChange(v);
	};
	return (
		<label class="slider">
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
				onInput={(e) => onInput(Number(e.currentTarget.value))}
				onChange={(e) => onChange(Number(e.currentTarget.value))}
			/>
			<span class="value">
				{editable ? (
					<input
						class="slider-field"
						type="text"
						inputMode="decimal"
						aria-label={`${label} value`}
						value={draft ?? shown}
						onFocus={(e) => e.currentTarget.select()}
						onInput={(e) => setDraft(e.currentTarget.value)}
						onBlur={(e) => commit(e.currentTarget.value)}
						onKeyDown={(e) => {
							if (e.key === "Escape") e.currentTarget.value = shown;
							if (e.key === "Enter" || e.key === "Escape")
								e.currentTarget.blur();
						}}
					/>
				) : (
					shown
				)}
				{unit}
			</span>
		</label>
	);
}
