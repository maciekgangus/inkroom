import type { FunctionComponent } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "../icon";
import { Portal } from "../portal";
import * as api from "./api";
import type { ChatPanelProps } from "./chat-panel";
import { type ChatEvent, isBusy, type Thread } from "./model";

/** Passes the room's chat messages to whoever listens. */
export function chatBus() {
	const listeners = new Set<(e: ChatEvent) => void>();
	return {
		emit: (e: ChatEvent) => {
			for (const on of listeners) on(e);
		},
		subscribe: (on: (e: ChatEvent) => void) => {
			listeners.add(on);
			return () => void listeners.delete(on);
		},
	};
}

type Props = Omit<
	ChatPanelProps,
	"open" | "onClose" | "startNow" | "onStarted"
>;

/**
 * The way into the AI chat (R-145): a tab on the right edge, shown only where there is a chat
 * to use or turn on, and "Zapytaj AI" while something is selected. The panel and the formula
 * typesetting are fetched when first opened, so a board loads no slower for them; once there
 * it only slides out of sight.
 */
export function ChatEntry(props: Props) {
	const [state, setState] = useState({ shown: false, canAsk: false });
	const [open, setOpen] = useState(false);
	const [startNow, setStartNow] = useState(false);
	const [Panel, setPanel] = useState<FunctionComponent<ChatPanelProps> | null>(
		null,
	);
	const [failed, setFailed] = useState(false);
	/** What the hidden tab tells: the model is working, or has answered unseen. */
	const [working, setWorking] = useState(false);
	const [fresh, setFresh] = useState(false);
	const busy = useRef(new Set<string>());
	const opened = useRef(open);
	opened.current = open;

	const follow = useCallback((t: Thread) => {
		if (isBusy(t)) busy.current.add(t.id);
		else if (busy.current.delete(t.id) && !opened.current) setFresh(true);
		setWorking(busy.current.size > 0);
	}, []);

	const look = useCallback(() => {
		api
			.getChat(props.boardId)
			.then((i) => {
				setState({
					shown: i.available && (i.enabled || i.canEnable),
					canAsk: i.canAsk,
				});
				for (const t of i.threads) follow(t);
			})
			.catch(() => {}); // offline: no tab
	}, [props.boardId, follow]);

	useEffect(() => {
		look();
		return props.subscribe((e) => {
			if (e.t === "chat_settings") look();
			else if (e.t === "chat") follow(e.thread);
			else if (e.t === "chat_gone") {
				busy.current.delete(e.threadId);
				setWorking(busy.current.size > 0);
			}
		});
	}, [look, follow, props.subscribe]);

	const show = (start: boolean) => {
		setOpen(true);
		setFresh(false);
		setStartNow(start);
		setFailed(false);
		if (!Panel)
			import("./chat-panel")
				.then((m) => setPanel(() => m.ChatPanel))
				.catch(() => setFailed(true));
	};

	if (!state.shown) return null;
	const mood = working ? "busy" : fresh ? "fresh" : "idle";
	return (
		// Outside the top bar, which would move and clip them.
		<Portal>
			<button
				type="button"
				class="chat-dock"
				aria-label="Czat AI"
				aria-expanded={open}
				data-state={mood}
				title={
					working
						? "Czat AI: odpowiada"
						: fresh
							? "Czat AI: nowa odpowiedź"
							: "Czat AI"
				}
				onClick={() => show(false)}
			>
				<Icon name="chat" />
				<span class="chat-dock-mark" />
			</button>
			{state.canAsk && props.hasSelection && !open && (
				<button
					type="button"
					class="chat-pill primary"
					onClick={() => show(true)}
				>
					<Icon name="chat" /> Zapytaj AI
				</button>
			)}
			{Panel && (
				<Panel
					{...props}
					open={open}
					startNow={startNow}
					onStarted={() => setStartNow(false)}
					onClose={() => {
						setOpen(false);
						setFresh(false);
					}}
				/>
			)}
			{open && failed && (
				<div class="toast" role="alert">
					Nie udało się wczytać czatu. Spróbuj ponownie.
				</div>
			)}
		</Portal>
	);
}
