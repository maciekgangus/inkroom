import "./chat.css";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { errorMessage } from "../api";
import { Icon } from "../icon";
import * as api from "./api";
import {
	applyChatEvent,
	type CalcStep,
	type ChatEvent,
	type ChatInfo,
	creditsLabel,
	isBusy,
	MODES,
	modeLabel,
	styleLabel,
	type Thread,
} from "./model";
import { readPhoto } from "./photo";
import { RichText } from "./rich-text";
import { type AnswerPart, splitAnswer } from "./scene";
import { SceneCard } from "./scene-card";
import type { Place, Shot } from "./scene-compile";

const NOTICE_KEY = "inkroom.chat.notice";
const BETTER_KEY = "inkroom.chat.better";
const SIZE_KEY = "inkroom.chat.size";
/** The window keeps clear of the top bar and the screen's edges. */
const MIN_W = 340;
const MIN_H = 360;
const TOP_GAP = 76;
const EDGE_GAP = 24;
/** While an answer is on its way the state is asked for too, in case a message was missed. */
const POLL_MS = 5000;

export interface ChatPanelProps {
	/** Slid in; otherwise it waits out of sight and keeps its place. */
	open: boolean;
	boardId: string;
	author: string;
	hasSelection: boolean;
	/** The selection as a picture with its place, or null when nothing is selected. */
	capture: () => Shot | null;
	subscribe: (on: (e: ChatEvent) => void) => () => void;
	onClose: () => void;
	/** Puts an answer, or a drawing of it, on the board (R-154). */
	onInsert: (parts: AnswerPart[], place?: Place) => void;
	/** Hands the board over to cut a rectangle out of it. */
	onCrop: () => void;
	/** A picture already taken, to be sent as soon as that is allowed. */
	send?: Shot | null;
	onSent?: () => void;
}

const stored = (key: string) => {
	try {
		return localStorage.getItem(key) === "1";
	} catch {
		return false;
	}
};

const store = (key: string, on: boolean) => {
	try {
		localStorage.setItem(key, on ? "1" : "0");
	} catch {
		// private window: kept only while the panel lives
	}
};

interface Size {
	w: number;
	h: number;
}

const storedSize = (): Size | null => {
	try {
		const [w, h] = (localStorage.getItem(SIZE_KEY) ?? "")
			.split(",")
			.map(Number);
		return w > 0 && h > 0 ? { w, h } : null;
	} catch {
		return null;
	}
};

/**
 * The window's size, changed by dragging its top-left corner (the bottom-right one stays put)
 * and remembered in the browser.
 */
function useResize() {
	const [size, setSize] = useState(storedSize);
	const drag = useRef<{ x: number; y: number; w: number; h: number } | null>(
		null,
	);
	const last = useRef<Size | null>(null);
	const grip = {
		onPointerDown: (e: PointerEvent) => {
			const el = e.currentTarget as HTMLElement;
			const panel = el.closest(".chat");
			if (!panel) return;
			const box = panel.getBoundingClientRect();
			drag.current = {
				x: e.clientX,
				y: e.clientY,
				w: box.width,
				h: box.height,
			};
			el.setPointerCapture?.(e.pointerId);
			e.preventDefault();
		},
		onPointerMove: (e: PointerEvent) => {
			const d = drag.current;
			if (!d) return;
			const clamp = (v: number, min: number, max: number) =>
				Math.round(Math.max(min, Math.min(max, v)));
			const next = {
				w: clamp(d.w + d.x - e.clientX, MIN_W, innerWidth - EDGE_GAP),
				h: clamp(d.h + d.y - e.clientY, MIN_H, innerHeight - TOP_GAP),
			};
			last.current = next;
			setSize(next);
		},
		onPointerUp: () => {
			drag.current = null;
			const done = last.current;
			if (!done) return;
			try {
				localStorage.setItem(SIZE_KEY, `${done.w},${done.h}`);
			} catch {
				// private window: kept only while the panel lives
			}
		},
	};
	const style = size
		? { "--chat-w": `${size.w}px`, "--chat-h": `${size.h}px` }
		: undefined;
	return { style, grip };
}

