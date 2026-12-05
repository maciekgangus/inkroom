import { useEffect, useRef, useState } from "preact/hooks";
import { copyText } from "../copy-text";
import { Icon } from "../icon";
import { Segmented } from "../segmented";
import {
	type Angle,
	evaluate,
	formatNumber,
	type Result,
	type Token,
} from "./engine";
import "./calculator.css";

export interface CalculatorProps {
	open: boolean;
	onClose: () => void;
}

type Mode = "simple" | "scientific";

/** What a key does: puts a token in, or one of the four things that are not a token. */
type Action =
	| "equals"
	| "delete"
	| "clear"
	| "sign"
	| "angle"
	| { put: string };

interface Key {
	face: string;
	name: string;
	does: Action;
	kind?: "op" | "quiet" | "equals" | "wide";
}

const put = (
	token: string,
	face = token,
	name = face,
	kind?: Key["kind"],
): Key => ({
	face,
	name,
	does: { put: token },
	kind,
});

const SIMPLE: Key[] = [
	{ face: "C", name: "wyczyść", does: "clear", kind: "quiet" },
	{ face: "⌫", name: "skasuj znak", does: "delete", kind: "quiet" },
	put("(", "(", "nawias otwierający", "quiet"),
	put(")", ")", "nawias zamykający", "quiet"),
	put("7"),
	put("8"),
	put("9"),
	put("÷", "÷", "podziel", "op"),
	put("4"),
	put("5"),
	put("6"),
	put("×", "×", "pomnóż", "op"),
	put("1"),
	put("2"),
	put("3"),
	put("−", "−", "odejmij", "op"),
	put("0"),
	put(",", ",", "przecinek"),
	put("%", "%", "procent"),
	put("+", "+", "dodaj", "op"),
	{ face: "±", name: "zmień znak", does: "sign", kind: "quiet" },
	{ face: "=", name: "równa się", does: "equals", kind: "equals" },
];

const SCIENCE: Key[] = [
	put("sin(", "sin", "sinus"),
	put("cos(", "cos", "cosinus"),
	put("tan(", "tan", "tangens"),
	put("sin⁻¹(", "sin⁻¹", "arcus sinus"),
	put("cos⁻¹(", "cos⁻¹", "arcus cosinus"),
	put("tan⁻¹(", "tan⁻¹", "arcus tangens"),
	put("ln(", "ln", "logarytm naturalny"),
	put("log(", "log", "logarytm dziesiętny"),
	put("√(", "√", "pierwiastek"),
	put("²", "x²", "kwadrat"),
	put("^", "xʸ", "potęga"),
	put("⁻¹", "1/x", "odwrotność"),
	put("abs(", "|x|", "wartość bezwzględna"),
	put("!", "n!", "silnia"),
	put("π", "π", "liczba pi"),
	put("e", "e", "liczba e"),
];

/** Typed characters that stand for another token. */
const TYPED: Record<string, string> = {
	"-": "−",
	"*": "×",
	"/": "÷",
	".": ",",
};

const OPERATORS = ["+", "−", "×", "÷", "^"];
/** Tokens that work on the value before them, so after a result they carry it on. */
const CONTINUES = [...OPERATORS, "%", "²", "!", "⁻¹"];
const POSTFIX = ["%", "²", "!", "⁻¹"];
const MAX_TOKENS = 200;

const isDigit = (t: Token | undefined) =>
	typeof t === "string" && /^[0-9,]$/.test(t);

function insert(tokens: Token[], token: string): Token[] {
	if (tokens.length >= MAX_TOKENS) return tokens;
	const last = tokens[tokens.length - 1];
	if (!isDigit(token)) return [...tokens, token];
	// A digit beside a carried result would read as one longer number: show the product it is.
	const out: Token[] =
		typeof last === "number" ? [...tokens, "×"] : [...tokens];
	let start = out.length;
	while (isDigit(out[start - 1])) start--;
	const number = out.slice(start);
	if (token !== ",") return [...out, token];
	if (number.includes(",")) return tokens;
	return number.length ? [...out, ","] : [...out, "0", ","];
}

