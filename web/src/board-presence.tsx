import { useEffect, useState } from "preact/hooks";
import * as api from "./api";
import { avatarUrl } from "./avatars";
import { cursorColor } from "./cursor-colors";
import { closeOnDismiss } from "./dismiss";

/** How often the panel asks who is on its boards. */
const ASK_EVERY_MS = 10_000;
/** How many people are shown as chips; the rest are counted. */
const MAX_SHOWN = 3;

/**
 * Who is on each board of the panel right now (R-161). Asked again every few seconds while the
 * tab is visible and at once when it comes back. When asking fails nobody is shown: old chips
 * would claim somebody is there.
 */
export function useBoardPresence(): Record<string, api.PresentPerson[]> {
	const [boards, setBoards] = useState<Record<string, api.PresentPerson[]>>({});
	useEffect(() => {
		let asked = 0;
		let alive = true;
		const ask = () => {
			if (document.visibilityState === "hidden") return;
			const turn = ++asked;
			// Only the answer to the latest question counts, whatever order they arrive in.
			const take = (next: Record<string, api.PresentPerson[]>) => {
				if (alive && turn === asked) setBoards(next);
			};
			api.boardPresence().then(
				(r) => take(r.boards ?? {}),
				() => take({}),
			);
		};
		ask();
		const timer = setInterval(ask, ASK_EVERY_MS);
		document.addEventListener("visibilitychange", ask);
		return () => {
			alive = false;
			clearInterval(timer);
			document.removeEventListener("visibilitychange", ask);
		};
	}, []);
	return boards;
}

/** The first letter or digit of a name, in capitals, or ? if it has none. */
const initial = (name: string): string =>
	name.match(/[\p{L}\p{N}]/u)?.[0].toLocaleUpperCase() ?? "?";

/**
 * The people on one board, on its entry in the panel (R-161): a green dot and a few chips.
 * Pointing at them or pressing them names everybody; it never opens the board.
 */
export function BoardPresence({
	boardId,
	people,
}: {
	boardId: string;
	people: api.PresentPerson[];
}) {
	const [open, setOpen] = useState(false);
	const wrap = `presence-${boardId}`;

	useEffect(() => {
		if (!open) return;
		return closeOnDismiss(`.${wrap}`, () => setOpen(false));
	}, [open, wrap]);

	const names = people.map((p) => p.name).join(", ");
	const rest = people.length - MAX_SHOWN;
	return (
		<span class={`presence ${wrap}${open ? " open" : ""}`}>
			<button
				type="button"
				class="presence-btn"
				aria-label={`Teraz na tablicy: ${names}`}
				aria-expanded={open}
				onClick={(e) => {
					e.preventDefault();
					e.stopPropagation();
					setOpen((v) => !v);
				}}
			>
				<span class="presence-dot" aria-hidden="true" />
				{people.slice(0, MAX_SHOWN).map((p, i) => {
					const picture = avatarUrl(p.avatar);
					return (
						<span
							// biome-ignore lint/suspicious/noArrayIndexKey: two guests may share a name.
							key={i}
							class="presence-chip"
							aria-hidden="true"
							style={{ background: cursorColor(p.name) }}
						>
							{picture ? <img src={picture} alt="" /> : initial(p.name)}
						</span>
					);
				})}
				{rest > 0 && (
					<span class="presence-more" aria-hidden="true">
						+{rest}
					</span>
				)}
			</button>
			<span class="presence-names" aria-hidden="true">
				<span class="presence-title">Teraz na tablicy</span>
				<ul>
					{people.map((p, i) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: two guests may share a name.
						<li key={i}>{p.name}</li>
					))}
				</ul>
			</span>
		</span>
	);
}
