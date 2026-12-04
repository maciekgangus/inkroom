import type { FunctionComponent } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import { Icon } from "../icon";
import { Portal } from "../portal";
import * as api from "./api";
import type { ChatPanelProps } from "./chat-panel";
import type { ChatEvent } from "./model";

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

type Props = Omit<ChatPanelProps, "onClose" | "startNow" | "onStarted">;

/**
 * The way into the AI chat (R-145): a button, shown only where there is a chat to use or turn
 * on, and "Zapytaj AI" while something is selected. The panel and the formula typesetting are
 * fetched when first opened, so a board loads no slower for them.
 */
export function ChatEntry(props: Props) {
	const [state, setState] = useState({ shown: false, canAsk: false });
	const [open, setOpen] = useState(false);
	const [startNow, setStartNow] = useState(false);
	const [Panel, setPanel] = useState<FunctionComponent<ChatPanelProps> | null>(
		null,
	);
	const [failed, setFailed] = useState(false);

	const look = useCallback(() => {
		api
			.getChat(props.boardId)
			.then((i) =>
				setState({
					shown: i.available && (i.enabled || i.canEnable),
					canAsk: i.canAsk,
				}),
			)
			.catch(() => {}); // offline: no button
	}, [props.boardId]);

	useEffect(() => {
		look();
		return props.subscribe((e) => {
			if (e.t === "chat_settings") look();
		});
	}, [look, props.subscribe]);

	const show = (start: boolean) => {
		setOpen(true);
		setStartNow(start);
		setFailed(false);
		if (!Panel)
			import("./chat-panel")
				.then((m) => setPanel(() => m.ChatPanel))
				.catch(() => setFailed(true));
	};

	if (!state.shown) return null;
	return (
		<>
			<button
				type="button"
				class="board-menu"
				aria-label="Czat AI"
				aria-pressed={open}
				title="Czat AI"
				onClick={() => (open ? setOpen(false) : show(false))}
			>
				<Icon name="chat" />
			</button>
			{/* Outside the top bar, which would move and clip them. */}
			<Portal>
				{state.canAsk && props.hasSelection && !open && (
					<button
						type="button"
						class="chat-pill primary"
						onClick={() => show(true)}
					>
						<Icon name="chat" /> Zapytaj AI
					</button>
				)}
				{open && Panel && (
					<Panel
						{...props}
						startNow={startNow}
						onStarted={() => setStartNow(false)}
						onClose={() => setOpen(false)}
					/>
				)}
				{open && failed && (
					<div class="toast" role="alert">
						Nie udało się wczytać czatu. Spróbuj ponownie.
					</div>
				)}
			</Portal>
		</>
	);
}
