/**
 * A formula of x written by hand (R-155): `x^3 - 3x + 1`, `2sin(x)`, `|x| - 1`, `1/(x - 1)`.
 * Parsed by hand into a tree; nothing is ever run as code, so a formula from the clipboard or
 * from the AI (R-157) can only be a curve or a refusal.
 */

/** The longest formula accepted, in characters. */
export const EXPR_MAX = 200;

type FnName =
	| "sin"
	| "cos"
	| "tan"
	| "tg"
	| "ctg"
	| "cot"
	| "sqrt"
	| "abs"
	| "ln"
	| "log"
	| "exp";

export type ExprNode =
	| { t: "num"; v: number; s: string }
	| { t: "x" }
	| { t: "pi" }
	| { t: "e" }
	| { t: "neg"; a: ExprNode }
	| { t: "abs"; a: ExprNode }
	| { t: "fn"; f: FnName; a: ExprNode; base?: ExprNode }
	| {
			t: "bin";
			op: "+" | "-" | "*" | "/" | "^";
			a: ExprNode;
			b: ExprNode;
	  };

export type ExprResult =
	| { ok: true; node: ExprNode }
	| { ok: false; error: string };

const FNS: FnName[] = [
	"sqrt",
	"sin",
	"cos",
	"tan",
	"tg",
	"ctg",
	"cot",
	"abs",
	"ln",
	"log",
	"exp",
];
/** Every name, longest first, so that `exp` is not read as `e` and `x`. */
const NAMES = [...FNS, "pi", "e", "x"].sort((a, b) => b.length - a.length);

type Token =
	| { k: "num"; v: number; s: string }
	| { k: "name"; s: string }
	| { k: "op"; s: string };

class Refusal extends Error {}

function tokens(src: string): Token[] {
	const text = src
		.replace(/−/g, "-")
		.replace(/[·×]/g, "*")
		.replace(/²/g, "^2")
		.replace(/³/g, "^3")
		.replace(/π/g, "pi")
		.replace(/√/g, "sqrt");
	const out: Token[] = [];
	let i = 0;
	while (i < text.length) {
		const ch = text[i];
		if (/\s/.test(ch)) {
			i++;
		} else if (/[0-9.,]/.test(ch)) {
			let j = i;
			while (j < text.length && /[0-9.,]/.test(text[j])) j++;
			const raw = text.slice(i, j);
			const s = raw.replace(",", ".");
			if (!/^(\d+(\.\d+)?|\.\d+)$/.test(s))
				throw new Refusal(`Zła liczba „${raw}”`);
			out.push({ k: "num", v: Number(s), s });
			i = j;
		} else if (/[a-zA-Z]/.test(ch)) {
			let j = i;
			while (j < text.length && /[a-zA-Z]/.test(text[j])) j++;
			const run = text.slice(i, j);
			let at = 0;
			while (at < run.length) {
				const name = NAMES.find((n) => run.startsWith(n, at));
				if (!name) throw new Refusal(`Nieznana nazwa „${run}”`);
				out.push({ k: "name", s: name });
				at += name.length;
			}
			i = j;
		} else if ("+-*/^()|_".includes(ch)) {
			out.push({ k: "op", s: ch });
			i++;
		} else {
			throw new Refusal(`Nieznany znak „${ch}”`);
		}
	}
	return out;
}

class Parser {
	private pos = 0;
	/** How many bars are open around this point: a bar after a value then closes one. */
	private bars = 0;
	constructor(private toks: Token[]) {}

	private peek(): Token | undefined {
		return this.toks[this.pos];
	}

	private isOp(s: string): boolean {
		const t = this.peek();
		return t?.k === "op" && t.s === s;
	}

	parse(): ExprNode {
		const node = this.sum();
		const left = this.peek();
		if (left) {
			if (left.k === "op" && left.s === ")")
				throw new Refusal("Za dużo nawiasów )");
			throw new Refusal(`Niepotrzebne „${left.s}”`);
		}
		return node;
	}

