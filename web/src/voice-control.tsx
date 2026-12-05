import { useEffect, useRef, useState } from "preact/hooks";
import * as api from "./api";
import { Icon } from "./icon";
import { type Session, startVoice } from "./recording";
import type { Peer } from "./sync/sync";

/** How long the recording may seem gone (the recorder reconnecting) before the voice ends. */
export const STOP_AFTER_MS = 4000;

interface Props {
	boardId: string;
	/** The name we use on the board; it labels the track. */
	name: string;
	peers: Peer[];
	selfId: string;
	/** Told when our microphone starts (true) and stops (false), for the mark everyone sees. */
	onVoice?: (on: boolean) => void;
	/** Starts the track; a test hands in a stand-in. */
	start?: typeof startVoice;
}

/**
 * "Dołącz głos do nagrania" (R-116): while somebody records the lesson, anyone else may add
 * their own microphone as a separate track. Nobody's voice is recorded without this press.
 */
export function VoiceControl({
	boardId,
	name,
	peers,
	selfId,
	onVoice,
	start = startVoice,
}: Props) {
	const [phase, setPhase] = useState<"idle" | "joining" | "on" | "saving">(
		"idle",
	);
	const [error, setError] = useState("");
	const session = useRef<Session | undefined>(undefined);
	const alive = useRef(true);
	const self = peers.find((p) => p.id === selfId);
	const offered =
		!self?.recording && peers.some((p) => p.recording && p.id !== selfId);

	const tell = useRef(onVoice);
	tell.current = onVoice;
	const wasOn = useRef(false);
	useEffect(() => {
		const on = phase === "on";
		if (on !== wasOn.current) tell.current?.(on);
		wasOn.current = on;
	}, [phase]);

	const stop = async () => {
		const s = session.current;
		if (!s) return;
		session.current = undefined;
		setPhase("saving");
		try {
			await s.stop();
		} catch (e) {
			setError(api.errorMessage(e));
		}
		setPhase("idle");
	};

	// The voice ends with the recording.
	const over = phase === "on" && !offered;
	useEffect(() => {
		if (!over) return;
		const t = setTimeout(() => void stop(), STOP_AFTER_MS);
		return () => clearTimeout(t);
	}, [over]);
	// Leaving the board ends it too (what was said is kept).
	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
			void session.current?.stop().catch(() => {});
		};
	}, []);
	// Closing the tab would lose the end of the track.
	useEffect(() => {
		if (phase !== "on" && phase !== "saving") return;
		const beforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
		addEventListener("beforeunload", beforeUnload);
		return () => removeEventListener("beforeunload", beforeUnload);
	}, [phase]);

	const join = async () => {
		setError("");
		setPhase("joining");
		try {
			const s = await start(boardId, name, (why) => {
				session.current = undefined;
				setPhase("idle");
				setError(why ?? "");
			});
			if (!alive.current) {
				void s.stop().catch(() => {});
				return;
			}
			session.current = s;
			setPhase("on");
		} catch (e) {
			setPhase("idle");
			setError(api.errorMessage(e));
		}
	};

	if (!offered && phase === "idle") return null;
	const on = phase === "on";
	const busy = phase === "joining" || phase === "saving";
	const label = on ? "Odłącz głos" : "Dołącz głos do nagrania";
	return (
		<>
			<div class={`follow-chip voice-chip${on ? " on" : ""}`}>
				<button
					type="button"
					class="chip-text"
					aria-label={label}
					title={label}
					aria-pressed={on}
					disabled={busy}
					onClick={() => void (on ? stop() : join())}
				>
					<Icon name="mic" />
					<span>
						{phase === "saving" ? "Zapisuję…" : on ? "Odłącz głos" : label}
					</span>
				</button>
			</div>
			{error && (
				<div class="follow-chip notice" role="alert">
					{error}
				</div>
			)}
		</>
	);
}
