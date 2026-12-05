import { useEffect, useRef, useState } from "preact/hooks";
import { avatarUrl } from "./avatars";
import { cursorColor } from "./cursor-colors";
import { Icon } from "./icon";
import type { Peer } from "./sync/sync";

/** How many people are shown as chips; the rest are counted. */
const MAX_SHOWN = 5;

/** The first letter or digit of a name, in capitals, or ? if it has none. */
const initial = (name: string): string =>
	name.match(/[\p{L}\p{N}]/u)?.[0].toLocaleUpperCase() ?? "?";

interface Props {
	peers: Peer[];
	/** Our own id: we come first and are marked. */
	selfId: string;
	/** The colour of each person, chosen for the whole board so no two are alike. */
	colors?: Map<string, string>;
	/** Given to the board's owner: pressing another person's chip calls it (R-016). */
	onSelect?: (peer: Peer, at: { x: number; y: number }) => void;
	/** Pressing another person's chip starts or stops following their view (R-093). */
	onFollow?: (peer: Peer) => void;
	/** The id of the person whose view we follow: their chip is marked. */
	following?: string;
}

/** Who is on the board right now: a coloured chip per person in the top right corner (R-046). */
export function Participants({
	peers,
	selfId,
	colors,
	onSelect,
	onFollow,
	following,
}: Props) {
	const [moreOpen, setMoreOpen] = useState(false);
	const moreRef = useRef<HTMLButtonElement>(null);
	const hasOverflow = peers.length > MAX_SHOWN;

	useEffect(() => {
		if (!hasOverflow && moreOpen) setMoreOpen(false);
	}, [hasOverflow, moreOpen]);

	useEffect(() => {
		if (!moreOpen) return;
		const onDown = (e: PointerEvent) => {
			if (
				moreRef.current &&
				e.target instanceof Node &&
				moreRef.current.contains(e.target)
			) {
				return;
			}
			setMoreOpen(false);
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") setMoreOpen(false);
		};
		document.addEventListener("pointerdown", onDown, true);
		document.addEventListener("keydown", onKey, true);
		return () => {
			document.removeEventListener("pointerdown", onDown, true);
			document.removeEventListener("keydown", onKey, true);
		};
	}, [moreOpen]);

	if (peers.length === 0) return null;
	const ordered = [
		...peers.filter((p) => p.id === selfId),
		...peers.filter((p) => p.id !== selfId),
	];
	const shown = ordered.slice(0, MAX_SHOWN);
	const rest = ordered.slice(MAX_SHOWN);
	const restNames = rest.map((p) => p.name).join(", ");
	return (
		<ul class="participants" aria-label="Uczestnicy">
			{peers.some((p) => p.recording) && (
				// Everyone sees that the lesson is recorded (R-094): consent is the owner's to get.
				<li
					class="rec-indicator"
					role="status"
					aria-label="Trwa nagrywanie"
					title="Trwa nagrywanie"
				>
					<span class="rec-dot" aria-hidden="true" />
				</li>
			)}
			{shown.map((p) => {
				const label = p.id === selfId ? `${p.name} (Ty)` : p.name;
				const color = colors?.get(p.id) ?? cursorColor(p.id);
				// Their microphone goes into the recording (R-116).
				const note = `${p.muted ? ": nie może rysować" : ""}${p.voice ? ": głos w nagraniu" : ""}`;
				const common = {
					class: `participant${p.id === selfId ? " self" : ""}${p.muted ? " muted" : ""}${p.id === following ? " following" : ""}`,
					title: `${label}${note}${
						onFollow && !onSelect && p.id !== selfId
							? ". Kliknij, by patrzeć tam, gdzie ta osoba"
							: ""
					}`,
					"aria-label": label,
					"data-color": color,
					"data-name": label,
					style: { background: color },
				};
				const mark = p.muted ? (
					<span class="muted-mark" aria-hidden="true" />
				) : null;
				const voiceMark = p.voice ? (
					<span class="voice-mark" aria-hidden="true">
						<Icon name="mic" />
					</span>
				) : null;
				// The account's picture on a disc of the person's colour, or the first letter (R-111).
				const picture = avatarUrl(p.avatar);
				const face = picture ? (
					<img class="participant-picture" src={picture} alt="" />
				) : (
					initial(p.name)
				);
				if ((onSelect || onFollow) && p.id !== selfId) {
					return (
						<li key={p.id} class="participant-slot">
							<button
								type="button"
								{...common}
								onClick={(e) => {
									if (!onSelect) {
										onFollow?.(p);
										return;
									}
									const r = e.currentTarget.getBoundingClientRect();
									onSelect(p, { x: r.right - 264, y: r.bottom + 8 });
								}}
							>
								{face}
								{mark}
								{voiceMark}
							</button>
						</li>
					);
				}
				return (
					<li key={p.id} {...common}>
						{face}
						{mark}
						{voiceMark}
					</li>
				);
			})}
			{rest.length > 0 && (
				<li class="participant-slot">
					<button
						ref={moreRef}
						type="button"
						class={`participants-more${moreOpen ? " open" : ""}`}
						aria-label={`Pozostali uczestnicy: ${restNames}`}
						aria-expanded={moreOpen}
						title={restNames}
						data-name={restNames}
						onClick={() => setMoreOpen((v) => !v)}
					>
						+{rest.length}
					</button>
				</li>
			)}
		</ul>
	);
}