	private sum(): ExprNode {
		let node = this.product();
		while (this.isOp("+") || this.isOp("-")) {
			const op = (this.toks[this.pos++] as { s: "+" | "-" }).s;
			node = { t: "bin", op, a: node, b: this.product() };
		}
		return node;
	}

	/** Whether a value starts here, for multiplication without a sign. */
	private startsValue(): boolean {
		const t = this.peek();
		if (!t) return false;
		if (t.k !== "op") return true;
		return t.s === "(" || (t.s === "|" && this.bars === 0);
	}

	private product(): ExprNode {
		let node = this.unary();
		for (;;) {
			if (this.isOp("*") || this.isOp("/")) {
				const op = (this.toks[this.pos++] as { s: "*" | "/" }).s;
				node = { t: "bin", op, a: node, b: this.unary() };
			} else if (this.startsValue()) {
				node = { t: "bin", op: "*", a: node, b: this.power() };
			} else return node;
		}
	}

	private unary(): ExprNode {
		if (this.isOp("-")) {
			this.pos++;
			return { t: "neg", a: this.unary() };
		}
		if (this.isOp("+")) {
			this.pos++;
			return this.unary();
		}
		return this.power();
	}

	private power(): ExprNode {
		const base = this.atom();
		if (!this.isOp("^")) return base;
		this.pos++;
		return { t: "bin", op: "^", a: base, b: this.unary() };
	}

	private atom(): ExprNode {
		const t = this.peek();
		if (!t) throw new Refusal("Wzór niedokończony");
		this.pos++;
		if (t.k === "num") return { t: "num", v: t.v, s: t.s };
		if (t.k === "name") {
			if (t.s === "x" || t.s === "pi" || t.s === "e")
				return { t: t.s } as ExprNode;
			const f = t.s as FnName;
			let base: ExprNode | undefined;
			if (f === "log" && this.isOp("_")) {
				this.pos++;
				base = this.atom();
			}
			if (!this.peek() || !this.startsValue())
				throw new Refusal(`Po ${f} brakuje argumentu`);
			const a = this.isOp("(") ? this.atom() : this.power();
			return base ? { t: "fn", f, a, base } : { t: "fn", f, a };
		}
		if (t.s === "(") {
			const bars = this.bars;
			this.bars = 0;
			const inner = this.sum();
			if (!this.isOp(")")) throw new Refusal("Brakuje nawiasu )");
			this.pos++;
			this.bars = bars;
			return inner;
		}
		if (t.s === "|") {
			this.bars++;
			const inner = this.sum();
			if (!this.isOp("|")) throw new Refusal("Brakuje zamykającej kreski |");
			this.pos++;
			this.bars--;
			return { t: "abs", a: inner };
		}
		throw new Refusal("Wzór niedokończony");
	}
}

/** Reads a formula of x, or says in Polish what is wrong with it. */
export function parseExpr(src: string): ExprResult {
	if (src.length > EXPR_MAX)
		return { ok: false, error: `Wzór może mieć najwyżej ${EXPR_MAX} znaków` };
	if (src.trim() === "") return { ok: false, error: "Wpisz wzór" };
	try {
		return { ok: true, node: new Parser(tokens(src)).parse() };
	} catch (e) {
		if (e instanceof Refusal) return { ok: false, error: e.message };
		throw e;
	}
}

type Fx = (x: number) => number;

const FN_IMPL: Record<FnName, (v: number) => number> = {
	sin: Math.sin,
	cos: Math.cos,
	tan: Math.tan,
	tg: Math.tan,
	ctg: (v) => 1 / Math.tan(v),
	cot: (v) => 1 / Math.tan(v),
	sqrt: Math.sqrt,
	abs: Math.abs,
	ln: Math.log,
	log: Math.log10,
	exp: Math.exp,
};

