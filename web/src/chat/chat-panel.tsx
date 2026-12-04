import "./chat.css";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { errorMessage } from "../api";
import { Icon } from "../icon";
import * as api from "./api";
import {
	applyChatEvent,
	type ChatEvent,
	type ChatInfo,
	MODES,
	modeLabel,
	type Thread,
} from "./model";
import { RichText } from "./rich-text";

const NOTICE_KEY = "inkroom.chat.notice";
/** While an answer is on its way the state is asked for too, in case a message was missed. */
const POLL_MS = 5000;

export interface ChatPanelProps {
	boardId: string;
	author: string;
	hasSelection: boolean;
	/** The selection as a picture, or null when nothing is selected. */
	capture: () => string | null;
	subscribe: (on: (e: ChatEvent) => void) => () => void;
	onClose: () => void;
	/** Opened with "Zapytaj AI": send the selection as soon as that is allowed. */
	startNow?: boolean;
	onStarted?: () => void;
}

const noticeSeen = () => {
	try {
		return localStorage.getItem(NOTICE_KEY) === "1";
	} catch {
		return false;
	}
};

const busy = (t: Thread) =>
	t.status === "reading" || t.messages.some((m) => m.status === "pending");

export function ChatPanel(props: ChatPanelProps) {
	const { boardId, author } = props;
	const [info, setInfo] = useState<ChatInfo | null>(null);
	const [threads, setThreads] = useState<Thread[]>([]);
	const [active, setActive] = useState<string | null>(null);
	const [error, setError] = useState("");
	const [sending, setSending] = useState(false);
	const [accepted, setAccepted] = useState(noticeSeen);

	const load = useCallback(async () => {
		try {
			const next = await api.getChat(boardId);
			setInfo(next);
			setThreads(next.threads);
		} catch (e) {
			setError(errorMessage(e));
		}
	}, [boardId]);

	useEffect(() => {
		void load();
		return props.subscribe((e) => {
			if (e.t === "chat_settings") void load();
			else setThreads((list) => applyChatEvent(list, e));
		});
	}, [load, props.subscribe]);

	const waiting = threads.some(busy);
	useEffect(() => {
		if (!waiting) return;
		const timer = setInterval(load, POLL_MS);
		return () => clearInterval(timer);
	}, [waiting, load]);

	/** Runs a call to the server and shows why it was refused. */
	const run = async (call: () => Promise<unknown>) => {
		setError("");
		setSending(true);
		try {
			await call();
			return true;
		} catch (e) {
			setError(errorMessage(e));
			return false;
		} finally {
			setSending(false);
		}
	};

	const thread = threads.find((t) => t.id === active) ?? threads.at(-1);

	const start = () =>
		run(async () => {
			const image = props.capture();
			if (!image) throw new Error("Najpierw zaznacz fragment tablicy");
			const made = await api.newThread(boardId, image, author);
			// The room may have told us about it already, further along.
			setThreads((list) =>
				list.some((t) => t.id === made.id) ? list : [...list, made],
			);
			setActive(made.id);
		});

	useEffect(() => {
		if (!props.startNow || !accepted || !info?.canAsk) return;
		props.onStarted?.();
		void start();
	}, [props.startNow, accepted, info?.canAsk]);

	return (
		<aside class="chat" aria-label="Czat AI">
			<header class="chat-head">
				<h3>Czat AI</h3>
				{info?.enabled && (
					<span class="chat-usage" title="Pytania na tej tablicy dzisiaj">
						{info.today}/{info.perDay}
					</span>
				)}
				{info?.owner && info.enabled && (
					<button
						type="button"
						class="chat-quiet"
						onClick={() =>
							run(async () => {
								await api.setChat(boardId, false);
								await load();
							})
						}
					>
						Wyłącz
					</button>
				)}
				<button
					type="button"
					class="chat-close"
					aria-label="Zamknij czat"
					onClick={props.onClose}
				>
					×
				</button>
			</header>

			{info && !info.enabled && (
				<div class="chat-empty">
					<p>Czat AI jest na tej tablicy wyłączony.</p>
					{info.canEnable ? (
						<button
							type="button"
							class="primary"
							disabled={sending}
							onClick={() =>
								run(async () => {
									await api.setChat(boardId, true);
									await load();
								})
							}
						>
							Włącz czat dla tej tablicy
						</button>
					) : (
						<p>Włączyć go może właściciel tablicy z rolą nauczyciela.</p>
					)}
				</div>
			)}

			{info?.enabled && !accepted && (
				<div class="chat-empty">
					<p>
						Zaznaczony fragment tablicy i Twoje pytania trafiają do zewnętrznego
						dostawcy modelu AI. Nie zaznaczaj danych osobowych. Rozmowę widzi
						każdy na tej tablicy.{" "}
						<a href="/privacy" target="_blank" rel="noreferrer">
							Prywatność
						</a>
					</p>
					<button
						type="button"
						class="primary"
						onClick={() => {
							try {
								localStorage.setItem(NOTICE_KEY, "1");
							} catch {
								// private window: asked again next time
							}
							setAccepted(true);
						}}
					>
						Rozumiem
					</button>
				</div>
			)}

			{info?.enabled && accepted && (
				<>
					<nav class="chat-tabs" aria-label="Zadania">
						{threads.map((t, i) => (
							<button
								type="button"
								key={t.id}
								aria-current={t.id === thread?.id}
								onClick={() => setActive(t.id)}
							>
								Zadanie {i + 1}
							</button>
						))}
						{info.canAsk && (
							<button
								type="button"
								class="chat-new"
								disabled={sending || !props.hasSelection}
								title={
									props.hasSelection
										? undefined
										: "Zaznacz fragment narzędziem Zaznacz"
								}
								onClick={start}
							>
								+ Nowe z zaznaczenia
							</button>
						)}
					</nav>
					{thread ? (
						<ThreadView
							key={thread.id}
							thread={thread}
							info={info}
							boardId={boardId}
							author={author}
							sending={sending}
							run={run}
						/>
					) : (
						<div class="chat-empty">
							<Icon name="chat" />
							<p>
								Zaznacz na tablicy zadanie albo swoje rozwiązanie i kliknij
								„Nowe z zaznaczenia”.
							</p>
						</div>
					)}
				</>
			)}

			{error && (
				<p class="chat-error" role="alert">
					{error}
				</p>
			)}
		</aside>
	);
}

