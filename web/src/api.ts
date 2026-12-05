import type { PreviewData } from "./board/preview";

/** Error from the server API; `status` is the HTTP status. */
class ApiError extends Error {
	constructor(
		public status: number,
		message: string,
	) {
		super(message);
	}
}

/** The message of a failed call, for showing to the user. */
export const errorMessage = (e: unknown) =>
	e instanceof Error ? e.message : "Błąd";

/** Allowed folder and marker ink color tokens (R-121). */
export type OrgColor =
	| ""
	| "indigo"
	| "emerald"
	| "amber"
	| "rose"
	| "sky"
	| "violet"
	| "slate";

/** A personal folder a user organizes boards into on their panel (R-121). */
export interface BoardFolder {
	id: string;
	name: string;
	color?: OrgColor;
	position: number;
}

/** A personal colored marker/tag attached to boards on the panel (R-121). */
export interface BoardMarker {
	id: string;
	name: string;
	color?: OrgColor;
}

export interface BoardSummary {
	id: string;
	name: string;
	updatedAt: string;
	/** The owner's username; given for other people's boards only (R-051). */
	owner?: string;
	/** All owner usernames when a board has multiple co-owners (R-122). */
	owners?: string[];
	/** What the board's strokes and images take, in bytes (R-091). */
	bytes?: number;
	/** Per-user folder assignment, pin state, custom order, and markers (R-121). */
	folderId?: string;
	pinned?: boolean;
	position?: number;
	markerIds?: string[];
}

export interface BoardList {
	owned: BoardSummary[];
	visited: BoardSummary[];
	folders?: BoardFolder[];
	markers?: BoardMarker[];
}

const REQUEST_TIMEOUT_MS = 30_000;

