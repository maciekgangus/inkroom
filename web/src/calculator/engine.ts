/**
 * The arithmetic of the board's calculator (R-159): what the keys gave, worked out by a small
 * parser of its own (no `eval`).
 */

export type Angle = "deg" | "rad";

/** What one key puts in: a character or a function with its bracket; a number is a result carried on. */
export type Token = string | number;

export type Result = { value: number } | { error: string };

const BROKEN = "Niepełne wyrażenie";
const DOMAIN = "Poza dziedziną";
const BY_ZERO = "Nie można dzielić przez zero";
const TOO_BIG = "Wynik za duży";

class CalcError extends Error {}

const fail = (message: string): never => {
	throw new CalcError(message);
};

/** A difference or a wave that should be nothing comes out as dust; this sweeps it. */
const snap = (v: number, scale = 1) => (Math.abs(v) < 1e-14 * scale ? 0 : v);

const inverse = (v: number) => (v === 0 ? fail(BY_ZERO) : 1 / v);

function factorial(n: number): number {
	if (n < 0 || !Number.isInteger(n)) return fail(DOMAIN);
	if (n > 170) return fail(TOO_BIG);
	let out = 1;
	for (let i = 2; i <= n; i++) out *= i;
	return out;
}

const FUNCTIONS: Record<string, (x: number, angle: Angle) => number> = {
	"(": (x) => x,
	"sin(": (x, a) => snap(Math.sin(toRad(x, a)), 100),
	"cos(": (x, a) => snap(Math.cos(toRad(x, a)), 100),
	"tan(": (x, a) => {
		const r = toRad(x, a);
		if (snap(Math.cos(r), 100) === 0) return fail(DOMAIN);
		return snap(Math.tan(r), 100);
	},
	"sin⁻¹(": (x, a) => fromRad(Math.asin(x), a),
	"cos⁻¹(": (x, a) => fromRad(Math.acos(x), a),
	"tan⁻¹(": (x, a) => fromRad(Math.atan(x), a),
	"ln(": (x) => (x > 0 ? Math.log(x) : fail(DOMAIN)),
	"log(": (x) => (x > 0 ? Math.log10(x) : fail(DOMAIN)),
	"√(": (x) => Math.sqrt(x),
	"abs(": (x) => Math.abs(x),
};

const toRad = (x: number, a: Angle) => (a === "deg" ? (x * Math.PI) / 180 : x);
const fromRad = (x: number, a: Angle) =>
	a === "deg" ? (x * 180) / Math.PI : x;

const isDigit = (t: Token | undefined) =>
	typeof t === "string" && /^[0-9,]$/.test(t);

/** Whether a value begins here, so that "2π" and "3(1+1)" are products. */
const startsValue = (t: Token | undefined) =>
	t !== undefined &&
	(typeof t === "number" ||
		isDigit(t) ||
		t === "π" ||
		t === "e" ||
		t in FUNCTIONS);

export function evaluate(tokens: Token[], angle: Angle): Result {
	let at = 0;
	const peek = () => tokens[at];
	const take = (t: Token) => {
		if (peek() !== t) return false;
		at++;
		return true;
	};

	function sum(): number {
		let left = product().value;
		while (peek() === "+" || peek() === "−") {
			const sign = tokens[at++] === "+" ? 1 : -1;
			const right = product();
			// "200 + 10%" is a tenth more than 200, as on the calculator of a phone.
			const add = right.percent ? left * right.value : right.value;
			left = snap(left + sign * add, Math.max(Math.abs(left), Math.abs(add)));
		}
		return left;
	}

	function product(): { value: number; percent: boolean } {
		let { value, percent } = signed();
		for (;;) {
			if (take("×")) value *= signed().value;
			else if (take("÷")) value *= inverse(signed().value);
			else if (startsValue(peek())) value *= signed().value;
			else return { value, percent };
			percent = false;
		}
	}

	function signed(): { value: number; percent: boolean } {
		if (take("−")) {
			const { value, percent } = signed();
			return { value: -value, percent };
		}
		const base = postfixed();
		if (!take("^")) return base;
		return { value: base.value ** signed().value, percent: false };
	}

	function postfixed(): { value: number; percent: boolean } {
		let value = primary();
		let percent = false;
		for (;;) {
			if (take("²")) value **= 2;
			else if (take("!")) value = factorial(value);
			else if (take("⁻¹")) value = inverse(value);
			else if (take("%")) {
				value /= 100;
				percent = true;
				continue;
			} else return { value, percent };
			percent = false;
		}
	}

	function primary(): number {
		const t = tokens[at++];
		if (typeof t === "number") return t;
		if (isDigit(t)) {
			let text = t as string;
			while (isDigit(peek())) text += tokens[at++];
			const value = Number(text.replace(",", "."));
			return Number.isNaN(value) ? fail(BROKEN) : value;
		}
		if (t === "π") return Math.PI;
		if (t === "e") return Math.E;
		const apply = t === undefined ? undefined : FUNCTIONS[t];
		if (!apply) return fail(BROKEN);
		const inside = sum();
		// Brackets left open at the end close themselves.
		if (!take(")") && at < tokens.length) fail(BROKEN);
		return apply(inside, angle);
	}

	try {
		const value = sum();
		if (at < tokens.length) return { error: BROKEN };
		if (Number.isNaN(value)) return { error: DOMAIN };
		if (!Number.isFinite(value)) return { error: TOO_BIG };
		return { value: value === 0 ? 0 : value };
	} catch (e) {
		if (e instanceof CalcError) return { error: e.message };
		throw e;
	}
}

/** Twelve significant digits with a decimal comma: enough, and 0,1 + 0,2 reads 0,3. */
export function formatNumber(value: number): string {
	return String(Number(value.toPrecision(12)))
		.replace(".", ",")
		.replaceAll(/^-|(?<=e)-/g, "−");
}
