/**
 * The little Markdown with LaTeX the model writes: headings, lists, paragraphs, rules, bold,
 * code and formulas. It only splits text; nothing in it ever becomes HTML.
 */

export type Block =
	| { type: "heading"; text: string }
	| { type: "list"; ordered: boolean; items: string[] }
	| { type: "paragraph"; text: string }
	| { type: "math"; tex: string }
	| { type: "rule" };

export type Inline =
	| { type: "text"; text: string }
	| { type: "code"; text: string }
	| { type: "math"; tex: string }
	| { type: "bold"; parts: Inline[] };

const DISPLAY = /\$\$([\s\S]*?)(?:\$\$|$)|\\\[([\s\S]*?)(?:\\\]|$)/g;

export function parseRich(source: string): Block[] {
	const out: Block[] = [];
	let from = 0;
	for (const m of source.matchAll(DISPLAY)) {
		textBlocks(source.slice(from, m.index), out);
		const tex = (m[1] ?? m[2] ?? "").trim();
		if (tex) out.push({ type: "math", tex });
		from = m.index + m[0].length;
	}
	textBlocks(source.slice(from), out);
	return out;
}

function textBlocks(text: string, out: Block[]): void {
	let open: Block | null = null;
	for (const line of text.split("\n")) {
		const heading = /^\s*#{1,6}\s+(.*)$/.exec(line);
		const item = /^\s*(?:([-*])|\d+[.)])\s+(.*)$/.exec(line);
		if (!line.trim()) {
			open = null;
		} else if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
			out.push({ type: "rule" });
			open = null;
		} else if (heading) {
			out.push({ type: "heading", text: heading[1] });
			open = null;
		} else if (item) {
			const ordered = !item[1];
			if (open?.type === "list" && open.ordered === ordered) {
				open.items.push(item[2]);
			} else {
				open = { type: "list", ordered, items: [item[2]] };
				out.push(open);
			}
		} else if (open?.type === "paragraph") {
			open.text += `\n${line}`;
		} else {
			open = { type: "paragraph", text: line };
			out.push(open);
		}
	}
}

const INLINE = /`([^`]+)`|\*\*([\s\S]+?)\*\*|\$([^$\n]+)\$|\\\(([\s\S]+?)\\\)/g;

export function parseInline(text: string): Inline[] {
	const out: Inline[] = [];
	let from = 0;
	for (const m of text.matchAll(INLINE)) {
		if (m.index > from)
			out.push({ type: "text", text: text.slice(from, m.index) });
		if (m[1] !== undefined) out.push({ type: "code", text: m[1] });
		else if (m[2] !== undefined)
			out.push({ type: "bold", parts: parseInline(m[2]) });
		else out.push({ type: "math", tex: (m[3] ?? m[4]).trim() });
		from = m.index + m[0].length;
	}
	if (from < text.length) out.push({ type: "text", text: text.slice(from) });
	return out;
}
