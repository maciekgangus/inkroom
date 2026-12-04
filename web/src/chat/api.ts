import { request } from "../api";
import type { ChatInfo, Thread } from "./model";

const base = (board: string) => `/api/boards/${board}/chat`;

export const getChat = (board: string) => request<ChatInfo>("GET", base(board));
export const setChat = (board: string, enabled: boolean) =>
	request<void>("PUT", base(board), { enabled });
export const newThread = (board: string, image: string, author: string) =>
	request<Thread>("POST", `${base(board)}/threads`, { image, author });
export const confirmThread = (board: string, thread: string, task: string) =>
	request<void>("PUT", `${base(board)}/threads/${thread}`, { task });
export const askThread = (
	board: string,
	thread: string,
	mode: string,
	text: string,
	author: string,
) =>
	request<void>("POST", `${base(board)}/threads/${thread}/messages`, {
		mode,
		text,
		author,
	});
export const deleteThread = (board: string, thread: string) =>
	request<void>("DELETE", `${base(board)}/threads/${thread}`);
export const threadImage = (board: string, thread: string) =>
	`${base(board)}/threads/${thread}/image`;
