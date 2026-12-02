import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "preact/hooks";
import type { ContactSuggestion, Lesson } from "../api";
import * as api from "../api";
import { ContextMenu, type MenuItem } from "../context-menu";
import { Icon } from "../icon";
import { Segmented } from "../segmented";
import type { Act } from "./common";
import {
	addDays,
	addMonths,
	applyTimeToDay,
	formatDayHeader,
	formatMonthTitle,
	monthMatrix,
	sameDay,
	snapDown,
	unionRange,
	weekStart,
} from "./grid";
import { LessonDetails } from "./lesson-details";
import { LessonDialog, type LessonDraft } from "./lesson-dialog";
import { ListView } from "./list-view";
import { MonthView } from "./month-view";
import { RequestsBar } from "./requests-bar";
import { TimeGrid } from "./time-grid";
import { UnavailabilitySection } from "./unavailability";

export type View = "month" | "week" | "day" | "list";

const VIEW_CHOICES: { value: View; label: string }[] = [
	{ value: "month", label: "Miesiąc" },
	{ value: "week", label: "Tydzień" },
	{ value: "day", label: "Dzień" },
	{ value: "list", label: "Lista" },
];

const VIEW_KEY = "inkroom.calendarView";

const startOfDay = (d: Date) =>
	new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** The 90-day "upcoming" window, so the list and unavailability always have their data. */
function listRange(): { from: Date; to: Date } {
	const now = startOfDay(new Date());
	return { from: addDays(now, -7), to: addDays(now, 90) };
}

/** The range the current view needs from the range-based calendar API (R-104), always plus the upcoming window. */
function neededRange(view: View, cursor: Date): { from: Date; to: Date } {
	let r: { from: Date; to: Date };
	if (view === "month") {
		const m = monthMatrix(cursor);
		r = { from: m[0][0], to: addDays(m[5][6], 1) };
	} else if (view === "week") {
		const s = weekStart(cursor);
		r = { from: s, to: addDays(s, 7) };
	} else if (view === "day") {
		const s = startOfDay(cursor);
		r = { from: s, to: addDays(s, 1) };
	} else {
		r = listRange();
	}
	return unionRange(r, listRange());
}

const readView = (): View => {
	try {
		const v = localStorage.getItem(VIEW_KEY);
		if (v === "week" || v === "day" || v === "list" || v === "month") return v;
	} catch {
		// Storage can be unavailable (private mode) — the default view is fine.
	}
	return "month";
};

/**
 * The lesson calendar page `/calendar` (R-104 to R-108, view per R-136): month / week / day /
 * list views, quick-create by click or drag, lesson details, move requests, unavailability.
 * Replaces the temporary plain page from ADR 0025.
 */
