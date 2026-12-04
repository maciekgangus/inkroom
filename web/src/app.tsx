import { useEffect, useMemo, useState } from "preact/hooks";
import { syncAccountShortcuts } from "./account-shortcuts";
import * as api from "./api";
import { AuthForms, RegisterPage } from "./auth-forms";
import { BoardView } from "./board-view";
import { CalendarApp } from "./calendar/calendar-app";
import { FeedbackButton } from "./feedback-button";
import { ADMIN_NAME, isReservedName } from "./names";
import { newId } from "./new-id";
import { Panel } from "./panel";
import { RenderPage } from "./replay/render-page";
import { ReplayView } from "./replay/replay-view";
import { VideoView } from "./replay/video-view";
import type { SocketLike } from "./sync/sync";
import { ThemeToggle } from "./theme";
import { UpdateBanner } from "./update-banner";

const BOARD_PATH = /^\/b\/([0-9a-f]{32})$/;
/** The video rendered from a recording (R-115): /b/<board>/v/<recording>. */
const VIDEO_PATH = /^\/b\/([0-9a-f]{32})\/v\/([0-9a-f]{32})$/;
/** The player of a recording of a lesson (R-114): /b/<board>/r/<recording>. */
const REPLAY_PATH = /^\/b\/([0-9a-f]{32})\/r\/([0-9a-f]{32})$/;
const REGISTER_PATH = "/register";
const CALENDAR_PATH = "/calendar";
const NAME_KEY = "inkroom.name";
const AUTHOR_KEY = "inkroom.authorId";

interface Props {
	path?: string;
	/** The query string of the address; a board opened from the admin panel carries `admin=<ticket>`. */
	search?: string;
	navigate?: (to: string) => void;
	createSocket?: (url: string) => SocketLike;
}

const realSocket = (url: string) => new WebSocket(url) as unknown as SocketLike;
const goTo = (to: string) => location.assign(to);

/** Reads a value from storage; storage can be unavailable (private mode), so never throw. */
function stored(storage: Storage, key: string): string | null {
	try {
		return storage.getItem(key);
	} catch {
		return null;
	}
}

function store(storage: Storage, key: string, value: string): void {
	try {
		storage.setItem(key, value);
	} catch {
		// Not remembering is fine.
	}
}

/** Root component: home page (login or panel), or a board page at /b/<id>. */
export function App({
	path = location.pathname,
	search = location.search,
	navigate = goTo,
	createSocket = realSocket,
}: Props) {
	const match = BOARD_PATH.exec(path);
	const replay = REPLAY_PATH.exec(path);
	const video = VIDEO_PATH.exec(path);
	const isHome =
		!video &&
		!replay &&
		!match &&
		path !== REGISTER_PATH &&
		path !== CALENDAR_PATH;
	return (
		<>
			{video ? (
				<VideoView boardId={video[1]} recId={video[2]} />
			) : replay ? (
				new URLSearchParams(search).has("render") ? (
					<RenderPage boardId={replay[1]} recId={replay[2]} />
				) : (
					<ReplayView boardId={replay[1]} recId={replay[2]} />
				)
			) : match ? (
				<BoardPage
					id={match[1]}
					ticket={new URLSearchParams(search).get("admin")}
					createSocket={createSocket}
				/>
			) : path === REGISTER_PATH ? (
				<RegisterPage navigate={navigate} />
			) : path === CALENDAR_PATH ? (
				<Calendar navigate={navigate} />
			) : (
				<Home navigate={navigate} search={search} />
			)}
			{!isHome && (
				<div class="corner">
					<FeedbackButton />
					<ThemeToggle />
				</div>
			)}
			<UpdateBanner />
		</>
	);
}

/**
 * The logged-in account, null for a guest, undefined while the server is still asked; it is
 * asked again when `key` changes. Own shortcuts are fetched along with it.
 */
function useAccount(key?: string) {
	const [account, setAccount] = useState<api.Account | null | undefined>(
		undefined,
	);
	useEffect(() => {
		api.me().then(
			(a) => {
				setAccount(a);
				if (a) syncAccountShortcuts();
			},
			() => setAccount(null),
		);
	}, [key]);
	return [account, setAccount] as const;
}

/** The calendar is for teachers only (R-135): anyone else is sent home. */
function Calendar({ navigate }: { navigate: (to: string) => void }) {
	const [account] = useAccount();
	const denied = account !== undefined && !account?.teacher;

	useEffect(() => {
		if (denied) navigate("/");
	}, [denied]);

	if (!account?.teacher) return null;
	return <CalendarApp navigate={navigate} />;
}