/** Where the last value of the expression begins: a number, a constant or a whole bracket. */
function lastValue(tokens: Token[]): number {
	let i = tokens.length;
	while (POSTFIX.includes(tokens[i - 1] as string)) i--;
	if (isDigit(tokens[i - 1])) {
		while (isDigit(tokens[i - 1])) i--;
		return i;
	}
	const last = tokens[i - 1];
	if (typeof last === "number" || last === "π" || last === "e") return i - 1;
	if (last !== ")") return tokens.length;
	for (let depth = 0; i > 0; ) {
		const t = tokens[--i];
		if (t === ")") depth++;
		else if (String(t).endsWith("(") && --depth === 0) break;
	}
	return i;
}

function turnSign(tokens: Token[]): Token[] {
	const at = lastValue(tokens);
	const before = tokens[at - 2];
	const negated =
		tokens[at - 1] === "−" &&
		(before === undefined ||
			OPERATORS.includes(before as string) ||
			String(before).endsWith("("));
	if (negated) return [...tokens.slice(0, at - 1), ...tokens.slice(at)];
	return [...tokens.slice(0, at), "−", ...tokens.slice(at)];
}

const written = (tokens: Token[]) =>
	tokens
		.map((t) => {
			if (typeof t !== "number") return t;
			return t < 0 ? `(${formatNumber(t)})` : formatNumber(t);
		})
		.join("");

interface Sheet {
	tokens: Token[];
	/** Set once "=" was pressed; the next key moves on from it. */
	done: Result | null;
}

const EMPTY: Sheet = { tokens: [], done: null };

function apply(sheet: Sheet, action: Action, angle: Angle): Sheet {
	const { tokens, done } = sheet;
	if (action === "clear") return EMPTY;
	if (action === "equals") {
		if (done || !tokens.length) return sheet;
		return { tokens, done: evaluate(tokens, angle) };
	}
	// Deleting after "=" goes back to the expression, to mend it.
	if (action === "delete")
		return { tokens: done ? tokens : tokens.slice(0, -1), done: null };
	const carried = done && "value" in done ? [done.value] : [];
	if (action === "sign")
		return { tokens: turnSign(done ? carried : tokens), done: null };
	if (action === "angle") return sheet;
	const base = !done ? tokens : CONTINUES.includes(action.put) ? carried : [];
	return { tokens: insert(base, action.put), done: null };
}

const STORE_KEY = "inkroom.calc";

function stored(): { mode: Mode; angle: Angle } {
	try {
		const s = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}");
		return {
			mode: s?.mode === "scientific" ? "scientific" : "simple",
			angle: s?.angle === "rad" ? "rad" : "deg",
		};
	} catch {
		return { mode: "simple", angle: "deg" };
	}
}

/**
 * A simple and scientific calculator in the corner of a board (R-159). It is only the viewer's
 * own: nothing of it goes to the board or the server.
 */
