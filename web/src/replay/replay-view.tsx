import { useEffect, useRef, useState } from "preact/hooks";
import * as api from "../api";
import type { Background } from "../board/background";
import { CanvasRenderer } from "../board/canvas-renderer";
import type { Card } from "../board/card";
import { ImageCache } from "../board/image-cache";
import { cardsOf, tasksOf } from "../board/tasks";
import { fontsChanged, setFontReadyHandler } from "../board/text";
import { TEXT_FONT_FAMILY, textFont } from "../board/text-wrap";
import { Viewport } from "../board/viewport";
import { Cursors } from "../cursors";
import { EditableName } from "../editable-name";
import { Icon } from "../icon";
import { clock } from "../recording-controls";
import { currentLook, currentTheme, displayColor, useLook } from "../theme";
import { fitCamera } from "./camera";
import { BG, BOARD, LIVE, type ReplayEngine } from "./engine";
import { load, type PlayIndex } from "./load";
import { followVoices, unlockVoices, type Voice } from "./voices";

const RATES = [0.5, 1, 1.5, 2];

function syncLook(canvas: CanvasRenderer, bg: Background): void {
	canvas.background = bg;
	canvas.theme = currentTheme();
	canvas.black = currentLook() === "black";
	const style = getComputedStyle(document.documentElement);
	canvas.gridColor =
		style.getPropertyValue("--grid").trim() || canvas.gridColor;
	canvas.gridClusterColor =
		style.getPropertyValue("--grid-strong").trim() || canvas.gridClusterColor;
}

interface Props {
	boardId: string;
	recId: string;
}

/**
 * The player of a recorded lesson (R-114): the sound, and the board drawn again from the event
 * log with the same renderer as the live board, in step with the sound's clock. Read only.
 */