function compile(n: ExprNode): Fx {
	switch (n.t) {
		case "num": {
			const v = n.v;
			return () => v;
		}
		case "x":
			return (x) => x;
		case "pi":
			return () => Math.PI;
		case "e":
			return () => Math.E;
		case "neg": {
			const a = compile(n.a);
			return (x) => -a(x);
		}
		case "abs": {
			const a = compile(n.a);
			return (x) => Math.abs(a(x));
		}
		case "fn": {
			const a = compile(n.a);
			if (n.base) {
				const b = compile(n.base);
				return (x) => Math.log(a(x)) / Math.log(b(x));
			}
			const f = FN_IMPL[n.f];
			return (x) => f(a(x));
		}
		case "bin": {
			const a = compile(n.a);
			const b = compile(n.b);
			switch (n.op) {
				case "+":
					return (x) => a(x) + b(x);
				case "-":
					return (x) => a(x) - b(x);
				case "*":
					return (x) => a(x) * b(x);
				case "/":
					return (x) => a(x) / b(x);
				case "^":
					return (x) => a(x) ** b(x);
			}
		}
	}
}

const compiled = new Map<string, Fx | null>();

/** The formula as a function of x (NaN where it is undefined), or null when it does not parse. */
export function exprFn(src: string): Fx | null {
	let f = compiled.get(src);
	if (f === undefined) {
		const r = parseExpr(src);
		f = r.ok ? compile(r.node) : null;
		if (compiled.size >= 500) compiled.clear();
		compiled.set(src, f);
	}
	return f;
}

/** How tightly a node holds together, for brackets in LaTeX. */
function rank(n: ExprNode): number {
	if (n.t === "bin")
		return n.op === "+" || n.op === "-" ? 1 : n.op === "^" ? 4 : 2;
	if (n.t === "neg") return 1.5;
	return 5;
}

const paren = (s: string) => `\\left(${s}\\right)`;
const FN_TEX: Record<FnName, string> = {
	sin: "\\sin",
	cos: "\\cos",
	tan: "\\tan",
	tg: "\\operatorname{tg}",
	ctg: "\\operatorname{ctg}",
	cot: "\\cot",
	sqrt: "",
	abs: "",
	ln: "\\ln",
	log: "\\log",
	exp: "\\exp",
};

/** The formula in LaTeX with only the brackets it needs, for setting it as a formula. */
export function exprLatex(n: ExprNode): string {
	const wrap = (c: ExprNode, below: number) =>
		rank(c) < below ? paren(exprLatex(c)) : exprLatex(c);
	switch (n.t) {
		case "num":
			return n.s;
		case "x":
			return "x";
		case "pi":
			return "\\pi";
		case "e":
			return "e";
		case "neg":
			return `-${wrap(n.a, 2)}`;
		case "abs":
			return `\\left|${exprLatex(n.a)}\\right|`;
		case "fn":
			if (n.f === "sqrt") return `\\sqrt{${exprLatex(n.a)}}`;
			if (n.f === "abs") return `\\left|${exprLatex(n.a)}\\right|`;
			return `${FN_TEX[n.f]}${n.base ? `_{${exprLatex(n.base)}}` : ""}${paren(exprLatex(n.a))}`;
		case "bin": {
			if (n.op === "/") return `\\frac{${exprLatex(n.a)}}{${exprLatex(n.b)}}`;
			if (n.op === "^") return `${wrap(n.a, 5)}^{${exprLatex(n.b)}}`;
			if (n.op === "*") {
				const l = wrap(n.a, 2);
				const r = wrap(n.b, 2);
				return /^[0-9.]/.test(r) ? `${l}\\cdot ${r}` : `${l}${r}`;
			}
			const r = n.op === "-" ? wrap(n.b, 2) : wrap(n.b, 1.6);
			return `${exprLatex(n.a)}${n.op}${r}`;
		}
	}
}