interface ThreadProps {
	thread: Thread;
	info: ChatInfo;
	boardId: string;
	author: string;
	sending: boolean;
	run: (call: () => Promise<unknown>) => Promise<boolean>;
}

function ThreadView(props: ThreadProps) {
	const { thread, info, boardId, author, run } = props;
	const [editing, setEditing] = useState(false);
	const [question, setQuestion] = useState("");
	const end = useRef<HTMLDivElement>(null);
	const length = thread.messages.reduce((n, m) => n + m.text.length, 0);
	// A new message or more of an answer scrolls into view.
	useEffect(() => {
		if (length) end.current?.scrollIntoView?.({ block: "nearest" });
	}, [length]);

	const locked = props.sending || busy(thread) || !info.canAsk;
	const ask = async (mode: string) => {
		const sent = await run(() =>
			api.askThread(boardId, thread.id, mode, question.trim(), author),
		);
		if (sent) setQuestion("");
	};

	return (
		<>
			<div class="chat-body">
				<img
					class="chat-picture"
					src={api.threadImage(boardId, thread.id)}
					alt="Zaznaczony fragment tablicy"
				/>
				{thread.status === "reading" && (
					<div class="chat-card">
						<p class="chat-wait" role="status">
							Czytam fragment tablicy…
						</p>
						<RichText source={thread.task} />
					</div>
				)}
				{(thread.status === "draft" || editing) && (
					<TaskEditor
						thread={thread}
						disabled={props.sending || !info.canAsk}
						onConfirm={async (task) => {
							if (await run(() => api.confirmThread(boardId, thread.id, task)))
								setEditing(false);
						}}
					/>
				)}
				{thread.status === "ready" && !editing && (
					<div class="chat-card">
						<RichText source={thread.task} />
						{info.canAsk && (
							<button
								type="button"
								class="chat-quiet"
								onClick={() => setEditing(true)}
							>
								Popraw treść
							</button>
						)}
					</div>
				)}
				{thread.messages.map((m) =>
					m.role === "user" ? (
						<div key={m.id} class="chat-question">
							<small>{m.author}</small>
							{modeLabel(m.mode) && <b>{modeLabel(m.mode)}</b>}
							{m.text && <RichText source={m.text} />}
						</div>
					) : (
						<div
							key={m.id}
							class="chat-answer"
							aria-busy={m.status === "pending"}
						>
							<RichText source={m.text} />
							{m.status === "pending" && (
								<span class="chat-dots" role="status" aria-label="Bot pisze" />
							)}
							{m.error && <p class="chat-error">{m.error}</p>}
						</div>
					),
				)}
				{info.owner && (
					<button
						type="button"
						class="chat-quiet chat-delete"
						onClick={() => {
							if (confirm("Usunąć to zadanie z czatu?"))
								void run(() => api.deleteThread(boardId, thread.id));
						}}
					>
						Usuń zadanie z czatu
					</button>
				)}
				<div ref={end} />
			</div>
			{thread.status === "ready" && info.canAsk && (
				<footer class="chat-foot">
					<div class="chat-modes">
						{MODES.map((m) => (
							<button
								type="button"
								key={m.id}
								disabled={locked}
								onClick={() => ask(m.id)}
							>
								{m.label}
							</button>
						))}
					</div>
					<form
						class="chat-ask"
						onSubmit={(e) => {
							e.preventDefault();
							if (question.trim() && !locked) void ask("ask");
						}}
					>
						<textarea
							aria-label="Twoje pytanie"
							placeholder="Własne pytanie…"
							rows={2}
							maxLength={2000}
							value={question}
							onInput={(e) => setQuestion(e.currentTarget.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter" && !e.shiftKey) {
									e.preventDefault();
									e.currentTarget.form?.requestSubmit();
								}
							}}
						/>
						<button
							type="submit"
							class="primary"
							disabled={locked || !question.trim()}
						>
							Wyślij
						</button>
					</form>
				</footer>
			)}
		</>
	);
}

