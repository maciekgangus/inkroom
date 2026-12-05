import katex from "katex";
import "katex/dist/katex.min.css";
import { useLayoutEffect, useRef } from "preact/hooks";
import { type Inline, parseInline, parseRich } from "./rich";

/** A formula typeset by KaTeX; a broken one shows its source in red. */
function Formula({ tex, display }: { tex: string; display?: boolean }) {
	const ref = useRef<HTMLSpanElement>(null);
	useLayoutEffect(() => {
		if (!ref.current) return;
		// trust: false keeps commands that load or link anything switched off; the macro limit
		// stops a formula that expands without end.
		katex.render(tex, ref.current, {
			displayMode: display,
			throwOnError: false,
			trust: false,
			maxExpand: 200,
			maxSize: 20,
		});
	}, [tex, display]);
	return <span ref={ref} class={display ? "chat-math" : undefined} />;
}

function inline(parts: Inline[]) {
	return parts.map((p, i) => {
		const key = `${i}${p.type}`;
		if (p.type === "math") return <Formula key={key} tex={p.tex} />;
		if (p.type === "code") return <code key={key}>{p.text}</code>;
		if (p.type === "bold") return <strong key={key}>{inline(p.parts)}</strong>;
		return <span key={key}>{p.text}</span>;
	});
}

/** Markdown with LaTeX, as the chat and its editor preview show it. */
export function RichText({ source }: { source: string }) {
	return (
		<div class="chat-rich">
			{parseRich(source).map((b, i) => {
				const key = `${i}${b.type}`;
				if (b.type === "math") return <Formula key={key} tex={b.tex} display />;
				if (b.type === "rule") return <hr key={key} />;
				if (b.type === "heading")
					return <h4 key={key}>{inline(parseInline(b.text))}</h4>;
				if (b.type === "paragraph")
					return <p key={key}>{inline(parseInline(b.text))}</p>;
				const List = b.ordered ? "ol" : "ul";
				return (
					<List key={key}>
						{b.items.map((item, n) => (
							<li key={n}>{inline(parseInline(item))}</li>
						))}
					</List>
				);
			})}
		</div>
	);
}