export function ReplayView({ boardId, recId }: Props) {
	const [loaded, setLoaded] = useState<
		{ index: PlayIndex; engine: ReplayEngine } | { error: string } | null
	>(null);
	const [background, setBackground] = useState<Background>("plain");
	const [cursors, setCursors] = useState<
		{ id: string; name: string; x: number; y: number }[]
	>([]);
	const [playing, setPlaying] = useState(false);
	const [time, setTime] = useState(0);
	const [rate, setRate] = useState(1);
	const [audioError, setAudioError] = useState(false);
	/** The recording's name (the owner may change it) and whether the viewer is the board's owner. */
	const [name, setName] = useState("");
	const [owner, setOwner] = useState(false);
	const look = useLook();
	const bgRef = useRef<HTMLCanvasElement>(null);
	const cardsRef = useRef<HTMLCanvasElement>(null);
	const committedRef = useRef<HTMLCanvasElement>(null);
	const liveRef = useRef<HTMLCanvasElement>(null);
	const audioRef = useRef<HTMLAudioElement>(null);
	/** The <audio> of each participant's voice (R-116), by its place in the index. */
	const voiceRefs = useRef<(HTMLAudioElement | null)[]>([]);
	const rateRef = useRef(1);
	const rendererRef = useRef<CanvasRenderer | null>(null);
	const viewport = useRef(new Viewport()).current;
	/** Draws the frame at the time held in `at` (set by the effect below). */
	const frame = useRef<(force?: boolean) => void>(() => {});
	const at = useRef(0); // the time shown, in ms
	const playingRef = useRef(false);

	useEffect(() => {
		let gone = false;
		load(boardId, recId).then(
			(l) => !gone && setLoaded(l),
			(e) =>
				!gone && setLoaded({ error: e instanceof Error ? e.message : "Błąd" }),
		);
		return () => {
			gone = true;
		};
	}, [boardId, recId]);

	useEffect(() => {
		let gone = false;
		api.boardInfo(boardId).then(
			(info) => !gone && setOwner(!!info?.owner),
			() => {},
		);
		return () => {
			gone = true;
		};
	}, [boardId]);

	const ready = loaded && "engine" in loaded ? loaded : null;
	const voices = (): Voice[] =>
		(ready?.index.voices ?? []).flatMap((v, i) => {
			const el = voiceRefs.current[i];
			return el ? [{ offsetMs: v.offsetMs, el }] : [];
		});
	const follow = (playing: boolean) =>
		followVoices(voices(), at.current, playing, rateRef.current);
	useEffect(() => {
		if (ready) setName(ready.index.name);
	}, [ready]);
	const duration = ready
		? Math.max(ready.index.durationMs, ready.engine.lastEventMs)
		: 0;

	useEffect(() => {
		const bg = bgRef.current;
		const cards = cardsRef.current;
		const committed = committedRef.current;
		const live = liveRef.current;
		const audio = audioRef.current;
		if (!ready || !bg || !committed || !live || !audio) return;
		const { engine } = ready;
		let gone = false;
		const images = new ImageCache(boardId, () =>
			canvas.redraw(engine.board.strokes),
		);
		const canvas = new CanvasRenderer(
			committed,
			live,
			viewport,
			images,
			undefined,
			bg,
			cards,
		);
		let counted: { version: number; list: Card[] } | null = null;
		canvas.setCards(() => {
			const { version, strokes } = engine.board;
			if (counted?.version !== version)
				counted = { version, list: cardsOf(tasksOf(strokes)) };
			return counted.list;
		});
		canvas.ink = (c) => displayColor(c, currentTheme());
		canvas.setQuery((rect, all) =>
			all === engine.board.strokes ? engine.board.queryView(rect) : all,
		);
		syncLook(canvas, engine.background);
		rendererRef.current = canvas;
		void Promise.all([
			...["a", "ł"].map((sample) => document.fonts?.load(textFont(16), sample)),
			document.fonts?.load(`italic 500 16px ${TEXT_FONT_FAMILY}`, "xy"),
		]).then(() => {
			if (gone) return;
			fontsChanged();
			engine.board.reindexText();
			canvas.fontsChanged();
		});
		setFontReadyHandler(() => {
			engine.board.reindexText();
			canvas.fontsChanged();
		});
		let raf = 0;
		let shown = "";
		let lasersShown = 0;
		let lastUi = 0;
		let boardDirty = true;

		const paint = (force = false) => {
			raf = 0;
			const t = playingRef.current ? audio.currentTime * 1000 : at.current;
			at.current = t;
			if (playingRef.current) follow(true);
			const changed = engine.seek(t);
			if (changed & BG || force) {
				canvas.background = engine.background;
				setBackground(engine.background);
			}
			if (changed & BOARD || boardDirty) {
				canvas.redraw(engine.board.strokes);
				boardDirty = false;
			}
			if (changed & (BOARD | LIVE) || force)
				canvas.setRemoteLive(engine.live());
			const cam = fitCamera(engine.camera(t), innerWidth, innerHeight);
			if (
				cam.x !== viewport.x ||
				cam.y !== viewport.y ||
				cam.scale !== viewport.scale
			) {
				viewport.x = cam.x;
				viewport.y = cam.y;
				viewport.scale = cam.scale;
				canvas.moveView();
			}
			const lines = engine.lasers.visible(t);
			if (lines.length > 0 || lasersShown > 0) canvas.setLasers(lines);
			lasersShown = lines.length;
			const cs = engine.cursors(t);
			const key = JSON.stringify(cs);
			if (key !== shown) {
				shown = key;
				setCursors(cs);
			} else if (cs.length > 0) {
				setCursors(cs); // a cursor moves with the camera even when it did not
			}
			const now = performance.now();
			if (force || now - lastUi > 100) {
				lastUi = now;
				setTime(t);
			}
			if (playingRef.current) raf = requestAnimationFrame(() => paint());
		};
		frame.current = (force = false) => {
			if (!raf) raf = requestAnimationFrame(() => paint(force));
		};
		const resize = () => {
			canvas.resize();
			boardDirty = true;
			frame.current(true);
		};
		resize();
		addEventListener("resize", resize);
		const ended = () => {
			playingRef.current = false;
			setPlaying(false);
			at.current = duration;
			follow(false);
			frame.current(true);
		};
		audio.addEventListener("ended", ended);
		return () => {
			gone = true;
			rendererRef.current = null;
			setFontReadyHandler(null);
			removeEventListener("resize", resize);
			audio.removeEventListener("ended", ended);
			cancelAnimationFrame(raf);
			frame.current = () => {};
		};
	}, [ready, boardId, viewport, duration]);

	// The grid is drawn on its own background canvas (R-032, ADR 0037): tell it the kind and the theme's colour (as the board does).
	useEffect(() => {
		const canvas = rendererRef.current;
		if (!canvas) return;
		syncLook(canvas, background);
		canvas.refresh();
	}, [background, look]);

	const seek = (ms: number) => {
		const t = Math.max(0, Math.min(duration, ms));
		at.current = t;
		if (audioRef.current) audioRef.current.currentTime = t / 1000;
		follow(playingRef.current);
		setTime(t);
		frame.current(true);
	};
	const toggle = async () => {
		const audio = audioRef.current;
		if (!audio) return;
		if (playingRef.current) {
			audio.pause();
			playingRef.current = false;
			setPlaying(false);
			follow(false);
			return;
		}
		if (at.current >= duration - 100) seek(0);
		audio.playbackRate = rate;
		unlockVoices(voices(), at.current); // before any await: still inside the press
		try {
			await audio.play();
		} catch {
			setAudioError(true);
			follow(false);
			return;
		}
		playingRef.current = true;
		setPlaying(true);
		frame.current();
	};
	useEffect(() => {
		const key = (e: KeyboardEvent) => {
			if (!ready) return;
			if (e.target instanceof Element) {
				if (e.target.closest("input, textarea, select")) return;
				if (e.key === " " && e.target.closest("button, a")) return;
			}
			if (e.key === " ") {
				e.preventDefault();
				void toggle();
			} else if (e.key === "ArrowLeft") seek(at.current - 5000);
			else if (e.key === "ArrowRight") seek(at.current + 5000);
		};
		addEventListener("keydown", key);
		return () => removeEventListener("keydown", key);
	});

	if (loaded && "error" in loaded) {
		return (
			<main class="center">
				<h1>Nie można odtworzyć nagrania</h1>
				<p class="muted">{loaded.error}</p>
				<a class="nav-link" href={`/b/${boardId}`}>
					Wróć do tablicy
				</a>
			</main>
		);
	}

	return (
		<>
			<div class="board-bg" data-background={background} />
			<canvas id="bg" ref={bgRef} />
			<canvas id="cards" ref={cardsRef} />
			<canvas id="board" ref={committedRef} />
			<canvas id="live" ref={liveRef} />
			<Cursors cursors={cursors} viewport={viewport} />
			<div class="replay-top">
				<a class="replay-back" href={`/b/${boardId}`}>
					← Tablica
				</a>
				{ready ? (
					<EditableName
						class="replay-name"
						name={name || ready.index.name}
						editable={owner}
						onSave={async (next) => {
							await api.renameRecording(boardId, recId, next);
							setName(next);
						}}
					/>
				) : (
					<span class="replay-name">Wczytywanie…</span>
				)}
				{ready?.index.video && (
					<a class="replay-back" href={`/b/${boardId}/v/${recId}`}>
						Wideo
					</a>
				)}
			</div>
			{ready && (
				<>
					{/* biome-ignore lint/a11y/useMediaCaption: the recording is a lesson's own voice */}
					<audio
						ref={audioRef}
						src={ready.index.audio}
						preload="auto"
						onError={() => setAudioError(true)}
					/>
					{ready.index.voices?.map((v, i) => (
						// biome-ignore lint/a11y/useMediaCaption: a participant's own voice
						<audio
							key={v.url}
							ref={(el) => {
								voiceRefs.current[i] = el;
							}}
							class="replay-voice"
							data-name={v.name}
							src={v.url}
							preload="auto"
						/>
					))}
					<section class="replay-bar" aria-label="Odtwarzacz">
						<button
							type="button"
							class="replay-play"
							aria-label={playing ? "Pauza" : "Odtwórz"}
							title={playing ? "Pauza (spacja)" : "Odtwórz (spacja)"}
							onClick={() => void toggle()}
						>
							<Icon name={playing ? "pause" : "play"} />
						</button>
						<span class="replay-time">
							{clock(time)} / {clock(duration)}
						</span>
						<input
							type="range"
							class="replay-seek"
							aria-label="Przewiń"
							min={0}
							max={Math.max(1, Math.round(duration))}
							step={100}
							value={Math.round(time)}
							onInput={(e) => seek(Number(e.currentTarget.value))}
						/>
						<span class="replay-rate-wrap">
							<select
								class="replay-rate"
								aria-label="Prędkość"
								value={String(rate)}
								onChange={(e) => {
									const r = Number(e.currentTarget.value);
									setRate(r);
									rateRef.current = r;
									if (audioRef.current) audioRef.current.playbackRate = r;
								}}
							>
								{RATES.map((r) => (
									<option key={r} value={String(r)}>
										{String(r).replace(".", ",")}×
									</option>
								))}
							</select>
						</span>
					</section>
					{audioError && (
						<div class="replay-note" role="alert">
							Nie udało się odtworzyć dźwięku tego nagrania.
						</div>
					)}
				</>
			)}
		</>
	);
}