function Home({
	navigate,
	search,
}: {
	navigate: (to: string) => void;
	search: string;
}) {
	const [account, setAccount] = useAccount();

	if (account === undefined) return null;
	if (account === null)
		return (
			<>
				<AuthForms onAuth={setAccount} navigate={navigate} search={search} />
				<div class="corner">
					<FeedbackButton />
					<ThemeToggle />
				</div>
			</>
		);
	return (
		<Panel
			account={account}
			navigate={navigate}
			onLogout={() => setAccount(null)}
			onAccount={setAccount}
			openAccount={new URLSearchParams(search).has("konto")}
		/>
	);
}

function BoardPage({
	id,
	ticket,
	createSocket,
}: {
	id: string;
	/** The ticket of the admin panel: the page is then the Administrator, whoever is logged in. */
	ticket: string | null;
	createSocket: (url: string) => SocketLike;
}) {
	const [info, setInfo] = useState<
		{ owner: boolean; name: string } | null | undefined
	>(undefined);
	const [account] = useAccount(id);
	const [guestName, setGuestName] = useState(() =>
		stored(localStorage, NAME_KEY),
	);
	useEffect(() => {
		api.boardInfo(id).then(setInfo);
	}, [id]);

	const authorId = useMemo(() => {
		const existing = stored(sessionStorage, AUTHOR_KEY);
		if (existing) return existing;
		const fresh = newId();
		store(sessionStorage, AUTHOR_KEY, fresh);
		return fresh;
	}, []);

	// Logged-in users are known by their username (R-053); guests give a name.
	const name = ticket ? ADMIN_NAME : account ? account.username : guestName;
	const connect = useMemo(() => {
		const scheme = location.protocol === "https:" ? "wss" : "ws";
		const url = `${scheme}://${location.host}/ws/${id}?name=${encodeURIComponent(name ?? "")}&id=${encodeURIComponent(authorId)}${ticket ? `&admin=${encodeURIComponent(ticket)}` : ""}&chunks=1`;
		return () => createSocket(url);
	}, [id, name, authorId, ticket, createSocket]);

	if (info === undefined || account === undefined) return null;
	if (!info) {
		return (
			<main class="center">
				<div class="center-card">
					<h1>Nie ma takiej tablicy</h1>
					<p class="muted">
						Link jest nieprawidłowy albo tablica została usunięta.
					</p>
					<a class="nav-link" href="/">
						Przejdź do strony głównej
					</a>
				</div>
			</main>
		);
	}
	if (!name) {
		return (
			<NamePrompt
				onSubmit={(n) => {
					store(localStorage, NAME_KEY, n);
					setGuestName(n);
				}}
			/>
		);
	}
	return (
		<BoardView
			boardId={id}
			authorId={authorId}
			name={name}
			account={account}
			connect={connect}
			boardName={info.name}
			onRename={info.owner ? (n) => api.renameBoard(id, n) : undefined}
			owner={info.owner}
			onOwnershipLost={() =>
				setInfo((cur) => (cur ? { ...cur, owner: false } : cur))
			}
			onOwnerChange={(owner) =>
				setInfo((cur) => (cur ? { ...cur, owner } : cur))
			}
			onCopy={info.owner ? () => api.copyBoard(id) : undefined}
			onSetBackground={info.owner ? (b) => api.setBackground(id, b) : undefined}
		/>
	);
}

function NamePrompt({ onSubmit }: { onSubmit: (name: string) => void }) {
	const [refused, setRefused] = useState(false);
	return (
		<main class="center">
			<form
				class="stack"
				onSubmit={(e) => {
					e.preventDefault();
					const name = String(
						new FormData(e.currentTarget as HTMLFormElement).get("name") ?? "",
					).trim();
					if (isReservedName(name)) {
						setRefused(true);
						return;
					}
					setRefused(false);
					if (name) onSubmit(name);
				}}
			>
				<h1>Jak masz na imię?</h1>
				<label class="visually-hidden" htmlFor="guest-name">
					Imię
				</label>
				<input
					id="guest-name"
					name="name"
					placeholder="Imię"
					maxLength={40}
					autoComplete="name"
					required
				/>
				{refused && (
					<p class="error" role="alert">
						To imię jest zarezerwowane, wybierz inne.
					</p>
				)}
				<button type="submit" class="primary">
					Wejdź
				</button>
			</form>
		</main>
	);
}