export function Calculator({ open, onClose }: CalculatorProps) {
	const [prefs, setPrefs] = useState(stored);
	const [sheet, setSheet] = useState(EMPTY);
	const [copied, setCopied] = useState(false);
	const panel = useRef<HTMLDivElement>(null);
	const screen = useRef<HTMLOutputElement>(null);

	const remember = (next: typeof prefs) => {
		setPrefs(next);
		try {
			localStorage.setItem(STORE_KEY, JSON.stringify(next));
		} catch {
			// private mode: the choice is just not remembered
		}
	};
	const press = (action: Action) => {
		setCopied(false);
		if (action === "angle")
			remember({ ...prefs, angle: prefs.angle === "deg" ? "rad" : "deg" });
		else setSheet((s) => apply(s, action, prefs.angle));
	};

	useEffect(() => {
		if (!open) return;
		panel.current?.focus({ preventScroll: true });
		// The board keeps the focus where it was when drawn on; let go, so its keys work again.
		const outside = (e: Event) => {
			const inside = panel.current;
			if (!inside || inside.contains(e.target as Node)) return;
			if (inside.contains(document.activeElement))
				(document.activeElement as HTMLElement).blur();
		};
		addEventListener("pointerdown", outside, true);
		return () => removeEventListener("pointerdown", outside, true);
	}, [open]);

	// The end of a long expression is the part being typed: keep it in sight.
	useEffect(() => {
		const el = screen.current;
		if (el) el.scrollTop = el.scrollHeight;
	}, [sheet]);

	const keydown = (e: KeyboardEvent) => {
		e.stopPropagation(); // nothing typed here is a shortcut of the board
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		const onHeader = (e.target as HTMLElement).closest(
			".calc-head, .calc-copy",
		);
		let action: Action | null = null;
		if (e.key === "Escape") {
			e.preventDefault();
			onClose();
		} else if (e.key === "=" || (e.key === "Enter" && !onHeader))
			action = "equals";
		else if (e.key === "Backspace") action = "delete";
		else if (e.key === "Delete") action = "clear";
		else if (/^[0-9,.+\-*/()%^!]$/.test(e.key))
			action = { put: TYPED[e.key] ?? e.key };
		if (!action) return;
		e.preventDefault();
		press(action);
	};

	const { tokens, done } = sheet;
	const error = done && "error" in done ? done.error : null;
	const shown = !done
		? written(tokens) || "0"
		: "error" in done
			? done.error
			: formatNumber(done.value);
	const keep = (e: Event) => e.stopPropagation(); // the board's own copy and paste
	const key = (k: Key) => {
		return (
			<button
				key={k.name}
				type="button"
				class={k.kind ? `calc-key ${k.kind}` : "calc-key"}
				aria-label={k.name}
				onClick={() => press(k.does)}
			>
				{k.face}
			</button>
		);
	};
	const unit: Key = {
		face: prefs.angle === "deg" ? "stopnie" : "radiany",
		name: `jednostka kąta: ${prefs.angle === "deg" ? "stopnie" : "radiany"}`,
		does: "angle",
		kind: "wide",
	};

	return (
		<div
			ref={panel}
			class={`calc ${prefs.mode}`}
			role="dialog"
			aria-label="Kalkulator"
			tabIndex={-1}
			hidden={!open}
			onKeyDown={keydown}
			onCopy={keep}
			onCut={keep}
			onPaste={keep}
		>
			<header class="calc-head">
				<Segmented<Mode>
					label="Tryb"
					value={prefs.mode}
					choices={[
						{ value: "simple", label: "Prosty" },
						{ value: "scientific", label: "Naukowy" },
					]}
					onChange={(mode) => remember({ ...prefs, mode })}
				/>
				<button
					type="button"
					class="calc-close"
					aria-label="Zamknij kalkulator"
					title="Zamknij (Esc)"
					onClick={onClose}
				>
					<Icon name="close" />
				</button>
			</header>
			<div class="calc-screen">
				<div class="calc-expression">{done ? `${written(tokens)} =` : ""}</div>
				<output
					ref={screen}
					class={error ? "calc-result error" : "calc-result"}
					aria-live="polite"
				>
					{shown}
				</output>
				{done && "value" in done && (
					<button
						type="button"
						class="calc-copy"
						aria-label="Kopiuj wynik"
						title={copied ? "Skopiowano" : "Kopiuj wynik"}
						onClick={() =>
							copyText(formatNumber(done.value).replaceAll("−", "-"))
								.then(() => setCopied(true))
								.catch(() => {})
						}
					>
						<Icon name={copied ? "check" : "copy"} />
					</button>
				)}
			</div>
			<div class="calc-pads">
				{prefs.mode === "scientific" && (
					<div class="calc-keys science">{[...SCIENCE, unit].map(key)}</div>
				)}
				<div class="calc-keys">{SIMPLE.map(key)}</div>
			</div>
		</div>
	);
}