/** Buttons that put LaTeX at the cursor: | marks where the cursor lands. */
const SNIPPETS: [label: string, text: string][] = [
	["$ $", "$|$"],
	["a/b", "\\frac{|}{}"],
	["√", "\\sqrt{|}"],
	["x²", "^{|}"],
	["xₙ", "_{|}"],
	["≤", "\\le "],
	["≥", "\\ge "],
	["Δ", "\\Delta "],
	["π", "\\pi "],
];

/** The person checks what the model read before it is discussed. */
function TaskEditor({
	thread,
	disabled,
	onConfirm,
}: {
	thread: Thread;
	disabled: boolean;
	onConfirm: (task: string) => void;
}) {
	const [task, setTask] = useState(thread.task);
	const box = useRef<HTMLTextAreaElement>(null);
	const insert = (snippet: string) => {
		const el = box.current;
		if (!el) return;
		const [before, after = ""] = snippet.split("|");
		const { selectionStart: from, selectionEnd: to, value } = el;
		const next =
			value.slice(0, from) +
			before +
			value.slice(from, to) +
			after +
			value.slice(to);
		el.value = next;
		const at = from + before.length + (to - from);
		el.focus();
		el.setSelectionRange(at, at);
		setTask(next);
	};
	return (
		<div class="chat-editor">
			<p>Sprawdź, czy dobrze odczytałem, i popraw błędy. Wzory pisz w $…$.</p>
			{thread.error && (
				<p class="chat-error">{thread.error}. Możesz wpisać treść ręcznie.</p>
			)}
			<div class="chat-snippets">
				{SNIPPETS.map(([label, text]) => (
					<button type="button" key={label} onClick={() => insert(text)}>
						{label}
					</button>
				))}
			</div>
			<textarea
				ref={box}
				aria-label="Odczytana treść"
				rows={8}
				maxLength={8000}
				spellcheck={false}
				value={task}
				onInput={(e) => setTask(e.currentTarget.value)}
			/>
			<section class="chat-card" aria-label="Podgląd">
				<RichText source={task} />
			</section>
			<button
				type="button"
				class="primary chat-confirm"
				disabled={disabled || !task.trim()}
				onClick={() => onConfirm(task.trim())}
			>
				Zatwierdź treść
			</button>
		</div>
	);
}
