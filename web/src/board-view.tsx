import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "preact/hooks";
import * as api from "./api";
import { loadView, saveView } from "./api";
import { BACKGROUNDS, type Background } from "./board/background";
import type { Stroke } from "./board/board";
import { Board } from "./board/board";
import { CanvasRenderer } from "./board/canvas-renderer";
import {
	type ParsedClip,
	parseClipboard,
	rehomeImages,
	serializeSelection,
} from "./board/clipboard";
import { Controller, type Renderer, type Settings } from "./board/controller";
import { figureOf } from "./board/fig-marks";
import { FigureMode } from "./board/fig-mode";
import { FollowState, followStep } from "./board/follow";
import { TouchGestures } from "./board/gestures";
import { ImageCache } from "./board/image-cache";
import { defaultSize, placeCentered } from "./board/image-geometry";
import { prepareImage, uploadImage } from "./board/image-upload";
import { LaserTrails } from "./board/laser";
import { loadMath } from "./board/math";
import { contentBounds, fitView } from "./board/minimap";
import { PanInertia } from "./board/pan-inertia";
import { loadShape } from "./board/shapes";
import { camOf, VIEWS } from "./board/space";
import { type BuildHost, SpaceBuild } from "./board/space-build";
import { SpaceOrbit } from "./board/space-orbit";
import { SpaceReshape } from "./board/space-reshape";
import { applyStyle, type StylePatch } from "./board/style";
import {
	fontSizeFor,
	fontSizeOf,
	fontsChanged,
	setFontReadyHandler,
} from "./board/text";
import { fontKeyOf, TEXT_FONT_FAMILY, textFont } from "./board/text-wrap";
import { elementCorners, unionRect, worldBounds } from "./board/transform";
import { createViewSaver } from "./board/view-saver";
import { clampScale, type Rect, Viewport } from "./board/viewport";
import { stepZoom, wheelZoomFactor } from "./board/zoom";
import { BoardLoader, type LoadState } from "./board-loader";
import { BoardMenuButton, boardMenuItems, type MenuAt } from "./board-menu";
import { BoardOwnersDialog } from "./board-owners-dialog";
import { BoardTitle } from "./board-title";
import { BrandLink } from "./brand-link";
import { CalculatorEntry } from "./calculator/calculator-entry";
import { captureRegion, captureSelection } from "./chat/capture";
import { ChatEntry, chatBus } from "./chat/chat-entry";
import { ContextMenu, type MenuItem } from "./context-menu";
import { assignColors } from "./cursor-colors";
import { Cursors } from "./cursors";
import { getExtraColor, setExtraColor } from "./extra-color";
import { FigureStrip } from "./figure-strip";
import { FollowBar } from "./follow-bar";
import { frameBatch } from "./frame-batch";
import { Icon } from "./icon";
import { MarkdownTextEditor } from "./markdown-text-editor";
import { Minimap } from "./minimap";
import { newId } from "./new-id";
import { Participants } from "./participants";
import { startPoint } from "./pdf/layout";
import { summarize } from "./pdf/limits";
import { loadPdf } from "./pdf/loader";
import { PdfProgress } from "./pdf-progress";
import { PersonPopover, type PersonPopoverAction } from "./person-popover";
import { hasFinePointer } from "./pointer";
import { PropertiesPanel } from "./properties-panel";
import type { RecordingSource } from "./recording";
import { RecordingControls } from "./recording-controls";
import { loadSnapShapes } from "./shape-snap";
import { ShareButton } from "./share-button";
import {
	applyToolShortcut,
	colorForKey,
	dropsSelection,
	historyAction,
} from "./shortcuts";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { SpaceStrip } from "./space-strip";
import { type Peer, type SocketLike, SyncClient } from "./sync/sync";
import { TaskBar, TaskMarks } from "./task-marks";
import type { TextFormat } from "./text-toolbar";
import {
	currentLook,
	currentTheme,
	displayColor,
	useLook,
	useTheme,
} from "./theme";
import { type CursorImage, penCursor, toolCursor } from "./tool-cursor";
import {
	HIGHLIGHTER_QUICK_COLORS,
	rememberColor,
	restoreStart,
	switchTool,
} from "./tool-style";
import { COLORS, QUICK_COLORS, SIZES, Toolbar } from "./toolbar";
import { usePhone, useTablet, useToolbarLayout } from "./toolbar-layout";
import { versionWatch } from "./version";
import { VoiceControl } from "./voice-control";
import { ZoomControls } from "./zoom-controls";

/** How long after the last change of the view it still counts as moving. */
const VIEW_SETTLE_MS = 200;

const ZOOM_STEP = 1.25;
const LINE_HEIGHT_PX = 16;
/** A press of a finger or the pen this short and still is a tap; two close together a double tap (R-126). */
const TAP_MS = 300;
const TAP_SLOP = 10;
const DOUBLE_TAP_MS = 400;
const DOUBLE_TAP_SLOP = 30;

interface Props {
	/** The board's id, needed to upload and load its images. */
	boardId: string;
	authorId: string;
	/** Shown next to our cursor on other people's screens. */
	name: string;
	/** Logged-in account when present; enables contextual friend & co-owner actions (R-123). */
	account?: api.Account | null;
	/** Opens the board's websocket. */
	connect: () => SocketLike;
	/** The board's name, shown at the top left (R-045). */
	boardName: string;
	/** Saves a new name; given only to the board's owner (R-045). */
	onRename?: (name: string) => Promise<void>;
	/** True for the board's owner, who may give and take away other people's drawing (R-016). */
	owner?: boolean;
	/** Called when the current owner transfers or leaves ownership from inside the board. */
	onOwnershipLost?: () => void;
	/** Called when our own ownership changes live, as our peers entry says (R-122). */
	onOwnerChange?: (owner: boolean) => void;
	/** Makes a copy of the board and returns it; given only to the board's owner (R-020). */
	onCopy?: () => Promise<{ id: string; name: string }>;
	/** Saves a new shared background; given only to the board's owner (R-027). */
	onSetBackground?: (background: Background) => Promise<void>;
}

const BACKGROUND_NAMES: Record<Background, string> = {
	plain: "Gładkie tło",
	dots: "Kropki",
	grid: "Kratka",
	lines: "Linie",
};

/** A shared infinite board: two canvas layers, a tool palette, zoom buttons and live sync. */
/** The shortest time between the end of one paste and the start of the next. */
const PASTE_GAP_MS = 400;

/** What a message from the network changed (see `frameBatch`). */
const BOARD = 1;
/** What the loader shows before anything has come (R-144). */
const LOADING: LoadState = {
	got: 0,
	total: 0,
	reconnecting: false,
	applied: false,
};
/** How long after the board shows the map is drawn (R-144). */
const MAP_DELAY_MS = 300;
/** How long the frame of a task stays after something has joined it (R-150). */
const TASK_FLASH_MS = 1200;
const LIVE = 2;
const CURSORS = 4;