export function CalendarApp({ navigate }: { navigate: (to: string) => void }) {
	const [view, setView] = useState<View>(readView);
	const [cursor, setCursor] = useState(() => new Date());
	const [lessons, setLessons] = useState<Lesson[]>([]);
	const [unavailable, setUnavailable] = useState<api.Unavailable[]>([]);
	const [requests, setRequests] = useState<api.MoveRequest[]>([]);
	const [contacts, setContacts] = useState<ContactSuggestion[]>([]);
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(true);
	const [draft, setDraft] = useState<LessonDraft | null>(null);
	const [detailsId, setDetailsId] = useState<number | null>(null);
	/** The open right-click context menu (R-136). */
	const [menu, setMenu] = useState<{
		x: number;
		y: number;
		items: MenuItem[];
	} | null>(null);
	const viewRef = useRef(view);
	viewRef.current = view;
	const cursorRef = useRef(cursor);
	cursorRef.current = cursor;

	/** Only the newest load may set the data: a slow answer for an older range is dropped. */
	const loadSeq = useRef(0);
	const load = useCallback(async (from: Date, to: Date) => {
		const seq = ++loadSeq.current;
		const d = await api.getCalendar(from, to);
		if (seq !== loadSeq.current) return;
		setLessons(d.lessons);
		setUnavailable(d.unavailable);
		setRequests(d.requests);
	}, []);

	const reload = useCallback(() => {
		const r = neededRange(viewRef.current, cursorRef.current);
		return load(r.from, r.to);
	}, [load]);

	useEffect(() => {
		const r = neededRange(view, cursor);
		setLoading(true);
		load(r.from, r.to)
			.catch((e) => {
				if (e instanceof Error && /zalogowany/i.test(e.message)) navigate("/");
				else setError(api.errorMessage(e));
			})
			.finally(() => setLoading(false));
	}, [view, cursor, load, navigate]);

	useEffect(() => {
		api
			.listContacts()
			.then((r) => setContacts(r.contacts))
			.catch(() => {});
	}, []);

	/** Runs a mutation, then reloads; resolves false when the server rejected it (error shown). */
	const act: Act = useCallback(
		async (f) => {
			setError("");
			try {
				await f();
				await reload();
				return true;
			} catch (e) {
				setError(api.errorMessage(e));
				return false;
			}
		},
		[reload],
	);

	const addFriend = useCallback(async (username: string) => {
		setError("");
		try {
			const res = await api.addContact(username);
			setContacts(res.contacts);
		} catch (e) {
			setError(api.errorMessage(e));
		}
	}, []);

	const chooseView = (v: View) => {
		setView(v);
		try {
			localStorage.setItem(VIEW_KEY, v);
		} catch {
			// Not remembering the choice is fine.
		}
	};

	const step = (dir: 1 | -1) =>
		setCursor((c) =>
			view === "month" || view === "list"
				? addMonths(c, dir)
				: view === "week"
					? addDays(c, 7 * dir)
					: addDays(c, dir),
		);

	// Keys (R-136): m/w/d/l pick the view, arrows step the period, t goes back to today; off
	// while typing in a field or with a dialog or menu open. One listener reads the latest state
	// through a ref, so a key pressed right after closing a menu is not lost.
	const onKeyRef = useRef<(e: KeyboardEvent) => void>(() => {});
	onKeyRef.current = (e: KeyboardEvent) => {
		if (draft != null || detailsId != null || menu != null) return;
		if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
		const t = e.target as HTMLElement | null;
		if (
			t?.closest?.(
				"input, textarea, select, [contenteditable='true'], [role='menu']",
			)
		)
			return;
		const views: Record<string, View> = {
			m: "month",
			w: "week",
			d: "day",
			l: "list",
		};
		const k = e.key.toLowerCase();
		if (views[k]) chooseView(views[k]);
		else if (k === "t") setCursor(new Date());
		else if (e.key === "ArrowLeft") step(-1);
		else if (e.key === "ArrowRight") step(1);
		else return;
		e.preventDefault();
	};
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => onKeyRef.current(e);
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	const periodLabel = useMemo(() => {
		if (view === "month") return formatMonthTitle(cursor);
		if (view === "week") {
			const s = weekStart(cursor);
			return `${formatDayHeader(s)} – ${formatDayHeader(addDays(s, 6))}`;
		}
		if (view === "day") return formatDayHeader(cursor);
		return "Nadchodzące zajęcia";
	}, [view, cursor]);

	const weekDays = useMemo(
		() => Array.from({ length: 7 }, (_, i) => addDays(weekStart(cursor), i)),
		[cursor],
	);

	const quickCreate = useCallback((day: Date) => {
		// A click on a month day: one hour — today from the next full hour, other days at 10:00.
		const start = new Date(day);
		if (sameDay(day, new Date())) {
			start.setTime(Date.now());
			start.setMinutes(0, 0, 0);
			start.setHours(start.getHours() + 1);
		} else {
			start.setHours(10, 0, 0, 0);
		}
		setDraft({ start, end: new Date(start.getTime() + 60 * 60000) });
	}, []);

	const createFromRange = useCallback((start: Date, end: Date) => {
		setDraft({ start, end });
	}, []);

	/**
	 * Move or resize a lesson by drag (R-136): PATCH the new range. A 409 conflict or a
	 * non-teacher edit is rejected by the server — act() shows the error and the reload
	 * snaps the block back to the stored time.
	 */
	const moveLesson = useCallback(
		(id: number, start: Date, end: Date) => {
			return act(() =>
				api.updateLesson(id, {
					start: start.toISOString(),
					end: end.toISOString(),
				}),
			);
		},
		[act],
	);

	/** Right-click menu on a lesson: details for everyone; status and delete only for the teacher (role from the API). */
	const openBlockMenu = useCallback(
		(l: Lesson, x: number, y: number) => {
			const items: MenuItem[] = [
				{
					label: "Szczegóły",
					icon: "eye",
					onSelect: () => {
						setMenu(null);
						setDetailsId(l.id);
					},
				},
			];
			if (l.role === "teacher") {
				items.push(
					{
						label:
							l.status === "done"
								? "Oznacz jako zaplanowane"
								: "Oznacz jako odbyte",
						icon: "check",
						onSelect: () => {
							setMenu(null);
							void act(() =>
								api.updateLesson(l.id, {
									status: l.status === "done" ? "scheduled" : "done",
								}),
							);
						},
					},
					{
						label: "Oznacz jako odwołane",
						icon: "close",
						disabled: l.status === "cancelled",
						onSelect: () => {
							setMenu(null);
							void act(() => api.updateLesson(l.id, { status: "cancelled" }));
						},
					},
					{
						label: "Powiel za tydzień",
						icon: "copy",
						onSelect: () => {
							setMenu(null);
							void act(() =>
								api.createLesson({
									title: l.title,
									student: l.student,
									start: addDays(new Date(l.start), 7).toISOString(),
									end: addDays(new Date(l.end), 7).toISOString(),
								}),
							);
						},
					},
					{
						label: "Usuń zajęcia",
						icon: "trash",
						onSelect: () => {
							setMenu(null);
							if (confirm("Usunąć zajęcia?")) {
								void act(() => api.deleteLesson(l.id));
							}
						},
					},
				);
			}
			setMenu({ x, y, items });
		},
		[act],
	);

	/** Right-click menu on an empty time slot: quick-create there. */
	const openSlotMenu = useCallback(
		(day: Date, startMin: number, x: number, y: number) => {
			setMenu({
				x,
				y,
				items: [
					{
						label: "Nowe zajęcia",
						icon: "plus",
						onSelect: () => {
							setMenu(null);
							const start = snapDown(applyTimeToDay(day, startMin));
							setDraft({
								start,
								end: new Date(start.getTime() + 60 * 60000),
							});
						},
					},
				],
			});
		},
		[],
	);

	/** Right-click menu on an empty month day. */
	const openDayMenu = useCallback(
		(day: Date, x: number, y: number) => {
			setMenu({
				x,
				y,
				items: [
					{
						label: "Nowe zajęcia",
						icon: "plus",
						onSelect: () => {
							setMenu(null);
							quickCreate(day);
						},
					},
				],
			});
		},
		[quickCreate],
	);

	// A 60 s tick keeps "today" and the now-line fresh without a timer per view.
	const [now, setNow] = useState(() => new Date());
	useEffect(() => {
		const t = setInterval(() => setNow(new Date()), 60_000);
		return () => clearInterval(t);
	}, []);
	const today = useMemo(() => startOfDay(now), [now]);
	const details =
		detailsId != null
			? (lessons.find((l) => l.id === detailsId) ?? null)
			: null;
	const savedFriends = useMemo(
		() =>
			new Set(
				contacts.filter((c) => c.saved).map((c) => c.username.toLowerCase()),
			),
		[contacts],
	);

	return (
		<main class="panel calendar-page">
			<header class="row between calendar-top">
				<h1>Kalendarz</h1>
				<a
					href="/"
					class="cal-back"
					onClick={(e) => {
						e.preventDefault();
						navigate("/");
					}}
				>
					Tablice
				</a>
			</header>
			<div class="row between calendar-toolbar">
				<div class="row calendar-nav">
					{view !== "list" && (
						<>
							<button
								type="button"
								class="cal-icon-btn"
								aria-label="Poprzedni"
								title="Poprzedni"
								onClick={() => step(-1)}
							>
								<Icon name="chevron-left" />
							</button>
							<button type="button" onClick={() => setCursor(new Date())}>
								Dziś
							</button>
							<button
								type="button"
								class="cal-icon-btn"
								aria-label="Następny"
								title="Następny"
								onClick={() => step(1)}
							>
								<Icon name="chevron-right" />
							</button>
						</>
					)}
					<span class="calendar-period">{periodLabel}</span>
				</div>
				<div class="row calendar-actions">
					<Segmented
						label="Widok"
						value={view}
						choices={VIEW_CHOICES}
						onChange={chooseView}
					/>
					<button
						type="button"
						class="primary"
						onClick={() => {
							const now = new Date();
							const start = new Date(now);
							start.setMinutes(0, 0, 0);
							start.setHours(start.getHours() + 1);
							setDraft({ start, end: new Date(start.getTime() + 60 * 60000) });
						}}
					>
						<Icon name="plus" /> Nowe zajęcia
					</button>
				</div>
			</div>
			{/* While a dialog is open its own copy of the error is visible inside it. */}
			{error && !draft && !details && (
				<p class="error" role="alert">
					{error}
				</p>
			)}
			<RequestsBar requests={requests} act={act} />
			<section class="calendar-view">
				{loading && lessons.length === 0 ? (
					<p class="muted">Ładowanie…</p>
				) : (
					<>
						{view === "month" && (
							<MonthView
								cursor={cursor}
								lessons={lessons}
								today={today}
								onDayClick={quickCreate}
								onLessonClick={setDetailsId}
								onMove={moveLesson}
								onMoreClick={(day) => {
									setCursor(day);
									chooseView("day");
								}}
								onChipMenu={openBlockMenu}
								onDayMenu={openDayMenu}
							/>
						)}
						{view === "week" && (
							<TimeGrid
								days={weekDays}
								lessons={lessons}
								today={today}
								now={now}
								onCreate={createFromRange}
								onLessonClick={setDetailsId}
								onMove={moveLesson}
								onBlockMenu={openBlockMenu}
								onSlotMenu={openSlotMenu}
							/>
						)}
						{view === "day" && (
							<TimeGrid
								days={[startOfDay(cursor)]}
								lessons={lessons}
								today={today}
								now={now}
								onCreate={createFromRange}
								onLessonClick={setDetailsId}
								onMove={moveLesson}
								onBlockMenu={openBlockMenu}
								onSlotMenu={openSlotMenu}
							/>
						)}
						{view === "list" && (
							<ListView
								lessons={lessons}
								now={now}
								onLessonClick={setDetailsId}
							/>
						)}
					</>
				)}
			</section>
			<UnavailabilitySection unavailable={unavailable} act={act} />
			{draft && (
				<LessonDialog
					draft={draft}
					contacts={contacts}
					error={error}
					onClose={() => setDraft(null)}
					act={act}
				/>
			)}
			{details && (
				<LessonDetails
					key={details.id}
					lesson={details}
					otherSaved={savedFriends.has(
						(details.role === "teacher"
							? details.student
							: details.teacher
						).toLowerCase(),
					)}
					error={error}
					onAddFriend={addFriend}
					onClose={() => setDetailsId(null)}
					act={act}
					navigate={navigate}
				/>
			)}
			{menu && (
				<ContextMenu
					x={menu.x}
					y={menu.y}
					items={menu.items}
					onClose={() => setMenu(null)}
				/>
			)}
		</main>
	);
}