export async function request<T>(
	method: string,
	path: string,
	body?: unknown,
): Promise<T> {
	const res = await fetch(path, {
		method,
		// What the server knows now, never a copy kept by the browser (a board list shown again
		// after "back" must not be an old one).
		cache: method === "GET" ? "no-store" : undefined,
		headers:
			body === undefined ? undefined : { "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
		// A server that stops answering must not leave the page waiting for ever.
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	});
	if (res.status === 204) return undefined as T;
	let data: { error?: string } = {};
	try {
		data = await res.json();
	} catch {
		// Non-JSON error page: fall through to the generic message.
	}
	if (!res.ok)
		throw new ApiError(res.status, data.error ?? `Błąd ${res.status}`);
	return data as T;
}

/** A logged-in account: the e-mail (private to its owner) and the public username (R-053). */
export interface Account {
	email: string;
	username: string;
	/** False for an account that signs in only with Google (R-063, R-085). */
	hasPassword?: boolean;
	/** The picture shown instead of the first letter (R-111); "" or missing for none. */
	avatar?: string;
	/** True when an admin granted the teacher role: lesson recordings (R-130) and the calendar (R-135). */
	teacher?: boolean;
	/** False when the account turned the lesson e-mails off (R-137); missing means on. */
	lessonMails?: boolean;
	/** Path of the teacher's subscribed calendar, "/cal/<token>.ics"; "" or absent while off (R-138). */
	calendarFeed?: string;
}

/** The logged-in account, or null when logged out. */
export async function me(): Promise<Account | null> {
	try {
		return await request<Account>("GET", "/api/me");
	} catch (e) {
		if (e instanceof ApiError && e.status === 401) return null;
		throw e;
	}
}

/** What a new account needs; `captcha` is the token of the Turnstile widget (R-054). */
export interface Registration {
	email: string;
	username: string;
	password: string;
	captcha: string;
}

export const register = (r: Registration) =>
	request<Account>("POST", "/api/register", r);

/** `login` is an e-mail or a username (R-055). */
export const login = (login: string, password: string) =>
	request<Account>("POST", "/api/login", { login, password });

/**
 * Public settings of the server: the site key of the registration captcha ("" when closed) and
 * whether signing in with Google is on (R-063), and the release the server runs (R-099).
 */
export const config = () =>
	request<{ turnstileSiteKey: string; google?: boolean; version?: string }>(
		"GET",
		"/api/config",
	);

/** Sets a new password after checking the current one (R-085). */
export const changePassword = (current: string, next: string) =>
	request<void>("POST", "/api/account/password", { current, new: next });

/** Deletes the logged-in account with its boards; `confirm` is its username (R-085). */
export const deleteAccount = (confirm: string) =>
	request<void>("POST", "/api/account/delete", { confirm });

/** The account's own keyboard shortcuts, by tool name (R-086). */
export const getShortcuts = () =>
	request<{ shortcuts: Record<string, string> }>(
		"GET",
		"/api/account/shortcuts",
	);

export const putShortcuts = (shortcuts: Record<string, string>) =>
	request<void>("PUT", "/api/account/shortcuts", { shortcuts });

/** Sets the account's picture, or none with "" (R-111). */
export const setAvatar = (avatar: string) =>
	request<void>("PUT", "/api/account/avatar", { avatar });

/** Turns the account's lesson notification e-mails on or off (R-137). */
export const setLessonMails = (on: boolean) =>
	request<void>("PUT", "/api/account/lesson-mails", { on });

/** Turns the subscribed calendar on with a new secret link (the old one stops working, R-138). */
/** What the account has left of its AI credits (R-148). */
export const aiCredits = () =>
	request<{ credits: number }>("GET", "/api/ai/credits");

export const newCalendarFeed = () =>
	request<{ calendarFeed: string }>("POST", "/api/account/calendar-feed", {});

/** Turns the subscribed calendar off. */
export const deleteCalendarFeed = () =>
	request<void>("DELETE", "/api/account/calendar-feed");

export const logout = () => request<void>("POST", "/api/logout", {});

/** Somebody who is on a board right now (R-161). */
export interface PresentPerson {
	name: string;
	avatar?: string;
}

/** Who is on the boards of the panel, by board id; a board with nobody is left out (R-161). */
export const boardPresence = () =>
	request<{ boards: Record<string, PresentPerson[]> }>(
		"GET",
		"/api/boards/presence",
	);

export const listBoards = () => request<BoardList>("GET", "/api/boards");

export const createBoard = (name: string, folderId?: string) =>
	request<{ id: string; name: string; folderId?: string }>(
		"POST",
		"/api/boards",
		folderId ? { name, folderId } : { name },
	);

export const createFolder = (name: string, color: OrgColor = "") =>
	request<BoardFolder>("POST", "/api/folders", { name, color });

export const updateFolder = (
	id: string,
	patch: { name?: string; color?: OrgColor; position?: number },
) => request<BoardFolder>("PATCH", `/api/folders/${id}`, patch);

export const deleteFolder = (id: string) =>
	request<void>("DELETE", `/api/folders/${id}`);

export const createMarker = (name: string, color: OrgColor = "") =>
	request<BoardMarker>("POST", "/api/markers", { name, color });

export const updateMarker = (
	id: string,
	patch: { name?: string; color?: OrgColor },
) => request<BoardMarker>("PATCH", `/api/markers/${id}`, patch);

export const deleteMarker = (id: string) =>
	request<void>("DELETE", `/api/markers/${id}`);

export const updateBoardMeta = (
	id: string,
	patch: {
		folderId?: string;
		pinned?: boolean;
		position?: number;
		markerIds?: string[];
	},
) => request<void>("PATCH", `/api/boards/${id}/meta`, patch);

export const bulkOrganizeBoards = (patch: {
	boardIds: string[];
	folderId?: string;
	pinned?: boolean;
	addMarkerIds?: string[];
	removeMarkerIds?: string[];
}) => request<void>("POST", "/api/boards/organize", patch);

export const setBoardOrder = (boardIds: string[]) =>
	request<void>("PUT", "/api/boards/order", { boardIds });

export interface BoardOwner {
	id: number;
	username: string;
	avatar?: string;
}

export type ContactSource =
	| "contact"
	| "coowner"
	| "lesson"
	| "visitor"
	| "shared";

export interface ContactSuggestion {
	id: number;
	username: string;
	avatar?: string;
	saved: boolean;
	source: ContactSource;
	/** Best underlying collaboration relationship, even when saved as a contact. */
	relation?: ContactSource;
}

export const listContacts = () =>
	request<{ contacts: ContactSuggestion[] }>("GET", "/api/contacts");

export const addContact = (loginOrUserId: string | number) =>
	request<{ contact: ContactSuggestion; contacts: ContactSuggestion[] }>(
		"POST",
		"/api/contacts",
		typeof loginOrUserId === "number"
			? { userId: loginOrUserId }
			: { login: loginOrUserId },
	);

export const removeContact = (userId: number) =>
	request<{ contacts: ContactSuggestion[] }>(
		"DELETE",
		`/api/contacts/${userId}`,
	);

export const listBoardOwners = (id: string) =>
	request<{ owners: BoardOwner[] }>("GET", `/api/boards/${id}/owners`);

/** Adds a co-owner by login, or by account id (the person card: the account the server vouches for). */
export const addBoardOwner = (id: string, loginOrUserId: string | number) =>
	request<{ added: BoardOwner; owners: BoardOwner[] }>(
		"POST",
		`/api/boards/${id}/owners`,
		typeof loginOrUserId === "number"
			? { userId: loginOrUserId }
			: { login: loginOrUserId },
	);

export const removeBoardOwner = (id: string, userId: number) =>
	request<{ owners: BoardOwner[]; selfRemoved: boolean }>(
		"DELETE",
		`/api/boards/${id}/owners/${userId}`,
	);

export const transferBoard = (id: string, login: string) =>
	request<{ owner: string; owners: BoardOwner[] }>(
		"POST",
		`/api/boards/${id}/transfer`,
		{ login },
	);

export const bulkTransferBoards = (boardIds: string[], login: string) =>
	request<{ owner: string; transferred: number }>(
		"POST",
		"/api/boards/transfer",
		{ boardIds, login },
	);

export const renameBoard = (id: string, name: string) =>
	request<void>("PATCH", `/api/boards/${id}`, { name });

export const deleteBoard = (id: string) =>
	request<void>("DELETE", `/api/boards/${id}`);

export const copyBoard = (id: string) =>
	request<{ id: string; name: string }>("POST", `/api/boards/${id}/copy`, {});

/** What a client needs to draw a small picture of a board, and the tag of that version of it. */
export async function boardPreview(
	id: string,
): Promise<{ etag: string; data: PreviewData }> {
	// Not no-store: the server answers "not modified" cheaply and the browser keeps the body.
	const res = await fetch(`/api/boards/${id}/preview`);
	if (!res.ok) throw new ApiError(res.status, `Błąd ${res.status}`);
	return { etag: res.headers.get("ETag") ?? "", data: await res.json() };
}

/** Turns a Blob into a data URL, the form a picture is kept in for a tile. */
const blobToDataUrl = (blob: Blob) =>
	new Promise<string>((resolve, reject) => {
		const r = new FileReader();
		r.onload = () => resolve(String(r.result));
		r.onerror = () => reject(r.error);
		r.readAsDataURL(blob);
	});

/**
 * The picture of a board the server kept for its tile (R-088) with the tag of the version it
 * shows, or null when it has none for the current version (the client then draws it itself).
 */
export async function boardPreviewPicture(
	id: string,
): Promise<{ etag: string; url: string } | null> {
	const res = await fetch(`/api/boards/${id}/preview.png`);
	if (res.status === 404) return null;
	if (!res.ok) throw new ApiError(res.status, `Błąd ${res.status}`);
	return {
		etag: res.headers.get("ETag") ?? "",
		url: await blobToDataUrl(await res.blob()),
	};
}

/** Hands the owner's picture of a board version to the server, so the next tile skips drawing. */
/**
 * The bytes of a base64 data URL as a Blob, decoded here: the page's CSP leaves data: out of
 * connect-src, so fetch(data:) is refused (R-088).
 */
function dataUrlBlob(dataUrl: string): Blob {
	const comma = dataUrl.indexOf(",");
	const type = dataUrl.slice(5, comma).split(";")[0] || "image/png";
	const raw = atob(dataUrl.slice(comma + 1));
	const bytes = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
	return new Blob([bytes], { type });
}

export async function storePreviewPicture(
	id: string,
	tag: string,
	dataUrl: string,
): Promise<void> {
	const res = await fetch(
		`/api/boards/${id}/preview.png?tag=${encodeURIComponent(tag)}`,
		{
			method: "PUT",
			headers: { "Content-Type": "image/png" },
			body: dataUrlBlob(dataUrl),
		},
	);
	if (!res.ok) throw new ApiError(res.status, `Błąd ${res.status}`);
}

/** Takes a board off my list of boards I was invited to; the board itself stays (R-051). */
export const forgetBoard = (id: string) =>
	request<void>("DELETE", `/api/boards/${id}/visit`, {});

export const setBackground = (id: string, background: string) =>
	request<void>("PUT", `/api/boards/${id}/background`, { background });

/**
 * Whether we own the board, or null when the server says it does not exist.
 * Other failures count as an existing board that is not ours.
 */
export async function boardInfo(
	id: string,
): Promise<{ owner: boolean; name: string } | null> {
	try {
		const b = await request<{ owner?: boolean; name?: string }>(
			"GET",
			`/api/boards/${id}`,
		);
		return { owner: b.owner === true, name: b.name ?? "" };
	} catch (e) {
		if (e instanceof ApiError && e.status === 404) return null;
		return { owner: false, name: "" };
	}
}

/** Where the user last looked on a board (null when never saved, or when logged out). */
export async function loadView(
	id: string,
): Promise<{ x: number; y: number; scale: number } | null> {
	try {
		const v = await request<
			{ x: number; y: number; scale: number } | undefined
		>("GET", `/api/boards/${id}/view`);
		return v ?? null;
	} catch {
		return null;
	}
}

/** Remembers where the user is looking; it survives the page being closed (`keepalive`). */
export async function saveView(
	id: string,
	view: { x: number; y: number; scale: number },
): Promise<void> {
	try {
		await fetch(`/api/boards/${id}/view`, {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(view),
			keepalive: true,
		});
	} catch {
		// Not being able to save a position is not worth an error.
	}
}

/** Sends a note from the feedback button (R-062), with where the person was and on what screen. */
export function sendFeedback(note: {
	message: string;
	page: string;
	screen: string;
}): Promise<void> {
	return request("POST", "/api/feedback", note);
}

/** A lesson in the calendar (R-104); `role` is what the caller is in it. */
export interface Lesson {
	id: number;
	title: string;
	start: string;
	end: string;
	status: "scheduled" | "done" | "cancelled";
	teacher: string;
	student: string;
	role: "teacher" | "student";
	seriesId?: number;
	boardId?: string;
	note: string;
	homework: string;
}

export interface Unavailable {
	id: number;
	start: string;
	end: string;
	note: string;
}

/** A request to move a lesson (R-107); `mine`: sent by the caller. */
export interface MoveRequest {
	id: number;
	lessonId: number;
	lessonTitle: string;
	from: string;
	mine: boolean;
	start: string;
	end: string;
	note: string;
}

export interface CalendarData {
	lessons: Lesson[];
	unavailable: Unavailable[];
	requests: MoveRequest[];
}

export const getCalendar = (from: Date, to: Date) =>
	request<CalendarData>(
		"GET",
		`/api/calendar?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`,
	);

export const createLesson = (l: {
	title: string;
	student: string;
	start: string;
	end: string;
}) => request<Lesson>("POST", "/api/lessons", l);

/** A weekly series (R-105): `start` is a local date, slot times are local to `zone`. */
export const createSeries = (s: {
	title: string;
	student: string;
	start: string;
	intervalWeeks: number;
	slots: { day: number; time: string; minutes: number }[];
	count: number;
	zone: string;
}) => request<{ id: number; lessons: number }>("POST", "/api/series", s);

export const updateLesson = (
	id: number,
	patch: Partial<
		Pick<Lesson, "title" | "start" | "end" | "status" | "note" | "homework">
	>,
) => request<Lesson>("PATCH", `/api/lessons/${id}`, patch);

export const deleteLesson = (id: number) =>
	request<void>("DELETE", `/api/lessons/${id}`);

/** Links a new board (no id) or one of the caller's boards to the lesson (R-108). */
export const linkLessonBoard = (id: number, boardId?: string) =>
	request<Lesson>("POST", `/api/lessons/${id}/board`, { boardId });

export const requestMove = (
	id: number,
	r: { start: string; end: string; note: string },
) => request<MoveRequest>("POST", `/api/lessons/${id}/requests`, r);

export const answerRequest = (
	id: number,
	answer: "accept" | "reject" | "cancel",
) => request<void>("POST", `/api/requests/${id}/${answer}`, {});

export const addUnavailable = (u: {
	start: string;
	end: string;
	note: string;
}) => request<Unavailable>("POST", "/api/unavailability", u);

export const deleteUnavailable = (id: number) =>
	request<void>("DELETE", `/api/unavailability/${id}`);

/** One recording of a lesson on a board (R-117). */
export interface Recording {
	id: string;
	name: string;
	createdAt: string;
	/** 0 until the recording is finished. */
	durationMs: number;
	bytes: number;
	finished: boolean;
	/** The video rendered on the server (R-115): "", "queued", "rendering", "ready" or "failed". */
	video: VideoState;
	/** A percent while it is rendering. */
	videoProgress: number;
	videoBytes: number;
	/** The same for the 2K video its owner asks for (R-142). */
	video2k: VideoState;
	video2kProgress: number;
	video2kBytes: number;
	/** And for the cleaned sound the renderer makes (R-164). */
	sound: VideoState;
	soundProgress: number;
}

export type VideoState = "" | "queued" | "rendering" | "ready" | "failed";

export const startRecording = (boardId: string, name: string, mime: string) =>
	request<{ id: string; partSize: number }>(
		"POST",
		`/api/boards/${boardId}/recordings`,
		{ name, mime },
	);

/** Where to send part n of a recording: an address of the bucket, or of this server. */
export const recordingPart = (boardId: string, id: string, n: number) =>
	request<{ url: string; method: string }>(
		"POST",
		`/api/boards/${boardId}/recordings/${id}/parts/${n}`,
	);

/** Joins our microphone to the recording being made on the board, as a track of its own (R-116). */
export const joinVoice = (
	boardId: string,
	body: { name: string; mime: string; agoMs: number },
) =>
	request<{ recording: string; track: string; partSize: number }>(
		"POST",
		`/api/boards/${boardId}/voice`,
		body,
	);

/** Where to send part n of our track. */
export const voicePart = (
	boardId: string,
	recId: string,
	track: string,
	n: number,
) =>
	request<{ url: string; method: string }>(
		"POST",
		`/api/boards/${boardId}/recordings/${recId}/tracks/${track}/parts/${n}`,
	);

export const finishVoice = (boardId: string, recId: string, track: string) =>
	request<void>(
		"POST",
		`/api/boards/${boardId}/recordings/${recId}/tracks/${track}/finish`,
		{},
	);

/** Where to send segment n of the event log of a recording; 0 is the starting state (R-113). */
export const recordingEvents = (boardId: string, id: string, n: number) =>
	request<{ url: string; method: string }>(
		"POST",
		`/api/boards/${boardId}/recordings/${id}/events/${n}`,
	);

export const finishRecording = (
	boardId: string,
	id: string,
	durationMs: number,
) =>
	request<{ discarded?: boolean } | undefined>(
		"POST",
		`/api/boards/${boardId}/recordings/${id}/finish`,
		{ durationMs },
	);

export const renameRecording = (boardId: string, id: string, name: string) =>
	request<void>("PATCH", `/api/boards/${boardId}/recordings/${id}`, { name });

export const deleteRecording = (boardId: string, id: string) =>
	request<void>("DELETE", `/api/boards/${boardId}/recordings/${id}`);

/** Queues the 2K video of a recording (R-142); only whoever manages the recording may. */
export const requestVideo2K = (boardId: string, id: string) =>
	request<void>("POST", `/api/boards/${boardId}/recordings/${id}/video2k`, {});

/** Queues the cleaning of an older recording's sound (R-164); only whoever manages it may. */
export const requestSound = (boardId: string, id: string) =>
	request<void>("POST", `/api/boards/${boardId}/recordings/${id}/sound`, {});

export const listRecordings = (boardId: string) =>
	request<Recording[]>("GET", `/api/boards/${boardId}/recordings`);