export function BoardView({
	boardId,
	authorId,
	name,
	account,
	boardName,
	onRename,
	connect,
	owner,
	onOwnershipLost,
	onOwnerChange,
	onCopy,
	onSetBackground,
}: Props) {
	const [background, setBackground] = useState<Background>("plain");
	const bgRef = useRef<HTMLCanvasElement>(null);
	const cardsRef = useRef<HTMLCanvasElement>(null);
	const committedRef = useRef<HTMLCanvasElement>(null);
	const liveRef = useRef<HTMLCanvasElement>(null);
	const penMarkRef = useRef<HTMLImageElement>(null);
	const settings = useMemo<Settings>(() => {
		const start: Settings = {
			tool: "pen",
			color: COLORS[0],
			size: SIZES[1],
			lineStyle: "natural", // R-073: the natural pen is the default
			shape: loadShape(),
			snapShapes: loadSnapShapes(), // R-095
		};
		// R-097: the page opens with the drawing tool it was left with, wearing its own colour,
		// line style, thickness and opacity.
		restoreStart(start);
		return start;
	}, []);
	const viewport = useMemo(() => new Viewport(), []);
	const [scale, setScale] = useState(1);
	/** An existing text being edited (double-click), if any. */
	const [editingText, setEditingText] = useState<Stroke | null>(null);
	const [textAt, setTextAt] = useState<{
		x: number;
		y: number;
		/** The area that was dragged, in board units (R-044); none for a click. */
		area?: { w: number; h: number };
	} | null>(null);
	/**
	 * The look of a text being typed that is not on the board yet: the panel edits this stand-in,
	 * and the text takes it when it is committed (R-042).
	 */
	const [draft, setDraft] = useState<Stroke | null>(null);
	/**
	 * Where the field of the text being edited really is on screen: it grows with the text, so
	 * the panel of tools is attached to what is measured, not to what was estimated (R-042).
	 */
	const [editorRect, setEditorRect] = useState<Rect | null>(null);
	useLayoutEffect(() => {
		const el = document.querySelector<HTMLTextAreaElement>(
			"textarea.text-editor",
		);
		if (!el) {
			ctl.current?.fitTextFrame(null);
			if (editorRect) setEditorRect(null);
			return;
		}
		const r = el.getBoundingClientRect();
		ctl.current?.fitTextFrame(
			editingText ? { id: editingText.id, h: r.height / viewport.scale } : null,
		);
		const next = { minX: r.left, minY: r.top, maxX: r.right, maxY: r.bottom };
		const moved =
			!editorRect ||
			(Object.keys(next) as (keyof Rect)[]).some(
				(k) => Math.abs(next[k] - editorRect[k]) > 0.5,
			);
		if (moved) setEditorRect(next);
	});
	/** The selection whose menu is open: by default only the tile is there, the menu opens on it (R-060). */
	const [menuOpenFor, setMenuOpenFor] = useState<string | null>(null);
	const [, setTick] = useState(0); // bumped when the view changes, so the text field follows it
	/** The task something has just joined by itself, framed for a moment (R-150). */
	const [joinedTask, setJoinedTask] = useState<string | null>(null);
	const bump = () => setTick((t) => t + 1);
	/** Does something with the follow state and shows the result (R-093). */
	const act = (fn: (f: FollowState) => void) => {
		const f = followRef.current;
		if (!f) return;
		fn(f);
		refreshFollowRef.current();
	};
	/** The name of a person on the board, if they are still here. */
	const peerName = (id?: string) =>
		id ? peers.find((p) => p.id === id)?.name : undefined;
	const toolbarLayout = useToolbarLayout();
	const phone = usePhone();
	const tablet = useTablet();
	/**
	 * When the last paste (or duplicate) ended. Copying many elements is heavy, and a held Ctrl+V or
	 * Ctrl+D or a quick second press would queue more of them behind it: while one is under way, or
	 * just ended, the next is ignored. One at a time.
	 */
	const pasteEnded = useRef(Number.NEGATIVE_INFINITY);
	/** The laser pointer reaches the board from two places (our tool and the network). */
	const laserBridge = useRef<
		(id: string, points: [number, number][], start: boolean) => void
	>(() => {});
	const laserRafId = useRef(0);
	/** Another person's turn of a 3D sheet reaches the turning mode from the network (R-132). */
	const viewBridge = useRef<(sheet: Stroke) => void>(() => {});
	/** The turning mode of 3D sheets (R-132), set up with the board. */
	const orbitRef = useRef<SpaceOrbit | null>(null);
	const figureRef = useRef<FigureMode | null>(null);
	const drawOnFigure = useRef<(id: string) => void>(() => {});
	/** The constructions drawn on the sheet being turned (R-133, a prototype). */
	const buildRef = useRef<SpaceBuild | null>(null);
	const reshapeRef = useRef<SpaceReshape | null>(null);
	const pasteBusy = () => performance.now() - pasteEnded.current < PASTE_GAP_MS;
	const pasteDone = () => {
		pasteEnded.current = performance.now();
	};
	const ctl = useRef<Controller | null>(null);
	const syncRef = useRef<SyncClient | null>(null);
	const rendererRef = useRef<CanvasRenderer | null>(null);
	const theme = useTheme();
	const look = useLook();
	/** Repaints after the view changed (set up by the effect below). */
	const viewChanged = useRef<(programmatic?: boolean) => void>(() => {});
	/** Following someone's view, or being followed (R-093), and a repaint of what shows it. */
	const followRef = useRef<FollowState | null>(null);
	const refreshFollowRef = useRef<() => void>(() => {});
	const [, setFollowTick] = useState(0);
	/** A text is being typed: the view of someone we follow waits (R-093). */
	const textBusy = useRef(false);
	textBusy.current = !!textAt || !!editingText;
	/** Until when the view counts as moving, so the menu stays away (R-060). */
	const viewMovingUntil = useRef(0);
	const boardRef = useRef<Board | null>(null);
	const imagesRef = useRef<ImageCache | null>(null);
	const [boardMenu, setBoardMenu] = useState<MenuAt | null>(null);
	const chat = useMemo(chatBus, [boardId]);
	const [shortcutsOpen, setShortcutsOpen] = useState(false);
	const [ownersOpen, setOwnersOpen] = useState(false);
	const [contacts, setContacts] = useState<api.ContactSuggestion[]>([]);
	const [boardNotice, setBoardNotice] = useState<{
		message: string;
		undo?: () => void;
	} | null>(null);
	const noticeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const showBoardNotice = useCallback((message: string, undo?: () => void) => {
		clearTimeout(noticeTimer.current);
		setBoardNotice({ message, undo });
		noticeTimer.current = setTimeout(() => setBoardNotice(null), 4500);
	}, []);
	useEffect(() => () => clearTimeout(noticeTimer.current), []);

	const loadContacts = useCallback(() => {
		if (!account) return;
		api
			.listContacts()
			.then((res) => setContacts(res.contacts))
			.catch(() => {});
	}, [account]);
	useEffect(() => {
		loadContacts();
	}, [loadContacts]);

	const [copied, setCopied] = useState<{ id: string; name: string } | null>(
		null,
	);
	/** The map of the board in a corner; whether it is shown is remembered on this device. */
	const [mapOpen, setMapOpenState] = useState(() => {
		try {
			return localStorage.getItem("inkroom.map") !== "0";
		} catch {
			return true;
		}
	});
	const setMapOpen = (open: boolean) => {
		setMapOpenState(open);
		try {
			localStorage.setItem("inkroom.map", open ? "1" : "0");
		} catch {
			// private mode: the choice is just not remembered
		}
	};
	/** The "show my view" button was put away with its cross (R-093); remembered on this device. */
	const [showViewHidden, setShowViewHidden] = useState(() => {
		try {
			return localStorage.getItem("inkroom.showViewHidden") === "1";
		} catch {
			return false;
		}
	});
	const hideShowView = () => {
		setShowViewHidden(true);
		try {
			localStorage.setItem("inkroom.showViewHidden", "1");
		} catch {
			// private mode: the choice is just not remembered
		}
	};
	const [calcOpen, setCalcOpen] = useState(false);
	/**
	 * Adds a picked, pasted or dropped image to the board, centred on `at` or in the view (set up
	 * by the effect below).
	 */
	const insertImage = useRef<(file: Blob, at?: [number, number]) => void>(
		() => {},
	);
	/** Puts the pages of a picked or dropped PDF on the board (set up by the effect below). */
	const startPdf = useRef<(file: File) => void>(() => {});
	const pdfAbort = useRef<AbortController | null>(null);
	/** Pages done and the total while a PDF is being loaded (total 0: still opening it). */
	/** The board while it loads, until its first picture shows (R-144); null once it has. */
	const [loading, setLoading] = useState<LoadState | null>(LOADING);
	/** The map waits until the board is shown, so its first paint does not hold the board back. */
	const [mapReady, setMapReady] = useState(false);
	const [pdfJob, setPdfJob] = useState<{ done: number; total: number } | null>(
		null,
	);
	const [pdfNote, setPdfNote] = useState("");
	const [imageError, setImageError] = useState("");
	/** The board's name, kept up to date when the owner renames it (R-045). */
	const [title, setTitle] = useState(boardName);
	/** Who is on the board (R-046). */
	const [peers, setPeers] = useState<Peer[]>([]);
	/** The owner's invitation to their view, offered while there is somebody to invite (R-093). */
	const showMyView =
		owner && peers.length > 1 ? () => act((f) => f.showMyView()) : undefined;
	const [peerMenu, setPeerMenu] = useState<{
		peer: Peer;
		x: number;
		y: number;
	} | null>(null);
	// The owner may take away our right to draw: then the board only looks and moves (R-016).
	const colors = useMemo(
		() => assignColors([authorId, ...peers.map((p) => p.id)]),
		[authorId, peers],
	);
	const readOnly = peers.some((p) => p.id === authorId && p.muted);
	// Being made a co-owner or losing ownership while the board is open shows in our own peers
	// entry; the page acts only when that entry changes, so a stale entry cannot undo a newer
	// answer from the server (R-122).
	const self = peers.find((p) => p.id === authorId);
	const liveOwner = self ? !!self.owner : undefined;
	const lastLiveOwner = useRef<boolean | undefined>(undefined);
	useEffect(() => {
		if (liveOwner === undefined || liveOwner === lastLiveOwner.current) return;
		lastLiveOwner.current = liveOwner;
		if (liveOwner !== !!owner) onOwnerChange?.(liveOwner);
	}, [liveOwner, owner, onOwnerChange]);
	/** Smooth zoom: eases the view towards a target scale around a screen point (set up below). */
	const zoomAnim = useRef<{
		to: (scale: number, sx: number, sy: number) => void;
		target: () => number;
	}>({ to: () => {}, target: () => 1 });
	/** Pastes elements read from the system clipboard (set up by the effect below). */
	const pasteClip = useRef<(clip: ParsedClip, at?: [number, number]) => void>(
		() => {},
	);
	/** Pastes what was copied on this board, centred on `at` (set up by the effect below). */
	const pasteCopied = useRef<(at: [number, number]) => void>(() => {});
	/** Shows the cursor of the active tool on the board (set up by the effect below). */
	const applyCursor = useRef<() => void>(() => {});
	const setOverTurn = useRef<(over: boolean) => void>(() => {});
	/** Begins turning a 3D sheet (R-132): selected, its strip shown. */
	const turnSpace = useRef<(id: string) => void>(() => {});
	/** The open right-click menu: where, what is under it and the board position clicked. */
	const [menu, setMenu] = useState<{
		x: number;
		y: number;
		onObject: boolean;
		at: [number, number];
	} | null>(null);

	useEffect(() => {
		const bg = bgRef.current;
		const cards = cardsRef.current;
		const committed = committedRef.current;
		const live = liveRef.current;
		const penMark = penMarkRef.current;
		if (!bg || !committed || !live || !penMark) return;
		setLoading(LOADING);
		setMapReady(false);
		// The loader goes once the board is on and its first picture painted (R-144); a reconnect
		// later loads the board again behind the picture already shown, with no loader.
		let loaded = false;
		let showOnPaint = false;

		const board = new Board();
		boardRef.current = board;
		const images = new ImageCache(boardId, () => canvas.redraw(board.strokes));
		imagesRef.current = images;
		const canvas = new CanvasRenderer(
			committed,
			live,
			viewport,
			images,
			undefined,
			bg,
			cards,
		);
		canvas.ink = (c) => displayColor(c, currentTheme());
		rendererRef.current = canvas;
		// View culling through the board's spatial index (R-118): the index is consulted only
		// when redraw got the board's own array; a foreign list is painted as it always was.
		canvas.setQuery((rect, all) =>
			all === board.strokes ? board.queryView(rect) : all,
		);
		// The text font is bundled; once it has loaded the texts are measured and drawn again. The
		// italic face draws the x and y of a coordinate plane (R-084): drawn before it is there,
		// the letters would be a slanted regular until something else repainted the board.
		void Promise.all([
			...["a", "ł"].map((sample) => document.fonts?.load(textFont(16), sample)),
			document.fonts?.load(`italic 500 16px ${TEXT_FONT_FAMILY}`, "xy"),
		]).then(() => {
			fontsChanged();
			board.reindexText(); // text boxes changed with the font (R-044, R-101, ADR 0031)
			canvas.fontsChanged();
		});
		// A font a text uses (R-101) is fetched when the first text in it is laid out.
		setFontReadyHandler(() => {
			board.reindexText();
			canvas.fontsChanged();
		});
		const sync = new SyncClient(board, {
			createSocket: connect,
			self: { authorId, name },
			onCursors: () => remote.mark(CURSORS),
			onBackground: setBackground,
			onChat: chat.emit,
			onPeers: (p) => {
				setPeers(p);
				followRef.current?.peersChanged(p);
				refreshFollowRef.current();
			},
			onName: setTitle,
			onUpdate: () => remote.mark(BOARD),
			onLaser: (id, points, start) => laserBridge.current(id, points, start),
			onView: (sheet) => viewBridge.current(sheet),
			onLive: () => remote.mark(LIVE),
			onFull: () =>
				showBoardNotice(
					"Tablica jest pełna, tej zmiany nie zapisano. Usuń część elementów, żeby zrobić miejsce.",
				),
			// A server restarted for a release closes the socket: when it is back, ask which release it
			// runs, at once (the connection is the signal, so the 30 s gap does not apply).
			onOpen: () => void versionWatch.check({ force: true }),
			onLoading: (got, total) => {
				if (loaded) return;
				// Rendered again only when the whole percent changes, not for every chunk.
				const share = (n: number, of: number) =>
					of ? Math.floor((n / of) * 100) : -1;
				setLoading((l) =>
					l && !l.reconnecting && share(l.got, l.total) === share(got, total)
						? l
						: { got, total, reconnecting: false, applied: false },
				);
			},
			onLoaded: () => {
				if (loaded) return;
				loaded = true;
				showOnPaint = true;
				setLoading((l) => l && { ...l, got: l.total, applied: true });
			},
			onDropped: () => {
				if (!loaded) setLoading((l) => l && { ...l, reconnecting: true });
			},
		});
		// What comes from the network is painted once per frame, however many messages came: a
		// stroke someone is drawing touches only the live layer, the board is repainted only when
		// an element changed, and the page is rendered again only for the map and the cursors.
		const remote = frameBatch((kinds) => {
			if (kinds & BOARD) {
				ctl.current?.refreshSelection();
				canvas.redraw(board.strokes);
				if (showOnPaint) {
					showOnPaint = false;
					canvas.afterPaint(() => {
						if (cancelled) return; // another board opened meanwhile
						setLoading(null);
						// The map's first paint can take a while on a big board: after the board shows.
						setTimeout(() => setMapReady(true), MAP_DELAY_MS);
					});
				}
			}
			if (kinds & (BOARD | LIVE)) canvas.setRemoteLive(sync.liveStrokes());
			if (kinds & (BOARD | CURSORS)) bump();
		});
		syncRef.current = sync;
		// Looking where someone else looks, or being looked at (R-093).
		let penDown = false;
		const follow = new FollowState({
			self: authorId,
			follow: (id) => sync.follow(id),
			sendView: (r, force) => sync.sendView(r, force),
			invite: () => sync.invite(),
			rect: () => viewport.worldRect(innerWidth, innerHeight),
		});
		followRef.current = follow;
		let noticeTimer: ReturnType<typeof setTimeout> | undefined;
		const refreshFollow = () => {
			if (follow.notice && !noticeTimer)
				noticeTimer = setTimeout(() => {
					noticeTimer = undefined;
					follow.clearNotice();
					setFollowTick((n) => n + 1);
				}, 3500);
			setFollowTick((n) => n + 1);
		};
		refreshFollowRef.current = refreshFollow;
		// The view eases towards the followed one frame by frame; while the pen is down or a text
		// is edited it waits, and catches up afterwards.
		let followRaf = 0;
		let followLast = 0;
		const followFrame = (now: number) => {
			const dt = Math.min(now - followLast, 100);
			followLast = now;
			if (!follow.following) {
				followRaf = 0;
				return;
			}
			const frozen = penDown || textBusy.current;
			const next = followStep(
				follow,
				viewport,
				innerWidth,
				innerHeight,
				dt,
				frozen,
			);
			if (next) {
				viewport.x = next.x;
				viewport.y = next.y;
				viewport.scale = next.scale;
				viewChanged.current(true);
			}
			// At rest the loop stops (a phone must not wake up 60 times a second for nothing); the
			// other person moving, or the window changing size, starts it again. While the pen is
			// down it keeps asking, to catch up the moment the hand is up.
			if (!next && !frozen) {
				followRaf = 0;
				return;
			}
			followRaf = requestAnimationFrame(followFrame);
		};
		const startFollowLoop = () => {
			if (followRaf) return;
			followLast = performance.now();
			followRaf = requestAnimationFrame(followFrame);
		};
		sync.setFollowHandlers({
			onView: (id, r) => {
				follow.onView(id, r);
				startFollowLoop();
			},
			onInvite: (id) => {
				follow.onInvite(id);
				refreshFollow();
			},
			onFollowers: (n) => {
				follow.onFollowers(n);
				refreshFollow();
			},
			onRefused: (id) => {
				follow.refused(id);
				refreshFollow();
			},
			onEnded: (id) => {
				follow.ended(id);
				refreshFollow();
			},
		});
		const renderer: Renderer = {
			drawLive: (stroke) => {
				canvas.drawLive(stroke);
				// Strokes and shapes are shown to the others while they are drawn (R-141, ADR 0047);
				// one let go of without being added is taken back from them.
				if (stroke) sync.liveUpdate(stroke);
				else sync.liveEnd();
			},
			redraw: (strokes) => canvas.redraw(strokes),
			moveView: () => canvas.moveView(),
			setSelection: (frame) => canvas.setSelection(frame),
			setHighlight: (els) => canvas.setHighlight(els),
			setEndpoints: (ends) => canvas.setEndpoints(ends),
			setAdjust: (at) => canvas.setAdjust(at),
			setVertices: (at) => canvas.setVertices(at),
			setDrag: (drag) => canvas.setDrag(drag),
			setMarquee: (rect) => canvas.setMarquee(rect),
			setLasso: (path) => canvas.setLasso(path),
			setHover: (el) => canvas.setHover(el),
			setCards: (source) => canvas.setCards(source),
			setOverlay: (fn) => canvas.setOverlay(fn),
		};
		const controller = new Controller(
			board,
			renderer,
			settings,
			viewport,
			authorId,
			newId,
		);
		ctl.current = controller;
		// Turning a 3D sheet (R-132): drawn at once on the live layer, the board painted once still.
		const orbit = new SpaceOrbit(board, viewport, {
			show: (id, cam) => canvas.showSpace(id, cam, false),
			changed: () => {
				controller.setOrbiting(orbit.id ?? figure.id);
				if (!orbit.active) {
					build.reset();
					reshape.reset();
				}
				bump();
			},
			reducedMotion:
				typeof matchMedia === "function" &&
				matchMedia("(prefers-reduced-motion: reduce)").matches,
		});
		orbitRef.current = orbit;
		const css = (name: string) =>
			getComputedStyle(document.documentElement).getPropertyValue(name).trim();
		const darkTheme = () => document.documentElement.dataset.theme === "dark";
		const spaceHost: BuildHost = {
			overlay: (fn) => canvas.setSpaceOverlay(fn),
			changed: bump,
			redraw: () => {
				controller.refreshSelection();
				canvas.redraw(board.strokes);
			},
			draft: (el) => canvas.setSpaceDraft(el, orbit.cam),
			authorId,
			accent: () => css("--accent") || "#5b5bf0",
			paper: () => {
				if (currentLook() === "black") return "#0b0c10";
				return darkTheme() ? "#1c1e26" : "#ffffff";
			},
			ink: () => (darkTheme() ? "#e6e8ef" : "#1d2230"),
			font: TEXT_FONT_FAMILY,
		};
		const build = new SpaceBuild(board, viewport, orbit, spaceHost);
		buildRef.current = build;
		// The mode Kształt (R-134): the same live layer, one mode at a time.
		const reshape = new SpaceReshape(board, viewport, orbit, spaceHost);
		reshapeRef.current = reshape;
		// Points and segments on a flat figure (R-158).
		const figure: FigureMode = new FigureMode(board, viewport, {
			authorId,
			overlay: (fn) => canvas.setSpaceOverlay(fn),
			changed: () => {
				controller.setOrbiting(orbit.id ?? figure.id);
				bump();
			},
			redraw: () => {
				controller.refreshSelection();
				canvas.redraw(board.strokes);
			},
			accent: spaceHost.accent,
			paper: spaceHost.paper,
			ink: spaceHost.ink,
			font: TEXT_FONT_FAMILY,
		});
		figureRef.current = figure;
		drawOnFigure.current = (id) => {
			if (controller.readOnly) return;
			orbit.exit();
			controller.select(id);
			figure.enter(id);
		};
		/** A double click or tap on a figure begins drawing on it. */
		const enterFigure = (x: number, y: number) => {
			if (controller.readOnly || !figure.enterAt(x, y)) return false;
			controller.select(figure.id);
			return true;
		};
		turnSpace.current = (id) => {
			if (controller.readOnly) return;
			figure.exit();
			controller.select(id);
			orbit.enter(id);
		};
		viewBridge.current = (sheet) => {
			if (sheet.kind === "plane") {
				// While our own hand moves this graph, theirs waits: ours is sent last and wins.
				if (controller.keepGraph(sheet)) return;
				canvas.showGraph(sheet.id, true);
				if (controller.selection.some((s) => s.id === sheet.id))
					controller.refreshSelection();
				return;
			}
			const cam = camOf(sheet.cam);
			// While our own hand turns it, theirs waits: ours is sent last and wins.
			if (!orbit.remote(sheet.id, cam)) canvas.showSpace(sheet.id, cam, true);
		};
		// A sheet that is gone (erased here or elsewhere) ends its turning mode.
		board.onChange(() => {
			if (orbit.id && !board.get(orbit.id))
				queueMicrotask(() => {
					if (orbit.id && !board.get(orbit.id)) orbit.exit();
				});
		});
		// The red laser pointer: trails that fade, ours and other people's, drawn on the live layer.
		const lasers = new LaserTrails();
		const paintLasers = () => {
			laserRafId.current = 0;
			const lines = lasers.visible(performance.now());
			canvas.setLasers(lines);
			if (lines.length > 0)
				laserRafId.current = requestAnimationFrame(paintLasers);
		};
		const laserSeen = () => {
			if (!laserRafId.current)
				laserRafId.current = requestAnimationFrame(paintLasers);
		};
		laserBridge.current = (id, points, start) => {
			lasers.add(id, points, start, performance.now());
			laserSeen();
		};
		controller.onLaser = (p, start) => {
			laserBridge.current(authorId, [p], start);
			sync.laserMove(p[0], p[1], start);
		};
		let shownCursor = "";
		/** Whether the pointer rests on the turning handle (set as it moves). */
		let overTurn = false;
		setOverTurn.current = (v) => {
			overTurn = v;
		};
		/** Whether the pointer rests on the sheet of the plane in graph mode (R-126). */
		let overGraph = false;
		// A tablet's browser shows no cursor for a pen (or hides it while the pen writes), so the
		// board draws the tool's cursor under the tip itself, and the browser's is off (R-129).
		const tablet = !hasFinePointer();
		/** Where the drawn pen cursor is, in screen pixels; null while it is not shown. */
		let penAt: [number, number] | null = null;
		let penImage: CursorImage | null = null;
		const placePen = () => {
			if (penAt && penImage)
				penMark.style.transform = `translate(${penAt[0] - penImage.x}px, ${penAt[1] - penImage.y}px)`;
		};
		applyCursor.current = () => {
			const turning = controller.rotating || overTurn;
			if (penAt) {
				// A plane's graph is moved with the hand, as the board is.
				const img = penCursor(
					settings.tool,
					controller.panning || controller.graphDragging || overGraph,
					turning,
				);
				if (img !== penImage) {
					penImage = img;
					penMark.src = img.src;
					placePen();
				}
			}
			const want = penAt
				? "none"
				: controller.graphSnapped
					? "pointer"
					: controller.graphDragging
						? "grabbing"
						: overGraph
							? "grab"
							: toolCursor(settings.tool, controller.panning, turning);
			if (want === shownCursor) return;
			shownCursor = want;
			live.style.cursor = want;
		};
		applyCursor.current();
		/**
		 * Puts the drawn cursor under a pen on a tablet (`over` false: the pen left), and a mouse
		 * takes it away. Fingers leave it be: by the pen they are a palm (N-010).
		 */
		const trackPen = (e: PointerEvent, over = true) => {
			if (e.pointerType === "touch") return;
			const at: [number, number] | null =
				over && tablet && e.pointerType === "pen"
					? [e.clientX, e.clientY]
					: null;
			const wasShown = penAt !== null;
			penAt = at;
			if (wasShown !== (at !== null)) {
				penMark.hidden = at === null;
				applyCursor.current();
			}
			placePen();
		};
		controller.onTextRequest = ([x, y], area) => {
			setTextAt({ x, y, area });
			setDraft({
				id: "draft",
				authorId,
				color: settings.color,
				size: settings.size,
				z: 0,
				kind: "text",
				text: "Tekst",
				...(settings.opacity !== undefined && settings.opacity < 1
					? { opacity: settings.opacity }
					: {}),
				points: [[x, y, 0.5]],
			});
		};
		controller.onTextEdit = (el) => {
			controller.select(el.id); // its panel of tools is then next to it
			setEditingText(el);
		};
		controller.onBeforeSelect = () => {
			// Only the field of a text already on the board: blurring it commits what was typed.
			document
				.querySelector<HTMLTextAreaElement>("textarea.text-editor.solid")
				?.blur();
		};
		controller.onSelectionChange = () => {
			bump();
		};
		controller.onTasksMoved = bump; // their frames and numbers are HTML above the canvas
		let joinedTimer: ReturnType<typeof setTimeout> | undefined;
		controller.onTaskJoin = (id) => {
			setJoinedTask(id);
			clearTimeout(joinedTimer);
			joinedTimer = setTimeout(() => setJoinedTask(null), TASK_FLASH_MS);
		};
		// A right click (R-029): the menu, but only with a mouse; tablets have none (R-028).
		controller.onRightClick = (e) => {
			if (!hasFinePointer()) return;
			const onObject = controller.contextTarget(e.clientX, e.clientY);
			const at = viewport.toWorld(e.clientX, e.clientY);
			setMenu({ x: e.clientX, y: e.clientY, onObject, at });
		};

		// Where the user looks is kept on the server, so a reload puts them back there (R-048).
		let cancelled = false;
		const viewSaver = createViewSaver((view) => void saveView(boardId, view));
		let viewReady = false;
		let viewSettle: ReturnType<typeof setTimeout> | undefined;
		// What stands by the object is put away while the view moves, and comes back shortly after.
		const viewMoving = () => {
			viewMovingUntil.current = Date.now() + VIEW_SETTLE_MS;
			controller.hideFrame(); // the frame and handles go too, and come back with the menu
			clearTimeout(viewSettle);
			viewSettle = setTimeout(() => {
				controller.restoreFrame();
				bump();
			}, VIEW_SETTLE_MS);
		};
		// We moved the view ourselves: following ends, and whoever follows us gets the new view.
		const userMovedView = () => {
			const was = follow.following;
			follow.userMoved();
			if (was) refreshFollow();
			follow.viewChanged(viewport.worldRect(innerWidth, innerHeight));
		};
		const changed = (programmatic = false) => {
			if (!gliding) stopGlide(); // the view was moved some other way: the glide gives way
			viewMoving();
			canvas.moveView(); // the picture is moved, not painted; a sharp one follows when it stops
			setScale(viewport.scale);
			bump();
			if (programmatic) {
				// Following someone: the view is theirs, not ours to keep; but our followers get it.
				follow.viewChanged(viewport.worldRect(innerWidth, innerHeight));
			} else {
				userMovedView();
			}
			if (viewReady && !programmatic)
				viewSaver.schedule({
					x: viewport.x,
					y: viewport.y,
					scale: viewport.scale,
				});
		};
		void loadView(boardId).then((saved) => {
			if (cancelled) return;
			if (saved) {
				viewport.x = saved.x;
				viewport.y = saved.y;
				viewport.scale = saved.scale;
				viewSaver.known(saved);
			}
			viewReady = true;
			canvas.redraw(board.strokes);
			setScale(viewport.scale);
			bump();
		});
		const leaving = () => viewSaver.flush();
		addEventListener("pagehide", leaving);
		viewChanged.current = changed;
		// Zoom eases towards its target one frame at a time, so the percent runs on smoothly.
		const anim = { target: viewport.scale, sx: 0, sy: 0, raf: 0, last: 0 };
		const frame = (now: number) => {
			const dt = Math.min(now - anim.last, 100);
			anim.last = now;
			const next = stepZoom(viewport.scale, anim.target, dt);
			viewport.setScaleAt(anim.sx, anim.sy, next);
			changed();
			anim.raf = next === anim.target ? 0 : requestAnimationFrame(frame);
		};
		// Let go in motion, the view glides on and slows down, like IDROO (R-143).
		const inertia = new PanInertia();
		let glideRaf = 0;
		let glideLast = 0;
		let gliding = false;
		const stopGlide = () => {
			cancelAnimationFrame(glideRaf);
			glideRaf = 0;
			inertia.stop();
		};
		const glideFrame = (now: number) => {
			const d = inertia.step(now - glideLast);
			glideLast = now;
			glideRaf = 0;
			if (!d) return;
			viewport.panBy(d[0], d[1]);
			gliding = true;
			changed();
			gliding = false;
			glideRaf = requestAnimationFrame(glideFrame);
		};
		const glide = () => {
			if (!inertia.release(performance.now())) return;
			glideLast = performance.now();
			glideRaf = requestAnimationFrame(glideFrame);
		};
		// Fingers that pinched do not glide: only a pan with one finger does.
		let pinched = false;
		zoomAnim.current = {
			to: (scale, sx, sy) => {
				stopGlide();
				anim.target = clampScale(scale);
				anim.sx = sx;
				anim.sy = sy;
				if (!anim.raf) {
					anim.last = performance.now();
					anim.raf = requestAnimationFrame(frame);
				}
			},
			// While it runs, the next zoom builds on where it is going, not where it is.
			target: () => (anim.raf ? anim.target : viewport.scale),
		};
		const gestures = new TouchGestures(
			viewport,
			() => controller.busy,
			changed,
		);

		startPdf.current = async (file) => {
			if (controller.readOnly || pdfAbort.current) return; // one at a time
			const abort = new AbortController();
			pdfAbort.current = abort;
			setImageError("");
			setPdfNote("");
			setPdfJob({ done: 0, total: 0 });
			const batch = controller.addImageBatch();
			try {
				const { openPdf } = await import("./pdf/pdfjs");
				const result = await loadPdf(file, {
					open: openPdf,
					upload: (blob) => uploadImage(boardId, blob),
					place: batch.add,
					finish: batch.done,
					start: startPoint(viewport.worldRect(innerWidth, innerHeight)),
					progress: (done, total) => setPdfJob({ done, total }),
					signal: abort.signal,
				});
				setPdfNote(summarize(result));
			} catch (e) {
				setImageError(
					e instanceof Error ? e.message : "Nie udało się wczytać pliku PDF",
				);
			} finally {
				pdfAbort.current = null;
				setPdfJob(null);
				bump();
			}
		};

		insertImage.current = async (file, at) => {
			if (ctl.current?.readOnly) return;
			setImageError("");
			try {
				const { blob, w, h } = await prepareImage(file);
				const src = await uploadImage(boardId, blob);
				const size = defaultSize(
					w,
					h,
					viewport.worldRect(innerWidth, innerHeight),
				);
				const [x, y] = placeCentered(
					size,
					viewport.worldRect(innerWidth, innerHeight),
					at,
				);
				controller.addImage(src, {
					minX: x,
					minY: y,
					maxX: x + size.w,
					maxY: y + size.h,
				});
				settings.tool = "select"; // so it can be resized right away
				bump();
			} catch (e) {
				setImageError(
					e instanceof Error ? e.message : "Nie udało się dodać obrazu",
				);
			}
		};

		/** Copies a picture from another board onto this one and returns its new id. */
		const transferImage = async (
			from: string,
			src: string,
		): Promise<string> => {
			const res = await fetch(`/api/boards/${from}/images/${src}`);
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			return uploadImage(boardId, await res.blob());
		};
		pasteClip.current = async (clip, at) => {
			setImageError("");
			try {
				const elements = await rehomeImages(clip, boardId, transferImage);
				controller.pasteSource(elements, at);
				settings.tool = "select"; // the pasted elements are selected, ready to move
				bump();
			} catch (e) {
				setImageError(e instanceof Error ? e.message : "Nie udało się wkleić");
			}
		};
		pasteCopied.current = (at) => {
			if (controller.paste(at).length === 0) return;
			settings.tool = "select"; // the copies are selected, ready to move (R-127)
			bump();
		};
		/** Where the mouse or pen is over the board, on the screen; null once it has left it. */
		let pointer: { x: number; y: number } | null = null;
		/**
		 * Where a paste lands (R-127): under the pointer while it is over the board, otherwise in
		 * the middle of the view. Read at the paste, so a view moved since then still counts.
		 */
		const pasteAt = (): [number, number] =>
			pointer
				? viewport.toWorld(pointer.x, pointer.y)
				: viewport.toWorld(innerWidth / 2, innerHeight / 2);
		/** The text of the last copy made here, to know our own copy when it comes back. */
		let lastCopy = "";

		const resize = () => {
			canvas.resize();
			canvas.redraw(board.strokes);
		};
		resize();
		sync.connect();
		// A tablet that slept or changed its Wi-Fi may hold a dead connection: when the page is
		// looked at again it is checked (and replaced when silent) instead of showing a stale board.
		const alive = () => {
			if (document.visibilityState === "hidden") {
				sync.cursorHide(); // nobody is pointing from a page that was put away
				return;
			}
			sync.checkAlive();
			void versionWatch.check();
		};
		document.addEventListener("visibilitychange", alive);
		addEventListener("online", alive);
		addEventListener("pageshow", alive);

		/** Fingers that went down on the sheet in graph mode move its graph, not the board (R-126). */
		const graphTouches = new Map<number, [number, number]>();
		const moveGraph = (lifted = false) => {
			if (graphTouches.size > 0)
				controller.graphPoints([...graphTouches.values()], "touch");
			else {
				// A finger lifted where it pressed is a tap: it puts a point on a graph (R-162).
				controller.graphRelease(lifted);
				bump();
			}
		};
		/** A finger or the pen pressed, and the last short tap: a second tap close by is a double tap. */
		let tapDown: { id: number; x: number; y: number; t: number } | null = null;
		let lastTap: { x: number; y: number; t: number } | null = null;
		/** A double tap with a finger or the pen on a plane puts it in graph mode (R-126). */
		const tapped = (e: PointerEvent) => {
			const d = tapDown;
			tapDown = null;
			if (
				!d ||
				d.id !== e.pointerId ||
				e.timeStamp - d.t > TAP_MS ||
				Math.hypot(e.clientX - d.x, e.clientY - d.y) > TAP_SLOP
			)
				return;
			if (figure.active) {
				figure.fingerTap(e);
				return;
			}
			const prev = lastTap;
			lastTap = { x: e.clientX, y: e.clientY, t: e.timeStamp };
			if (
				!prev ||
				e.timeStamp - prev.t > DOUBLE_TAP_MS ||
				Math.hypot(e.clientX - prev.x, e.clientY - prev.y) > DOUBLE_TAP_SLOP
			)
				return;
			lastTap = null;
			if (
				settings.tool === "select" &&
				(controller.enterGraphAt(e.clientX, e.clientY) ||
					enterFigure(e.clientX, e.clientY))
			)
				bump();
		};
		const down = (e: PointerEvent) => {
			penDown = true;
			if (e.pointerType !== "mouse")
				tapDown = {
					id: e.pointerId,
					x: e.clientX,
					y: e.clientY,
					t: e.timeStamp,
				};
			trackPen(e);
			stopGlide(); // a press anywhere catches the gliding view
			if (e.pointerType === "pen") gestures.penSeen();
			// On a sheet being turned a handle changes its shape (R-134), the pen draws constructions
			// (R-133), the rest turns it (R-132).
			if (reshape.down(e) || build.down(e)) {
				if (e.pointerType !== "touch") live.setPointerCapture(e.pointerId);
				return;
			}
			// The turning mode takes every pointer on its sheet, a finger as well as a pen (R-132).
			if (orbit.down(e)) {
				if (e.pointerType !== "touch") live.setPointerCapture(e.pointerId);
				return;
			}
			// On a figure being drawn on, the pen and the mouse construct (R-158).
			if (figure.down(e)) {
				if (e.pointerType !== "touch") live.setPointerCapture(e.pointerId);
				return;
			}
			orbit.noteDown(e);
			if (e.pointerType === "touch") {
				// In graph mode a finger on the sheet, and every finger after it, moves the graph.
				if (
					graphTouches.size > 0 ||
					(!gestures.active &&
						gestures.fingerAllowed &&
						controller.overGraph(e.clientX, e.clientY))
				) {
					graphTouches.set(e.pointerId, [e.clientX, e.clientY]);
					moveGraph();
					return;
				}
				if (gestures.fingers === 0) {
					pinched = false;
					inertia.reset();
				}
				gestures.down(e);
				if (gestures.fingers > 1) pinched = true;
				return;
			}
			live.setPointerCapture(e.pointerId);
			controller.pointerDown(e);
			if (controller.panning) inertia.reset();
			applyCursor.current();
		};
		const move = (e: PointerEvent) => {
			trackPen(e);
			if (e.pointerType === "pen") gestures.penSeen(); // also while it hovers
			if (reshape.move(e) || build.move(e)) return;
			if (orbit.move(e) || figure.move(e)) return;
			if (e.pointerType === "touch") {
				if (graphTouches.has(e.pointerId)) {
					graphTouches.set(e.pointerId, [e.clientX, e.clientY]);
					moveGraph();
					return;
				}
				gestures.move(e);
				if (gestures.active && gestures.fingers === 1)
					inertia.track(e.clientX, e.clientY, performance.now());
				return;
			}
			// Mouse and pen are shared as a cursor, also while hovering without pressing.
			const [x, y] = viewport.toWorld(e.clientX, e.clientY);
			pointer = { x: e.clientX, y: e.clientY };
			sync.cursorMove(x, y);
			controller.pointerMove(e);
			controller.pointerHover(e); // at rest in the select tool: what a click would grab (R-112)
			if (controller.panning) {
				// The hand, the right and the middle button. The cursors of others and the text field are
				// HTML above the canvas, so they need a render at every step to stay on the content.
				viewMoving();
				bump();
				userMovedView();
				inertia.track(e.clientX, e.clientY, performance.now());
			}
			setOverTurn.current(controller.overRotate(e.clientX, e.clientY));
			overGraph = controller.overGraph(e.clientX, e.clientY);
			applyCursor.current(); // a safety net: whichever way the tool changed, it shows
		};
		const leave = (e: PointerEvent) => {
			trackPen(e, false);
			if (e.pointerType !== "touch") {
				pointer = null;
				// A pen also "leaves" every time it is lifted, so only a mouse takes its cursor along.
				if (e.pointerType === "mouse") sync.cursorHide();
				controller.clearHover(); // the cursor left the board: no hover left hanging (R-112)
			}
		};
		const up = (e: PointerEvent) => {
			penDown = false;
			if (e.pointerType === "pen") gestures.penSeen();
			if (reshape.up(e) || build.up(e)) return;
			if (orbit.up(e) || figure.up(e)) return;
			// A double tap on a 3D sheet begins turning it: with a finger in any tool, with a mouse or
			// a pen in Zaznacz (in the others they draw).
			const twice = orbit.noteUp(e, () =>
				e.pointerType === "touch" || settings.tool === "select"
					? controller.spaceAt(e.clientX, e.clientY)
					: null,
			);
			if (twice) turnSpace.current(twice);
			if (e.pointerType === "touch") {
				const graph = graphTouches.delete(e.pointerId);
				if (graph) moveGraph(true);
				else {
					const wasPanning = gestures.active;
					gestures.up(e);
					if (wasPanning && gestures.fingers === 0 && !pinched) glide();
				}
				tapped(e);
				return;
			}
			const panned =
				controller.panning && e.pointerId === controller.activePointer;
			controller.pointerUp(e);
			if (panned) glide();
			if (e.pointerType === "pen") tapped(e);
			applyCursor.current();
		};
		const cancel = (e: PointerEvent) => {
			penDown = false;
			tapDown = null;
			trackPen(e, false);
			if (reshape.cancel(e) || build.cancel(e)) return;
			if (orbit.cancel(e) || figure.cancel(e)) return;
			if (e.pointerType === "touch") {
				if (graphTouches.delete(e.pointerId)) return moveGraph();
				return gestures.cancel(e);
			}
			controller.pointerCancel(e);
			applyCursor.current();
		};
		const wheel = (e: WheelEvent) => {
			e.preventDefault(); // otherwise Ctrl + wheel (and trackpad pinch) zooms the whole page
			const k = e.deltaMode === 1 ? LINE_HEIGHT_PX : 1;
			// Over a sheet being turned, the wheel zooms its scene, not the board (R-132).
			if (
				!e.shiftKey &&
				orbit.wheel(e.clientX, e.clientY, e.deltaY * k, e.ctrlKey)
			)
				return;
			if (e.shiftKey && !e.ctrlKey && !e.metaKey) {
				// Shift moves the board, like the hand tool; the plain wheel zooms.
				viewport.panBy(-e.deltaX * k, -e.deltaY * k);
				changed();
				return;
			}
			// In graph mode the wheel over the sheet zooms the graph, not the board (R-126).
			if (
				controller.zoomGraph(
					e.clientX,
					e.clientY,
					wheelZoomFactor(e.deltaY, e.deltaMode),
				)
			)
				return;
			zoomAnim.current.to(
				zoomAnim.current.target() * wheelZoomFactor(e.deltaY, e.deltaMode),
				e.clientX,
				e.clientY,
			);
		};
		const prevent = (e: Event) => e.preventDefault();
		// A middle-button press would start the browser's autoscroll instead of panning the board.
		const dblclick = (e: MouseEvent) => {
			if (settings.tool !== "select" || figure.active) return;
			// A text is edited; a plane shows its graph to be moved around (R-126); a figure takes
			// points and segments (R-158).
			if (
				!controller.editTextAt(e.clientX, e.clientY) &&
				(controller.enterGraphAt(e.clientX, e.clientY) ||
					enterFigure(e.clientX, e.clientY))
			)
				bump();
		};
		const middle = (e: MouseEvent) => {
			if (e.button === 1) e.preventDefault();
		};
		const typing = (e: Event) =>
			["TEXTAREA", "INPUT"].includes(
				(e.target as HTMLElement | null)?.tagName ?? "",
			);
		const pasteNow = (e: ClipboardEvent) => {
			const at = pasteAt();
			const item = Array.from(e.clipboardData?.items ?? []).find((i) =>
				i.type.startsWith("image/"),
			);
			const file = item?.getAsFile();
			if (file) {
				e.preventDefault();
				insertImage.current(file, at);
				return;
			}
			// Elements copied on a board, on this one or another, travel as JSON text (R-035).
			const text = e.clipboardData?.getData("text/plain") ?? "";
			// Our own copy, still on the clipboard: paste it from memory. Reading it back means
			// checking every point of it, which takes seconds for a big selection.
			if (text !== "" && text === lastCopy && controller.hasClipboard) {
				e.preventDefault();
				pasteCopied.current(at);
				return;
			}
			const clip = parseClipboard(text);
			if (clip) {
				e.preventDefault();
				pasteClip.current(clip, at);
				return;
			}
			// Nothing of ours in the system clipboard: paste what was copied on this board.
			if (controller.hasClipboard) {
				e.preventDefault();
				pasteCopied.current(at);
			}
		};
		const paste = (e: ClipboardEvent) => {
			if (typing(e)) return;
			if (pasteBusy()) {
				e.preventDefault(); // one at a time: this one is ignored
				return;
			}
			pasteNow(e);
			pasteDone();
		};
		/** Puts the selection on the system clipboard as JSON; false if nothing is selected. */
		const copyToEvent = (e: ClipboardEvent): boolean => {
			if (typing(e) || !controller.copySelected()) return false;
			lastCopy = serializeSelection(controller.copied, boardId);
			e.clipboardData?.setData("text/plain", lastCopy);
			e.preventDefault();
			return true;
		};
		const copy = (e: ClipboardEvent) => void copyToEvent(e);
		const cut = (e: ClipboardEvent) => {
			if (copyToEvent(e)) controller.deleteSelected();
		};
		const dragover = (e: DragEvent) => e.preventDefault(); // allow dropping files here
		const drop = (e: DragEvent) => {
			const dropped = Array.from(e.dataTransfer?.files ?? []);
			const files = dropped.filter((f) => f.type.startsWith("image/"));
			const pdf = dropped.find(
				(f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name),
			);
			if (files.length === 0 && !pdf) return;
			e.preventDefault();
			for (const f of files) insertImage.current(f);
			if (pdf) startPdf.current(pdf);
		};
		const key = (e: KeyboardEvent) => {
			if (typing(e)) return; // typing, not undoing the board
			if (e.key === "Escape" && controller.graphId) {
				controller.exitGraph(); // the plane keeps its frame again (R-126)
				e.preventDefault();
				return;
			}
			if (!e.ctrlKey && !e.metaKey && !e.altKey && figure.key(e.key)) {
				e.preventDefault();
				return;
			}
			// The keys of the turning mode: Esc, the arrows, 1 2 3 0, P, + and − (R-132).
			if (orbit.active && !e.ctrlKey && !e.metaKey && !e.altKey) {
				if (build.key(e.key) || orbit.key(e.key)) {
					e.preventDefault();
					return;
				}
			}
			if (
				!e.repeat &&
				applyToolShortcut(e, settings, () => controller.select(null))
			) {
				orbit.exit(); // a change of tool ends the turning mode
				figure.exit();
				if (settings.tool !== "select") controller.clearHover();
				e.preventDefault();
				bump();
				return;
			}
			if (
				(e.key === "Delete" || e.key === "Backspace") &&
				controller.deleteSelected()
			) {
				e.preventDefault();
				return;
			}
			// 1 to 3 pick a quick colour and 4 the extra one (R-079, R-131): the selection takes it
			// when there is one, otherwise the next drawing does.
			const isHl = settings.tool === "highlighter";
			const quick = isHl ? HIGHLIGHTER_QUICK_COLORS : QUICK_COLORS;
			const slot = isHl ? "highlighter" : "pen";
			const colour = e.repeat
				? null
				: colorForKey(e, quick, getExtraColor(slot));
			if (colour) {
				if (controller.selection.length > 0) {
					controller.setProps({ color: colour });
				} else {
					if (!quick.includes(colour)) setExtraColor(colour, slot);
					if (
						![
							"pen",
							"highlighter",
							"line",
							"shape",
							"text",
							"plane",
							"space",
						].includes(settings.tool)
					)
						switchTool(settings, "pen");
					// After the switch, so the colour chosen wins over the one the pen had (R-097).
					settings.color = colour;
					rememberColor(settings.tool, colour);
				}
				e.preventDefault();
				bump();
				return;
			}
			const ctrlKey = e.ctrlKey || e.metaKey;
			// A held Ctrl+V repeats the key: only the first press pastes.
			if (ctrlKey && e.key.toLowerCase() === "v" && e.repeat) {
				e.preventDefault();
				return;
			}
			// Ctrl+C and Ctrl+V are left to the browser: its copy and paste events fill and read the
			// system clipboard (R-035); preventing the key here would swallow the copy event.
			if (ctrlKey && e.key.toLowerCase() === "d") {
				// One at a time, like a paste: a held key or a quick repeat is ignored.
				if (e.repeat || pasteBusy()) {
					e.preventDefault();
					return;
				}
				if (controller.duplicateSelected()) {
					pasteDone();
					e.preventDefault();
					return;
				}
			}
			const action = historyAction(e);
			if (!action) return;
			e.preventDefault();
			if (action === "redo") controller.redo();
			else controller.undo();
		};
		const gestureEvents = ["gesturestart", "gesturechange", "contextmenu"];

		addEventListener("resize", resize);
		addEventListener("resize", startFollowLoop);
		addEventListener("keydown", key);
		addEventListener("paste", paste);
		addEventListener("copy", copy);
		addEventListener("cut", cut);
		live.addEventListener("dragover", dragover);
		live.addEventListener("drop", drop);
		live.addEventListener("pointerdown", down);
		live.addEventListener("pointermove", move);
		live.addEventListener("pointerup", up);
		live.addEventListener("pointercancel", cancel);
		live.addEventListener("pointerleave", leave);
		live.addEventListener("wheel", wheel, { passive: false });
		live.addEventListener("dblclick", dblclick);
		live.addEventListener("mousedown", middle);
		// Block Safari gestures and the context menu over the board.
		for (const ev of gestureEvents) document.addEventListener(ev, prevent);
		document.addEventListener("touchmove", prevent, { passive: false });

		return () => {
			controller.clearHover();
			setFontReadyHandler(null);
			cancelAnimationFrame(anim.raf);
			cancelAnimationFrame(followRaf);
			clearTimeout(noticeTimer);
			clearTimeout(joinedTimer);
			remote.cancel();
			cancelAnimationFrame(laserRafId.current);
			sync.close();
			document.removeEventListener("visibilitychange", alive);
			removeEventListener("online", alive);
			removeEventListener("pageshow", alive);
			removeEventListener("resize", resize);
			removeEventListener("resize", startFollowLoop);
			cancelled = true;
			viewSaver.flush();
			stopGlide();
			removeEventListener("pagehide", leaving);
			removeEventListener("keydown", key);
			removeEventListener("paste", paste);
			removeEventListener("copy", copy);
			removeEventListener("cut", cut);
			live.removeEventListener("dragover", dragover);
			live.removeEventListener("drop", drop);
			live.removeEventListener("pointerdown", down);
			live.removeEventListener("pointermove", move);
			live.removeEventListener("pointerup", up);
			live.removeEventListener("pointercancel", cancel);
			live.removeEventListener("pointerleave", leave);
			live.removeEventListener("wheel", wheel);
			live.removeEventListener("dblclick", dblclick);
			live.removeEventListener("mousedown", middle);
			for (const ev of gestureEvents) document.removeEventListener(ev, prevent);
			document.removeEventListener("touchmove", prevent);
		};
	}, [settings, viewport, boardId, authorId, name, connect]);

	// The grid is drawn on its own background canvas (R-032, ADR 0037): tell it the kind and the theme's colour.
	useEffect(() => {
		const canvas = rendererRef.current;
		if (!canvas) return;
		canvas.background = background;
		canvas.theme = theme;
		canvas.black = look === "black";
		canvas.gridColor =
			getComputedStyle(document.documentElement)
				.getPropertyValue("--grid")
				.trim() || canvas.gridColor;
		canvas.gridClusterColor =
			getComputedStyle(document.documentElement)
				.getPropertyValue("--grid-strong")
				.trim() || canvas.gridClusterColor;
		// The hover outline is the brand accent of the theme: #5b5bf0 light, #8f8fff dark (R-112).
		canvas.hoverColor =
			getComputedStyle(document.documentElement)
				.getPropertyValue("--accent")
				.trim() || canvas.hoverColor;
		canvas.refresh();
	}, [background, theme, look]);

	// Whatever changed the tool (a key, the toolbar, adding an image), the cursor follows.
	useEffect(() => applyCursor.current());

	// The hover (R-112) belongs to the select tool only: clear it when leaving select,
	// never after switching into select (a delayed effect would wipe an immediate move).
	const toolSeen = useRef(settings.tool);
	useEffect(() => {
		if (toolSeen.current === settings.tool) return;
		toolSeen.current = settings.tool;
		if (settings.tool !== "select") {
			ctl.current?.clearHover();
			ctl.current?.exitGraph(); // graph mode belongs to the select tool (R-126)
			figureRef.current?.exit();
		}
	});

	// The ink colours depend on the theme (black and white swap in dark mode), pictures on the look.
	useEffect(() => {
		if (look) viewChanged.current(true);
	}, [look]);

	// Expired cursors vanish even if nothing else happens on the board.
	useEffect(() => {
		const timer = setInterval(() => bump(), 5000);
		return () => clearInterval(timer);
	}, []);

	// The buttons zoom around the centre of the screen.
	const zoomTo = (next: (current: number) => number) =>
		zoomAnim.current.to(
			next(zoomAnim.current.target()),
			innerWidth / 2,
			innerHeight / 2,
		);

	const canReadClipboard =
		typeof navigator !== "undefined" &&
		window.isSecureContext === true &&
		!!navigator.clipboard?.read;
	/**
	 * Pastes from the system clipboard (R-035): a picture, or elements copied on a board as JSON,
	 * here or elsewhere; failing that, what was last copied on this board. It is centred on `at`,
	 * the point right-clicked, or in the middle of the view (R-127).
	 */
	const pasteFromClipboard = async (at?: [number, number]) => {
		if (pasteBusy()) return;
		pasteDone();
		setImageError("");
		const where = at ?? viewport.toWorld(innerWidth / 2, innerHeight / 2);
		const internal = () => {
			if (!ctl.current?.hasClipboard) return false;
			pasteCopied.current(where);
			return true;
		};
		try {
			for (const item of await navigator.clipboard.read()) {
				const type = item.types.find((t) => t.startsWith("image/"));
				if (type) return insertImage.current(await item.getType(type), where);
				if (item.types.includes("text/plain")) {
					const text = await (await item.getType("text/plain")).text();
					const clip = parseClipboard(text);
					if (clip) return pasteClip.current(clip, where);
				}
			}
			if (!internal())
				setImageError("W schowku nie ma obrazu ani elementów tablicy");
		} catch {
			if (!internal()) setImageError("Nie można odczytać schowka (brak zgody)");
		}
	};

	/** Opens the system file picker (used by the menu, which has no input of its own). */
	const pickImage = () => {
		const input = document.createElement("input");
		input.type = "file";
		input.accept = "image/*";
		input.onchange = () => {
			for (const file of Array.from(input.files ?? []))
				insertImage.current(file);
		};
		input.click();
	};

	// The tool we had before the right was taken away, put back when it is given again.
	const toolBeforeReadOnly = useRef<Settings["tool"] | null>(null);
	useEffect(() => {
		const c = ctl.current;
		if (!c) return;
		c.readOnly = readOnly;
		if (readOnly) {
			orbitRef.current?.exit();
			figureRef.current?.exit();
			c.clearHover();
			c.select(null);
			toolBeforeReadOnly.current ??= settings.tool;
			settings.tool = "pan";
			applyCursor.current();
		} else if (toolBeforeReadOnly.current) {
			settings.tool = toolBeforeReadOnly.current;
			toolBeforeReadOnly.current = null;
			applyCursor.current();
		}
	}, [readOnly, settings]);

	const menuItems = (): MenuItem[] => {
		const ctrl = ctl.current;
		if (!menu || !ctrl) return [];
		const paste: MenuItem = {
			label: "Wklej",
			icon: "paste",
			disabled: !ctrl.hasClipboard && !canReadClipboard,
			onSelect: () =>
				canReadClipboard
					? pasteFromClipboard(menu.at)
					: pasteCopied.current(menu.at),
		};
		if (!menu.onObject) {
			return [
				paste,
				{
					label: "Wstaw obraz z pliku",
					icon: "image",
					onSelect: pickImage,
				},
			];
		}
		return [
			{
				label: "Kopiuj",
				icon: "copy",
				onSelect: () => {
					if (!ctrl.copySelected()) return;
					// Also to the system clipboard, so it can be pasted on another board.
					navigator.clipboard
						?.writeText(serializeSelection(ctrl.copied, boardId))
						.catch(() => {});
				},
			},
			paste,
			{
				label: "Duplikuj",
				icon: "duplicate",
				onSelect: () => ctrl.duplicateSelected(),
			},
			{
				label: "Na wierzch",
				icon: "front",
				onSelect: () => ctrl.bringToFront(),
			},
			{ label: "Na spód", icon: "back", onSelect: () => ctrl.sendToBack() },
			{ label: "Usuń", icon: "trash", onSelect: () => ctrl.deleteSelected() },
		];
	};

	/** A rectangle of board units as one of screen pixels. */
	const onScreen = (b: Rect): Rect => {
		const [minX, minY] = viewport.toScreen(b.minX, b.minY);
		const [maxX, maxY] = viewport.toScreen(b.maxX, b.maxY);
		return { minX, minY, maxX, maxY };
	};
	// The panel of tools is attached to what is being edited: the text being typed (its look is
	// the draft), or else the selection; it steps aside while the pointer is down (R-042).
	const typing = textAt !== null && draft !== null;
	const draftBox: Rect | null =
		textAt && draft
			? (() => {
					const [x, y] = viewport.toScreen(textAt.x, textAt.y);
					const w = textAt.area ? textAt.area.w * viewport.scale : 240;
					const h = Math.max(
						textAt.area ? textAt.area.h * viewport.scale : 0,
						fontSizeOf(draft) * viewport.scale * 1.6,
					);
					return { minX: x, minY: y, maxX: x + w, maxY: y + h };
				})()
			: null;
	const selectionBox = ctl.current?.selectionBounds();
	/** The text being edited as it is on the board now, so the panel's changes show in the field. */
	const liveText = editingText
		? ctl.current?.selection.find((s) => s.id === editingText.id)
		: undefined;
	const selectionKey = (ctl.current?.selection ?? [])
		.map((s) => s.id)
		.join(",");
	// While a text is typed or edited its toolbar is over the field, in place of the panel (R-101).
	const panelElements =
		typing || editingText
			? []
			: ctl.current?.busy || Date.now() < viewMovingUntil.current
				? []
				: (ctl.current?.styled ?? []); // not the writing taken along (R-163)
	const panelAnchor =
		typing || editingText
			? (editorRect ?? draftBox)
			: selectionBox
				? onScreen(selectionBox)
				: null;
	/** The one element selected, if one (the 3D sheet's menu turns it, R-132). */
	const lone =
		panelElements.length === 1 && !readOnly ? panelElements[0] : undefined;
	/** The strip under a 3D sheet being turned: where (the middle of its lower edge) and its state. */
	const strip = (() => {
		const o = orbitRef.current;
		const el = o?.id ? boardRef.current?.get(o.id) : undefined;
		if (!o || !el) return null;
		const pts = elementCorners(el).map(([x, y]) => viewport.toScreen(x, y));
		return {
			at: {
				x: pts.reduce((s, p) => s + p[0], 0) / pts.length,
				y: Math.max(...pts.map((p) => p[1])),
			},
			persp: o.cam.persp === true,
			build: {
				tool: buildRef.current?.tool ?? null,
				color: buildRef.current?.color ?? "",
				values: buildRef.current?.values ?? false,
				finger: buildRef.current?.fingerDraws ?? false,
				hint: buildRef.current?.hint() ?? { text: "", warn: false },
			},
			shape: {
				on: reshapeRef.current?.on ?? false,
				regular: reshapeRef.current?.isRegular() ?? true,
				canFree: reshapeRef.current?.canFree() ?? false,
				edited: reshapeRef.current?.edited() ?? false,
				hint: reshapeRef.current?.hint().text ?? "",
			},
		};
	})();
	/** The bar of a figure being drawn on: where the figure is, and the mode (R-158). */
	const figureBar = (() => {
		const f = figureRef.current;
		const el = f?.id ? boardRef.current?.get(f.id) : undefined;
		if (!f || !el) return null;
		const pts = elementCorners(el).map(([x, y]) => viewport.toScreen(x, y));
		const ys = pts.map((p) => p[1]);
		// The letters stand outside the figure.
		const room = 30 * viewport.scale;
		return {
			f,
			at: {
				x: pts.reduce((s, p) => s + p[0], 0) / pts.length,
				top: Math.min(...ys) - room,
				bottom: Math.max(...ys) + room,
			},
		};
	})();
	/** A change in the panel: to the text being typed, or to the selection. */
	const changeStyle = (patch: StylePatch, preview: boolean) => {
		if (typing) {
			setDraft(applyStyle(draft as Stroke, patch));
		} else if (preview) {
			ctl.current?.previewStyle(patch);
		} else {
			ctl.current?.setProps(patch);
		}
		bump();
		// The text keeps being edited while the panel is used.
		if (typing || editingText)
			document
				.querySelector<HTMLTextAreaElement>("textarea.text-editor")
				?.focus();
	};

	/** What the toolbar over a text changes about it: font, size and colour (R-101). */
	const formatOf = (st: Stroke): TextFormat => ({
		font: fontKeyOf(st.font),
		size: fontSizeOf(st),
		color: st.color,
		colors: COLORS,
		display: (c) => displayColor(c, currentTheme()),
		onFont: (font) => changeStyle({ font }, false),
		onSize: (fontSize) => changeStyle({ fontSize }, false),
		onColor: (color) => changeStyle({ color }, false),
	});

	// What a recording of this lesson takes from the board (R-113): its state when the sound begins,
	// and, until it ends, every event of the sync client and the view we look at, about 20 times a
	// second (the log keeps only the changes).
	const recordingSource: RecordingSource = {
		snapshot: () => ({
			strokes: boardRef.current?.strokes ?? [],
			background,
			view: viewport.worldRect(innerWidth, innerHeight),
			win: { w: innerWidth, h: innerHeight },
		}),
		attach: (log) => {
			syncRef.current?.setTap((m, outgoing) => log.message(m, outgoing));
			const look = () =>
				log.view(viewport.worldRect(innerWidth, innerHeight), {
					w: innerWidth,
					h: innerHeight,
				});
			look();
			const timer = setInterval(look, 50);
			return () => {
				clearInterval(timer);
				syncRef.current?.setTap(null);
			};
		},
	};

	return (
		<>
			<div class="board-bg" data-background={background} />
			<canvas id="bg" ref={bgRef} />
			<BrandLink />
			<canvas id="cards" ref={cardsRef} />
			<canvas id="board" ref={committedRef} />
			<canvas id="live" ref={liveRef} />
			{loading && <BoardLoader state={loading} />}
			{editingText && (
				<MarkdownTextEditor
					key={editingText.id}
					x={
						viewport.toScreen(
							editingText.points[0][0],
							editingText.points[0][1],
						)[0]
					}
					y={
						viewport.toScreen(
							editingText.points[0][0],
							editingText.points[0][1],
						)[1]
					}
					fontSize={fontSizeOf(liveText ?? editingText) * viewport.scale}
					color={displayColor((liveText ?? editingText).color, currentTheme())}
					font={fontKeyOf((liveText ?? editingText).font)}
					format={formatOf(liveText ?? editingText)}
					onWidth={(px, final) =>
						changeStyle({ width: px / viewport.scale }, !final)
					}
					onResize={bump}
					width={
						(liveText ?? editingText).width === undefined
							? undefined
							: ((liveText ?? editingText).width as number) * viewport.scale
					}
					initialText={editingText.text ?? ""}
					onCommit={(text) => {
						ctl.current?.commitText(editingText.id, text);
						setEditingText(null);
					}}
					onCancel={() => setEditingText(null)}
				/>
			)}
			<PropertiesPanel
				elements={figureRef.current?.active ? [] : panelElements}
				colors={COLORS}
				anchor={panelAnchor}
				onClose={typing ? undefined : () => setMenuOpenFor(null)}
				collapsed={!typing && !editingText && menuOpenFor !== selectionKey}
				onExpand={() => setMenuOpenFor(selectionKey)}
				display={(c) => displayColor(c, currentTheme())}
				onPreview={(patch) => changeStyle(patch, true)}
				onChange={(patch) => changeStyle(patch, false)}
				onMarks={
					lone && !readOnly && figureOf(lone)
						? () => drawOnFigure.current(lone.id)
						: undefined
				}
				onTurn={
					lone?.kind === "space" && orbitRef.current?.id !== lone.id
						? () => turnSpace.current(lone.id)
						: undefined
				}
				onPoints={
					lone?.kind === "plane"
						? () => {
								if (!ctl.current?.enterGraph(lone.id)) return;
								setMenuOpenFor(null); // the menu would cover the graph
								bump();
							}
						: undefined
				}
				onReshape={
					lone?.kind === "space" && !reshapeRef.current?.on
						? () => {
								if (orbitRef.current?.id !== lone.id)
									turnSpace.current(lone.id);
								buildRef.current?.setTool(null);
								reshapeRef.current?.setOn(true);
								bump();
							}
						: undefined
				}
				onPersp={
					lone?.kind === "space"
						? (on) => {
								orbitRef.current?.setPerspOf(lone.id, on);
								bump();
							}
						: undefined
				}
			/>
			{figureBar &&
				(({ f, at }: NonNullable<typeof figureBar>) => (
					<FigureStrip
						at={at}
						tool={f.tool}
						color={f.color}
						tools={f.tools}
						hint={f.hint}
						measures={f.measures}
						onMeasures={() => f.toggleMeasures()}
						onDouble={() => f.toggleDouble()}
						selected={f.selected}
						finger={
							hasFinePointer()
								? undefined
								: {
										on: f.fingerDraws,
										set: (on) => {
											f.fingerDraws = on;
											bump();
										},
									}
						}
						onLabels={() => f.labels()}
						onTool={(t) => f.setTool(t)}
						onColor={(c) => f.setColor(c)}
						onRename={(t) => f.rename(t)}
						onDash={() => f.toggleDash()}
						onRemove={() => f.remove()}
						onDone={() => f.exit()}
					/>
				))(figureBar)}
			{strip && (
				<SpaceStrip
					at={strip.at}
					persp={strip.persp}
					onView={(v) =>
						orbitRef.current?.goTo(
							v === "iso" ? { ...VIEWS.iso, zoom: 1 } : VIEWS[v],
						)
					}
					onPersp={() => {
						orbitRef.current?.setPersp(!strip.persp);
						bump();
					}}
					onDone={() => orbitRef.current?.exit()}
					build={strip.build}
					onBuild={(c) => {
						const b = buildRef.current;
						if (!b) return;
						if ("tool" in c) {
							if (c.tool) reshapeRef.current?.setOn(false);
							b.setTool(c.tool);
						} else if ("color" in c) b.color = c.color;
						else if ("values" in c) {
							b.values = c.values;
							rendererRef.current?.setSpaceValues(c.values);
						} else if ("finger" in c) b.fingerDraws = c.finger;
						else b.template(c.template);
						bump();
					}}
					shape={strip.shape}
					onShape={(c) => {
						const r = reshapeRef.current;
						if (!r) return;
						if ("on" in c) {
							if (c.on) buildRef.current?.setTool(null);
							r.setOn(c.on);
						} else if ("regular" in c) r.setRegular(c.regular);
						else r.restore();
						bump();
					}}
				/>
			)}
			{textAt && (
				<MarkdownTextEditor
					key={`${textAt.x},${textAt.y}`}
					x={viewport.toScreen(textAt.x, textAt.y)[0]}
					y={viewport.toScreen(textAt.x, textAt.y)[1]}
					fontSize={
						(draft ? fontSizeOf(draft) : fontSizeFor(settings.size)) *
						viewport.scale
					}
					color={displayColor(draft?.color ?? settings.color, theme)}
					font={fontKeyOf(draft?.font)}
					format={draft ? formatOf(draft) : undefined}
					onWidth={(px) =>
						setTextAt({
							...textAt,
							area: { w: px / viewport.scale, h: textAt.area?.h ?? 0 },
						})
					}
					onResize={bump}
					width={textAt.area ? textAt.area.w * viewport.scale : undefined}
					minHeight={textAt.area ? textAt.area.h * viewport.scale : undefined}
					onCommit={(text) => {
						ctl.current?.addText(text, textAt.x, textAt.y, textAt.area?.w, {
							color: draft?.color,
							size: draft?.size,
							fontSize: draft?.fontSize,
							font: draft?.font,
							opacity: draft?.opacity,
						});
						setTextAt(null);
						setDraft(null);
					}}
					onCancel={() => {
						setTextAt(null);
						setDraft(null);
					}}
				/>
			)}
			<Cursors
				cursors={syncRef.current?.cursors() ?? []}
				viewport={viewport}
				colors={colors}
			/>
			<TaskMarks
				tasks={ctl.current?.tasks() ?? []}
				viewport={viewport}
				selected={new Set((ctl.current?.selection ?? []).map((s) => s.id))}
				flash={joinedTask}
				active={settings.tool === "select" && !readOnly}
				onPick={(id) => ctl.current?.selectTask(id)}
			/>
			{!readOnly && !strip && panelElements.length > 0 && ctl.current && (
				<TaskBar
					actions={ctl.current.taskActions()}
					onCreate={() => ctl.current?.newTask()}
					onAdd={() => ctl.current?.addToTask()}
					onRelease={() => ctl.current?.leaveTask()}
					onPrompt={(on) => ctl.current?.setPrompt(on)}
					onCard={(card) => ctl.current?.setCard(card)}
					onOnlyObject={
						ctl.current.hasAnnotations
							? () => ctl.current?.onlyObject()
							: undefined
					}
				/>
			)}
			<img
				class="pen-cursor"
				ref={penMarkRef}
				alt=""
				aria-hidden="true"
				hidden
			/>
			<div
				class={`topbar${toolbarLayout === "full" ? "" : ` ${toolbarLayout}`}${
					// On a tablet the buttons make an L round the mark: the extra ones in the arm the
					// tool bar leaves free (R-110).
					tablet ? (toolbarLayout === "rail" ? " l-row" : " l-column") : ""
				}`}
			>
				<BoardTitle
					name={title}
					folded={phone || tablet}
					editable={!!onRename}
					onRename={async (n) => {
						await onRename?.(n);
						setTitle(n);
					}}
				/>
				{readOnly ? (
					<div class="toolbar-note" role="status">
						Nie możesz rysować na tej tablicy
					</div>
				) : (
					<Toolbar
						settings={settings}
						onToolChange={() => {
							orbitRef.current?.exit(); // a change of tool ends the turning mode
							figureRef.current?.exit();
							// Choosing a drawing tool lets go of the selection, so colour and width are back.
							if (dropsSelection(settings.tool)) ctl.current?.select(null);
							if (settings.tool !== "select") ctl.current?.clearHover();
							applyCursor.current();
							bump(); // the numbers of the tasks can be pressed in the select tool only
						}}
						hasSelection={(ctl.current?.selection.length ?? 0) > 0}
						images={{
							fine: hasFinePointer(),
							hasSelection: (ctl.current?.selection.length ?? 0) > 0,
							canPaste: canReadClipboard,
							onFile: (file) => insertImage.current(file),
							onPdf: (file) => startPdf.current(file),
							onPaste: () => pasteFromClipboard(),
							onDelete: () => ctl.current?.deleteSelected(),
						}}
						onUndo={() => ctl.current?.undo()}
						onRedo={() => ctl.current?.redo()}
					/>
				)}
				{/* The people and the buttons wrap to a second row together, never apart. */}
				<div class="topbar-side">
					<Participants
						peers={peers}
						selfId={authorId}
						colors={colors}
						onSelect={
							owner || account
								? (peer, at) =>
										setPeerMenu((open) =>
											open?.peer.id === peer.id
												? null
												: { peer, x: at.x, y: at.y },
										)
								: undefined
						}
						onFollow={(peer) => act((f) => f.toggle(peer.id))}
						following={followRef.current?.following}
					/>
					<ShareButton boardId={boardId} title={title} />
					<ChatEntry
						boardId={boardId}
						author={name}
						hasSelection={(ctl.current?.selection.length ?? 0) > 0}
						subscribe={chat.subscribe}
						capture={() =>
							captureSelection(
								boardRef.current?.strokes ?? [],
								ctl.current?.selection ?? [],
								ctl.current?.selectionBounds() ?? null,
								imagesRef.current,
							)
						}
						onInsert={async (parts, place) => {
							// Formulas are measured before the answer is laid out.
							const { answerSpot, compileAnswer } = await import(
								"./chat/scene-compile"
							);
							await loadMath();
							const board = boardRef.current;
							const c = ctl.current;
							if (!board || !c) return;
							const { task, marks } = compileAnswer(parts, {
								place,
								refNow: (id) => {
									const el = board.get(id);
									return el
										? {
												x: el.points[0][0],
												y: el.points[0][1],
												task: el.task,
												card: el.card,
											}
										: null;
								},
							});
							let box: Rect | null = null;
							for (const e of task)
								box = unionRect(box, worldBounds(e as Stroke));
							// In the middle of what the open chat leaves of the screen.
							const free = innerWidth > 700 ? innerWidth - 424 : innerWidth;
							const at = answerSpot(
								box
									? { w: box.maxX - box.minX, h: box.maxY - box.minY }
									: { w: 0, h: 0 },
								place,
								viewport.toWorld(free / 2, innerHeight / 2),
								(r) => board.queryRect(r).length === 0,
							);
							if (c.pasteAnswer(task, at, marks).length) {
								settings.tool = "select";
								bump();
							}
						}}
						captureRect={({ x, y, w, h }) => {
							const [minX, minY] = viewport.toWorld(x, y);
							const [maxX, maxY] = viewport.toWorld(x + w, y + h);
							return captureRegion(
								boardRef.current?.strokes ?? [],
								{ minX, minY, maxX, maxY },
								imagesRef.current,
							);
						}}
					/>
					<RecordingControls
						boardId={boardId}
						canRecord={!!owner && !!account?.teacher}
						source={recordingSource}
						canDelete={owner}
						onRecording={(on) => syncRef.current?.setRecording(on)}
					/>
					{/* The follow chips hang from the menu button, wherever the bar puts it. */}
					<div class="menu-anchor">
						<BoardMenuButton
							onOpen={(at) => setBoardMenu((open) => (open ? null : at))}
						/>
						<FollowBar
							following={peerName(followRef.current?.following)}
							onStop={() => act((f) => f.toggle(f.following))}
							invite={peerName(followRef.current?.invite)}
							onJoin={() => act((f) => f.join())}
							onDismiss={() => act((f) => f.dismissInvite())}
							lost={peerName(followRef.current?.lost)}
							onBack={() => act((f) => f.back())}
							onForget={() => act((f) => f.forgetLost())}
							notice={followRef.current?.notice}
							watchers={followRef.current?.followers ?? 0}
							onShowMyView={showViewHidden ? undefined : showMyView}
							onHideShowMyView={hideShowView}
						>
							<VoiceControl
								boardId={boardId}
								name={name}
								peers={peers}
								selfId={authorId}
								onVoice={(on) => syncRef.current?.setVoice(on)}
							/>
						</FollowBar>
					</div>
				</div>
			</div>
			{menu && (
				<ContextMenu
					x={menu.x}
					y={menu.y}
					items={menuItems()}
					onClose={() => setMenu(null)}
				/>
			)}
			{peerMenu &&
				(() => {
					const livePeer =
						peers.find((p) => p.id === peerMenu.peer.id) ?? peerMenu.peer;
					const savedFriend =
						livePeer.userId !== undefined
							? contacts.find((c) => c.id === livePeer.userId && c.saved)
							: undefined;
					const isSelfAccount =
						!!account &&
						livePeer.name.toLowerCase() === account.username.toLowerCase();
					const canFriend =
						!!account && livePeer.userId !== undefined && !isSelfAccount;
					const actions: PersonPopoverAction[] = [
						{
							label:
								followRef.current?.following === livePeer.id
									? "Przestań śledzić widok"
									: "Śledź widok",
							icon: "eye",
							onSelect: () => act((f) => f.toggle(livePeer.id)),
						},
					];
					if (owner) {
						actions.push(
							livePeer.muted
								? {
										label: "Pozwól rysować",
										icon: "pen",
										onSelect: () =>
											syncRef.current?.setDrawing(livePeer.id, true),
									}
								: {
										label: "Zabierz możliwość rysowania",
										icon: "pen",
										onSelect: () =>
											syncRef.current?.setDrawing(livePeer.id, false),
									},
						);
					}
					if (canFriend && livePeer.userId) {
						const targetId = livePeer.userId;
						const targetName = livePeer.name;
						if (savedFriend) {
							actions.push({
								label: "Usuń ze znajomych",
								icon: "user-minus",
								sepBefore: true,
								onSelect: async () => {
									try {
										const res = await api.removeContact(targetId);
										setContacts(res.contacts);
										showBoardNotice(
											`Usunięto „${targetName}” ze znajomych`,
											() => {
												void api
													.addContact(targetId)
													.then((r) => setContacts(r.contacts))
													.catch(() => {});
											},
										);
									} catch (e) {
										setImageError(api.errorMessage(e));
									}
								},
							});
						} else {
							actions.push({
								label: "Dodaj do znajomych",
								icon: "user-plus",
								tone: "accent",
								sepBefore: true,
								onSelect: async () => {
									try {
										const res = await api.addContact(targetId);
										setContacts(res.contacts);
										showBoardNotice(`Dodano „${targetName}” do znajomych`);
									} catch (e) {
										setImageError(api.errorMessage(e));
									}
								},
							});
						}
					}
					if (owner && livePeer.userId && !livePeer.owner && !isSelfAccount) {
						const targetId = livePeer.userId;
						const targetName = livePeer.name;
						actions.push({
							label: "Dodaj jako współwłaściciela",
							icon: "users",
							sepBefore: !canFriend,
							onSelect: async () => {
								try {
									// By account id, never by the name the peer shows.
									await api.addBoardOwner(boardId, targetId);
									loadContacts();
									showBoardNotice(
										`„${targetName}” jest teraz współwłaścicielem tej tablicy`,
									);
								} catch (e) {
									setImageError(api.errorMessage(e));
								}
							},
						});
					}
					const subtitleParts: string[] = [];
					if (livePeer.owner) {
						subtitleParts.push(
							owner ? "Współwłaściciel" : "Właściciel tablicy",
						);
					} else if (livePeer.userId) {
						subtitleParts.push("Konto Inkroom");
					} else {
						subtitleParts.push("Gość na tej tablicy");
					}
					if (livePeer.muted) subtitleParts.push("bez rysowania");

					return (
						<PersonPopover
							x={peerMenu.x}
							y={peerMenu.y}
							username={livePeer.name}
							avatar={livePeer.avatar}
							ringColor={colors.get(livePeer.id)}
							subtitle={subtitleParts.join(" · ")}
							isFriend={Boolean(savedFriend)}
							note={
								account && !livePeer.userId
									? "Gość bez konta — zalogowanych użytkowników możesz dodać do znajomych."
									: undefined
							}
							actions={actions}
							onClose={() => setPeerMenu(null)}
							trigger="button.participant"
						/>
					);
				})()}
			{boardMenu && (
				<ContextMenu
					x={boardMenu.x}
					y={boardMenu.y}
					items={boardMenuItems(
						onCopy
							? () =>
									onCopy().then(
										(copy) => setCopied(copy),
										() => setImageError("Nie udało się utworzyć kopii."),
									)
							: undefined,
						() => setShortcutsOpen(true),
						owner && account
							? () => {
									loadContacts();
									setOwnersOpen(true);
								}
							: undefined,
						showMyView,
					)}
					onClose={() => setBoardMenu(null)}
					trigger=".board-menu"
				/>
			)}
			{ownersOpen && owner && account && (
				<BoardOwnersDialog
					board={{
						id: boardId,
						name: title,
						updatedAt: new Date().toISOString(),
					}}
					currentUsername={account.username}
					contacts={contacts}
					onContactsRefresh={loadContacts}
					onClose={() => setOwnersOpen(false)}
					onOwnersChanged={(_owners, message) => showBoardNotice(message)}
					onSelfLostOwnership={(_newOwner, message) => {
						onOwnershipLost?.();
						showBoardNotice(message);
					}}
				/>
			)}
			{shortcutsOpen && (
				<ShortcutsDialog
					onClose={() => setShortcutsOpen(false)}
					onChange={bump}
				/>
			)}
			{pdfJob && (
				<PdfProgress
					done={pdfJob.done}
					total={pdfJob.total}
					onCancel={() => pdfAbort.current?.abort()}
				/>
			)}
			{ctl.current?.graphId && settings.tool === "select" && (
				<div class="toast notice graph-bar" role="status">
					<span>
						{ctl.current.selection[0]?.fns?.length
							? "Dotknij wykresu, aby dodać punkt. Przeciągnij, aby przesunąć."
							: "Przeciągnij, aby przesunąć wykres"}
					</span>
					<button
						type="button"
						class="toast-undo"
						onClick={() => ctl.current?.exitGraph()}
					>
						Gotowe
					</button>
				</div>
			)}
			{pdfNote && (
				<div class="toast notice" role="status">
					{pdfNote}{" "}
					<button type="button" onClick={() => setPdfNote("")}>
						Zamknij
					</button>
				</div>
			)}
			{copied && (
				<div class="toast notice" role="status">
					Utworzono kopię „{copied.name}”.{" "}
					<a href={`/b/${copied.id}`} target="_blank" rel="noreferrer">
						Otwórz
					</a>{" "}
					<button type="button" onClick={() => setCopied(null)}>
						Zamknij
					</button>
				</div>
			)}
			{boardNotice && (
				<div class="toast notice" role="status" aria-live="polite">
					<span>{boardNotice.message}</span>
					{boardNotice.undo && (
						<button
							type="button"
							class="toast-undo"
							onClick={() => {
								const fn = boardNotice.undo;
								setBoardNotice(null);
								fn?.();
							}}
						>
							Cofnij
						</button>
					)}
					<button
						type="button"
						class="toast-close"
						aria-label="Zamknij powiadomienie"
						onClick={() => setBoardNotice(null)}
					>
						<Icon name="close" />
					</button>
				</div>
			)}
			{imageError && (
				<div class="toast" role="alert">
					{imageError}
				</div>
			)}
			{onSetBackground && (
				<div class="backgrounds">
					{BACKGROUNDS.map((b) => (
						<button
							type="button"
							key={b}
							aria-label={`background ${b}`}
							aria-pressed={background === b}
							title={BACKGROUND_NAMES[b]}
							class={background === b ? "active" : ""}
							onClick={() => {
								setBackground(b); // shown at once; the server tells everyone else
								onSetBackground(b).catch(() => {});
							}}
						>
							<Icon name={b} />
						</button>
					))}
				</div>
			)}
			{/* The calculator opens over the map's corner, so the map steps aside (R-159). */}
			{mapOpen && !calcOpen && mapReady && ctl.current && (
				<Minimap
					strokes={boardRef.current?.strokes ?? []}
					version={`${boardRef.current?.version}|${theme}`}
					viewport={viewport}
					screen={{ w: innerWidth, h: innerHeight }}
					ink={(c) => displayColor(c, currentTheme())}
					onNavigate={() => viewChanged.current()}
				/>
			)}
			<CalculatorEntry open={calcOpen} onClose={() => setCalcOpen(false)} />
			<ZoomControls
				mapOpen={mapOpen && !calcOpen}
				onToggleMap={() => {
					// Under the calculator the map is not seen: asking for it closes the calculator.
					setMapOpen(calcOpen || !mapOpen);
					setCalcOpen(false);
				}}
				calcOpen={calcOpen}
				onToggleCalc={() => setCalcOpen(!calcOpen)}
				onFit={() => {
					const all = contentBounds(boardRef.current?.strokes ?? []);
					if (!all) return;
					fitView(viewport, all, innerWidth, innerHeight);
					viewChanged.current();
				}}
				scale={scale}
				onZoomIn={() => zoomTo((s) => s * ZOOM_STEP)}
				onZoomOut={() => zoomTo((s) => s / ZOOM_STEP)}
				onReset={() => zoomTo(() => 1)}
			/>
		</>
	);
}