export function ChatPanel(props: ChatPanelProps) {
	const { boardId, author } = props;
	const [info, setInfo] = useState<ChatInfo | null>(null);
	const [threads, setThreads] = useState<Thread[]>([]);
	const [active, setActive] = useState<string | null>(null);
	const [error, setError] = useState("");
	const [sending, setSending] = useState(false);
	const [accepted, setAccepted] = useState(() => stored(NOTICE_KEY));
	const [wantsBetter, setWantsBetter] = useState(() => stored(BETTER_KEY));
	const better = Boolean(info?.better && info.betterLeft > 0 && wantsBetter);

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

	/** Asks for the counters and credits again; the threads arrive through the room. */
	const refresh = useCallback(() => {
		api
			.getChat(boardId)
			.then(({ threads: _, ...now }) =>
				setInfo((was) => was && { ...was, ...now }),
			)
			.catch(() => {});
	}, [boardId]);

	const waiting = threads.some(isBusy);
	useEffect(() => {
		if (!waiting) return;
		const timer = setInterval(load, POLL_MS);
		return () => clearInterval(timer);
	}, [waiting, load]);
	// When the answer is in, its real cost has replaced the reserved one (R-148); not on closing.
	const wasWaiting = useRef(false);
	useEffect(() => {
		if (wasWaiting.current && !waiting) refresh();
		wasWaiting.current = waiting;
	}, [waiting, refresh]);

	// A guest who logged in in another tab can ask on coming back (R-148).
	const guest = info?.enabled && !info.loggedIn;
	useEffect(() => {
		if (!guest) return;
		const back = () => void load();
		addEventListener("focus", back);
		return () => removeEventListener("focus", back);
	}, [guest, load]);

	/** Runs a call to the server and shows why it was refused. */
	const run = async (call: () => Promise<unknown>) => {
		setError("");
		setSending(true);
		try {
			await call();
			refresh();
			return true;
		} catch (e) {
			setError(errorMessage(e));
			return false;
		} finally {
			setSending(false);
		}
	};

	const thread = threads.find((t) => t.id === active) ?? threads.at(-1);

	const create = async (image: string, place?: Place) => {
		const made = await api.newThread(boardId, image, author, better, place);
		// The room may have told us about it already, further along.
		setThreads((list) =>
			list.some((t) => t.id === made.id) ? list : [...list, made],
		);
		setActive(made.id);
	};
	const start = (shot: Shot | null) =>
		run(async () => {
			if (!shot) throw new Error("Najpierw zaznacz fragment tablicy");
			await create(shot.image, shot.place);
		});
	/** A photo from the device starts a task like a piece of the board (R-149). */
	const photoInput = useRef<HTMLInputElement>(null);
	const startPhoto = (input: HTMLInputElement) => {
		const file = input.files?.[0];
		input.value = "";
		if (file) void run(async () => create(await readPhoto(file)));
	};
	const { style: sizeStyle, grip } = useResize();

	useEffect(() => {
		if (!props.send || !accepted || !info?.canAsk) return;
		props.onSent?.();
		void start(props.send);
	}, [props.send, accepted, info?.canAsk]);

	const turnOff = () =>
		run(async () => {
			await api.setChat(boardId, false);
			await load();
		});
	const choose = (on: boolean) => {
		setWantsBetter(on);
		store(BETTER_KEY, on);
	};

	return (
		<aside
			class="chat"
			aria-label="Czat AI"
			data-open={props.open ? "true" : "false"}
			inert={!props.open}
			style={sizeStyle}
		>
			<div class="chat-resize" aria-hidden="true" {...grip} />
			<header class="chat-head">
				<h3>Czat AI</h3>
				{info?.enabled && info.better && info.loggedIn && (
					<fieldset class="chat-model" aria-label="Model">
						<button
							type="button"
							aria-pressed={!better}
							title="Tańszy i szybki"
							onClick={() => choose(false)}
						>
							Normal
						</button>
						<button
							type="button"
							aria-pressed={better}
							disabled={info.betterLeft === 0}
							title={`Dokładniejszy, kilka razy droższy w kredytach. Na dziś na tej tablicy zostało: ${info.betterLeft}`}
							onClick={() => choose(true)}
						>
							Pro
						</button>
					</fieldset>
				)}
				{info?.enabled && info.credits !== null && (
					<span class="chat-credits" title="Twoje kredyty AI">
						{creditsLabel(info.credits)}
					</span>
				)}
				{info?.enabled && info.owner && (
					<span class="chat-usage" title="Pytania na tej tablicy dzisiaj">
						{info.today}/{info.perDay}
					</span>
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
							store(NOTICE_KEY, true);
							setAccepted(true);
						}}
					>
						Rozumiem
					</button>
				</div>
			)}

			{info?.enabled && accepted && (
				<>
					{guest && (
						<p class="chat-notice">
							Pytania do AI są płatne kredytami z konta.{" "}
							<a href="/" target="_blank" rel="noreferrer">
								Zaloguj się
							</a>
							, żeby pytać.
						</p>
					)}
					{info.credits === 0 && (
						<p class="chat-notice">
							Nie masz kredytów AI. Przydziela je administrator.
						</p>
					)}
					<nav class="chat-tabs" aria-label="Zadania">
						{threads.map((t, i) => (
							<button
								type="button"
								key={t.id}
								aria-current={t.id === thread?.id}
								onClick={() => setActive(t.id)}
							>
								Zadanie {i + 1}
								{isBusy(t) && <i class="chat-live" />}
							</button>
						))}
						{info.canAsk && (
							<button
								type="button"
								class="chat-new"
								disabled={sending}
								title={
									props.hasSelection
										? "Wyślij zaznaczone elementy"
										: "Wytnij prostokąt z tablicy"
								}
								onClick={() =>
									props.hasSelection ? start(props.capture()) : props.onCrop()
								}
							>
								+ Zaznaczenie
							</button>
						)}
						{info.canAsk && (
							<button
								type="button"
								class="chat-new"
								disabled={sending}
								onClick={() => photoInput.current?.click()}
							>
								+ Zdjęcie
							</button>
						)}
						{info.canAsk && (
							<input
								ref={photoInput}
								type="file"
								accept="image/*"
								hidden
								onChange={(e) => startPhoto(e.currentTarget)}
							/>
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
							better={better}
							onInsert={props.onInsert}
							run={run}
							onTurnOff={turnOff}
						/>
					) : (
						<div class="chat-empty">
							<Icon name="chat" />
							<p>
								Wytnij z tablicy zadanie albo swoje rozwiązanie. Możesz też
								zaznaczyć elementy i kliknąć „Zapytaj AI”.
							</p>
							{info.canAsk && (
								<button
									type="button"
									class="primary"
									disabled={sending}
									onClick={props.onCrop}
								>
									Wytnij fragment
								</button>
							)}
							{info.owner && (
								<button type="button" class="chat-quiet" onClick={turnOff}>
									Wyłącz czat
								</button>
							)}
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

/**
 * Puts text on the clipboard. Browsers hide the clipboard API outside HTTPS (a test server on
 * the LAN), so there the older copy command over a hidden text area does the job.
 */
async function copyText(text: string): Promise<void> {
	if (navigator.clipboard?.writeText)
		return navigator.clipboard.writeText(text);
	const area = document.createElement("textarea");
	area.value = text;
	area.setAttribute("readonly", "");
	area.style.position = "fixed";
	area.style.opacity = "0";
	document.body.append(area);
	area.focus();
	area.select();
	const ok = document.execCommand("copy");
	area.remove();
	if (!ok) throw new Error("copy refused");
}

/** An answer as its texts and drawings; a drawing still being written says so. */
function AnswerBody({
	text,
	thread,
	boardId,
	onInsert,
}: {
	text: string;
	thread: Thread;
	boardId: string;
	onInsert: (parts: AnswerPart[], place?: Place) => void;
}) {
	return (
		<>
			{splitAnswer(text).map((part, i) =>
				part.t === "text" ? (
					<RichText key={`t${i}`} source={part.md} />
				) : part.done ? (
					<SceneCard
						key={`s${i}`}
						src={part.src}
						place={thread.place}
						picture={api.threadImage(boardId, thread.id)}
						onInsert={() => onInsert([part], thread.place)}
					/>
				) : (
					<div key={`s${i}`} class="chat-drawing pending" role="status">
						<Icon name="plane" /> Rysuję…
					</div>
				),
			)}
		</>
	);
}

/**
 * What can be done with a finished answer: put it on the board, copy its Markdown, or have the
 * question answered again in another style (R-151).
 */
function AnswerActions({
	text,
	style,
	onInsert,
	onAgain,
}: {
	text: string;
	style: string;
	onInsert: () => void;
	onAgain?: (mode: string) => void;
}) {
	const [copied, setCopied] = useState(false);
	const [again, setAgain] = useState(false);
	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(false), 1500);
		return () => clearTimeout(timer);
	}, [copied]);
	return (
		<div class="chat-answer-actions">
			<button type="button" onClick={onInsert}>
				<Icon name="text" /> Na tablicę
			</button>
			<button
				type="button"
				onClick={() =>
					copyText(text)
						.then(() => setCopied(true))
						.catch(() => {})
				}
			>
				<Icon name="copy" /> {copied ? "Skopiowano" : "Kopiuj"}
			</button>
			{onAgain && (
				<button
					type="button"
					aria-expanded={again}
					onClick={() => setAgain(!again)}
				>
					Inaczej
				</button>
			)}
			{onAgain && again && (
				<div class="chat-again">
					{MODES.filter((m) => m.id !== style).map((m) => (
						<button
							type="button"
							key={m.id}
							onClick={() => {
								setAgain(false);
								onAgain(m.id);
							}}
						>
							{m.style}
						</button>
					))}
				</div>
			)}
		</div>
	);
}

/** The Python behind an answer, folded away, for whoever wants to check it (R-154). */
function Calculations({ steps }: { steps: CalcStep[] }) {
	return (
		<details class="chat-calc">
			<summary>Obliczenia ({steps.length})</summary>
			{steps.map((s, i) => (
				<div key={i} class="chat-calc-step">
					<pre>
						<code>{s.code}</code>
					</pre>
					<pre class="chat-calc-out">
						{s.output.trim() || (s.error ? "" : "(nic nie wypisano)")}
						{s.error && <span class="chat-calc-error">{s.error}</span>}
					</pre>
				</div>
			))}
		</details>
	);
}

/** Stands where words are about to appear. */
function Skeleton({ label }: { label: string }) {
	return (
		<div class="chat-skeleton" role="status" aria-label={label}>
			<small>{label}…</small>
			<span />
			<span />
			<span />
		</div>
	);
}

interface ThreadProps {
	thread: Thread;
	info: ChatInfo;
	boardId: string;
	author: string;
	sending: boolean;
	better: boolean;
	onTurnOff: () => void;
	onInsert: (parts: AnswerPart[], place?: Place) => void;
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

	const locked = props.sending || isBusy(thread) || !info.canAsk;
	/** Asks with what is in the box, or again with an earlier question's words. */
	const ask = async (mode: string, earlier?: string) => {
		const sent = await run(() =>
			api.askThread(
				boardId,
				thread.id,
				mode,
				earlier ?? question.trim(),
				author,
				props.better,
			),
		);
		if (sent && earlier === undefined) setQuestion("");
	};

	return (
		<>
			<div class="chat-body">
				<div class="chat-shot" data-reading={thread.status === "reading"}>
					<img
						src={api.threadImage(boardId, thread.id)}
						alt="Zaznaczony fragment tablicy"
					/>
				</div>
				{thread.status === "reading" &&
					(thread.task ? (
						<div class="chat-card chat-answer" aria-busy="true">
							<RichText source={thread.task} />
						</div>
					) : (
						<Skeleton label="Czytam fragment tablicy" />
					))}
				{(thread.status === "draft" || editing) && (
					<TaskEditor
						thread={thread}
						disabled={props.sending || !info.canAsk}
						startOpen={editing || !thread.task || Boolean(thread.error)}
						onConfirm={async (task) => {
							if (await run(() => api.confirmThread(boardId, thread.id, task)))
								setEditing(false);
						}}
					/>
				)}
				{thread.status === "ready" && !editing && (
					<div class="chat-card chat-task">
						<RichText source={thread.task} />
						{info.canAsk && (
							<button
								type="button"
								class="chat-quiet"
								onClick={() => setEditing(true)}
							>
								Popraw
							</button>
						)}
					</div>
				)}
				{thread.messages.map((m, i) =>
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
							{styleLabel(m.mode) && (
								<span class="chat-style">{styleLabel(m.mode)}</span>
							)}
							<AnswerBody
								text={m.text}
								thread={thread}
								boardId={boardId}
								onInsert={props.onInsert}
							/>
							{m.status === "pending" && m.calculating && (
								<p class="chat-calculating" role="status">
									Liczę…
								</p>
							)}
							{m.status === "pending" && !m.text && !m.calculating && (
								<Skeleton label="Bot pisze" />
							)}
							{m.status !== "pending" && m.calc && m.calc.length > 0 && (
								<Calculations steps={m.calc} />
							)}
							{m.error && <p class="chat-error">{m.error}</p>}
							{m.status === "done" && m.text && (
								<AnswerActions
									text={m.text}
									style={m.mode}
									onInsert={() =>
										props.onInsert(splitAnswer(m.text), thread.place)
									}
									onAgain={
										thread.status === "ready" && info.canAsk && !locked
											? (mode) => ask(mode, thread.messages[i - 1]?.text ?? "")
											: undefined
									}
								/>
							)}
						</div>
					),
				)}
				{info.owner && (
					<div class="chat-owner">
						<button
							type="button"
							class="chat-quiet"
							onClick={() => {
								if (confirm("Usunąć to zadanie z czatu?"))
									void run(() => api.deleteThread(boardId, thread.id));
							}}
						>
							Usuń zadanie
						</button>
						<button type="button" class="chat-quiet" onClick={props.onTurnOff}>
							Wyłącz czat
						</button>
					</div>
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
							rows={1}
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
							class="primary chat-send"
							aria-label="Wyślij"
							disabled={locked || !question.trim()}
						>
							↑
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

/**
 * The person checks what the model read before it is discussed: typeset first, so a good
 * reading takes one tap; the source opens only to correct it.
 */
function TaskEditor({
	thread,
	disabled,
	startOpen,
	onConfirm,
}: {
	thread: Thread;
	disabled: boolean;
	startOpen: boolean;
	onConfirm: (task: string) => void;
}) {
	const [open, setOpen] = useState(startOpen);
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
	const confirmButton = (label: string) => (
		<button
			type="button"
			class="primary"
			disabled={disabled || !task.trim()}
			onClick={() => onConfirm(task.trim())}
		>
			{label}
		</button>
	);
	return (
		<div class="chat-editor">
			{thread.error && (
				<p class="chat-error">{thread.error}. Możesz wpisać treść ręcznie.</p>
			)}
			{open && (
				<div class="chat-source">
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
						rows={7}
						maxLength={8000}
						spellcheck={false}
						placeholder="Treść zadania; wzory w $…$"
						value={task}
						onInput={(e) => setTask(e.currentTarget.value)}
					/>
				</div>
			)}
			<section class="chat-card" aria-label="Podgląd">
				<RichText source={task} />
			</section>
			<div class="chat-confirm">
				{open ? (
					confirmButton("Zatwierdź")
				) : (
					<>
						<button type="button" onClick={() => setOpen(true)}>
							Popraw
						</button>
						{confirmButton("Zgadza się")}
					</>
				)}
			</div>
		</div>
	);
}
