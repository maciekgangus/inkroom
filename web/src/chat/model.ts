/** The shared AI chat of a board (R-145) as the client sees it. */
import type { Place } from "./scene-compile";

export interface Message {
	id: number;
	role: "user" | "assistant";
	mode: string;
	author: string;
	text: string;
	status: "pending" | "done" | "failed";
	error?: string;
	/** The Python calculations behind an answer (R-154). */
	calc?: CalcStep[];
	/** Python is calculating for this answer right now. */
	calculating?: boolean;
}

/** One run of the calc tool: the code the model wrote and what it printed. */
export interface CalcStep {
	code: string;
	output: string;
	error?: string;
}

export interface Thread {
	id: string;
	/** reading: the model reads the picture; draft: a person checks it; ready: the chat is open. */
	status: "reading" | "draft" | "ready";
	author: string;
	task: string;
	error?: string;
	/** Where its picture was taken on the board, for marks on the work (R-157). */
	place?: Place;
	messages: Message[];
}

export interface ChatInfo {
	/** The server has a model. */
	available: boolean;
	enabled: boolean;
	owner: boolean;
	canEnable: boolean;
	canAsk: boolean;
	/** There is a dearer model to choose, and how many of its calls the board has left today. */
	better: boolean;
	betterLeft: number;
	/** Calls made on this board today, and the limit. */
	today: number;
	perDay: number;
	/** Only an account asks, paying with its own AI credits; null for a guest (R-148). */
	loggedIn: boolean;
	credits: number | null;
	threads: Thread[];
}

/** "1 kredyt", "2 kredyty", "5 kredytów": the Polish forms of the word. */
export function creditsLabel(n: number): string {
	const ten = n % 10;
	const hundred = n % 100;
	if (n === 1) return "1 kredyt";
	if (ten >= 2 && ten <= 4 && (hundred < 12 || hundred > 14))
		return `${n} kredyty`;
	return `${n} kredytów`;
}

export type ChatEvent =
	| { t: "chat"; thread: Thread }
	| { t: "chat_delta"; threadId: string; messageId: number; delta: string }
	| { t: "chat_calc"; threadId: string; messageId: number; running: boolean }
	| { t: "chat_gone"; threadId: string }
	| { t: "chat_settings" };

/** The model is working on this thread. */
export const isBusy = (t: Thread): boolean =>
	t.status === "reading" || t.messages.some((m) => m.status === "pending");

export function applyChatEvent(threads: Thread[], e: ChatEvent): Thread[] {
	switch (e.t) {
		case "chat":
			return threads.some((t) => t.id === e.thread.id)
				? threads.map((t) => (t.id === e.thread.id ? e.thread : t))
				: [...threads, e.thread];
		case "chat_delta":
			return threads.map((t) => {
				if (t.id !== e.threadId) return t;
				// Message 0 is the transcription of the picture.
				if (e.messageId === 0) return { ...t, task: t.task + e.delta };
				return {
					...t,
					messages: t.messages.map((m) =>
						m.id === e.messageId ? { ...m, text: m.text + e.delta } : m,
					),
				};
			});
		case "chat_calc":
			return threads.map((t) =>
				t.id !== e.threadId
					? t
					: {
							...t,
							messages: t.messages.map((m) =>
								m.id === e.messageId ? { ...m, calculating: e.running } : m,
							),
						},
			);
		case "chat_gone":
			return threads.filter((t) => t.id !== e.threadId);
		default:
			return threads;
	}
}

/**
 * The ready-made requests and the style each answers in (R-151); the words sent to the model live
 * on the server. A free question ("ask") gets the style the model picked for it.
 */
export const MODES = [
	{ id: "hint", label: "Naprowadź", style: "Naprowadzanie" },
	{ id: "next", label: "Następny krok", style: "Partiami" },
	{ id: "check", label: "Sprawdź rozwiązanie", style: "Ocena ostra" },
	{ id: "solve", label: "Rozwiąż", style: "Pełne rozwiązanie" },
	{ id: "note", label: "Notatka z tematu", style: "Czysta teoria" },
	{ id: "draw", label: "Narysuj", style: "Rysunek" },
] as const;

export const modeLabel = (mode: string): string =>
	MODES.find((m) => m.id === mode)?.label ?? "";

export const styleLabel = (mode: string): string =>
	MODES.find((m) => m.id === mode)?.style ?? "";
