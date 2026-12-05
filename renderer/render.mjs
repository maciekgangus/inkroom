// Renders recorded lessons to MP4 (R-115, ADR 0029): a headless Chromium opens the app's render
// page, which draws the frames with the replay engine and encodes them as H.264 (WebCodecs); the
// chunks go to ffmpeg together with the lesson's sound. The worker also cleans that sound (R-164,
// sound.mjs) before the videos are made, so they carry the clean one.
//
// One recording, by hand:
//   node render.mjs --base http://localhost:8099 --board <id> --rec <id> --out out.mp4
//        [--seconds 30] [--size 1920x1080] [--fps 30] [--bitrate 6000000] [--tmp /some/dir]
//
// As the worker of the app (takes recordings from its queue, one at a time, and sends each video
// to the store; each job names its size and bit rate, 1080p or 2K, R-115 and R-142):
//   RENDER_TOKEN=... node render.mjs --worker --base http://app:8080 --jobs http://app:8081
//
// ffmpeg is run as `$FFMPEG` (default "ffmpeg"); to use a container, set FFMPEG="docker run --rm -i
// -v <tmp>:/w <image>" and FFMPEG_DIR=/w, so the files it reads and writes are named as it sees them.
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { cleanSound } from "./sound.mjs";

const arg = (name, fallback) => {
	const i = process.argv.indexOf(`--${name}`);
	return i >= 0 ? process.argv[i + 1] : fallback;
};
const flag = (name) => process.argv.includes(`--${name}`);
const t0 = Date.now();
const log = (msg) => console.error(`[render ${((Date.now() - t0) / 1000).toFixed(1)}s] ${msg}`);

/**
 * What ffmpeg does with the sound: the lesson's own (input 1) as it is, or mixed with the voices
 * (inputs 2, 3, ...), each delayed to its moment. Nothing is turned down for the others
 * (`normalize=0`); a limiter keeps people who talk at once from clipping. The mix lasts as long
 * as the lesson's own sound.
 */
function soundArgs(voices) {
	if (voices.length === 0) return ["-map", "0:v", "-map", "1:a"];
	const delayed = voices.map((v, i) => `[${i + 2}:a]aresample=48000,adelay=${v.offsetMs}:all=1[v${i}]`);
	const inputs = ["[1:a]", ...voices.map((_, i) => `[v${i}]`)].join("");
	const mix = `${inputs}amix=inputs=${voices.length + 1}:duration=first:normalize=0,alimiter=limit=0.95:level=false[a]`;
	return ["-filter_complex", [...delayed, mix].join(";"), "-map", "0:v", "-map", "[a]"];
}

/**
 * Renders one recording to `out`. `onProgress(percent)` is told how far it is.
 * Returns the number of frames.
 */
async function renderRecording({ base, board, rec, out, seconds, width, height, fps, bitrate, tmp, onProgress }) {
	mkdirSync(tmp, { recursive: true });
	const ffmpeg = (process.env.FFMPEG ?? "ffmpeg").split(" ");
	const inside = (name) => (process.env.FFMPEG_DIR ? path.posix.join(process.env.FFMPEG_DIR, name) : path.join(tmp, name));

	// The sound of the recording, from where the player index says it is.
	const res = await fetch(`${base}/api/boards/${board}/recordings/${rec}/play`);
	if (!res.ok) throw new Error(`the player index: ${res.status}`);
	const index = await res.json();
	const audioRes = await fetch(new URL(index.audio, base));
	if (!audioRes.ok) throw new Error(`the sound: ${audioRes.status}`);
	const audio = Buffer.from(await audioRes.arrayBuffer());
	writeFileSync(path.join(tmp, "audio"), audio);
	// The voices of participants (R-116), each a track that begins at its own moment.
	const voices = [];
	for (const [i, v] of (index.voices ?? []).entries()) {
		const r = await fetch(new URL(v.url, base));
		if (!r.ok) throw new Error(`a voice: ${r.status}`);
		writeFileSync(path.join(tmp, `voice-${i}`), Buffer.from(await r.arrayBuffer()));
		voices.push({ file: `voice-${i}`, offsetMs: Math.max(0, Math.round(v.offsetMs)) });
	}
	log(`recording ${rec.slice(0, 8)}, ${(index.durationMs / 1000).toFixed(1)} s, sound ${(audio.length / 1024).toFixed(0)} KB, ${voices.length} voices`);

	const ff = spawn(
		ffmpeg[0],
		[
			...ffmpeg.slice(1),
			"-y", "-hide_banner", "-loglevel", "error",
			// IVF carries each frame's time: frames that did not change are not sent (R-165).
			"-f", "ivf", "-i", "pipe:0",
			"-i", inside("audio"),
			...voices.flatMap((v) => ["-i", inside(v.file)]),
			...soundArgs(voices),
			"-c:v", "copy", "-c:a", "aac", "-b:a", "96k",
			"-movflags", "+faststart",
			inside("out.mp4"),
		],
		{ stdio: ["pipe", "inherit", "inherit"] },
	);
	const ffDone = new Promise((resolve, reject) => {
		ff.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code}`))));
		ff.on("error", reject);
	});
	ffDone.catch(() => {}); // reported where it is awaited
	ff.stdin.on("error", () => {});

	// channel "chromium" is the new headless mode: the default headless shell ignores the flag that
	// makes the app's address (http://app:8080 in a container) a secure context, and WebCodecs
	// needs one.
	const browser = await chromium.launch({
		channel: "chromium",
		args: [
			`--unsafely-treat-insecure-origin-as-secure=${new URL(base).origin}`,
			...(process.env.RENDER_NO_SANDBOX ? ["--no-sandbox"] : []),
		],
	});
	let frames;
	try {
		const page = await browser.newPage({ viewport: { width, height } });
		// The page's origin is the app's internal address, which the bucket's CORS rules (written for
		// the public one) do not know: what the page reads from elsewhere (the sound, the log) is
		// fetched here and handed back with the header that lets the page read it.
		const appOrigin = new URL(base).origin;
		await page.route(
			(u) => u.origin !== appOrigin,
			async (route) => {
				const res = await route.fetch();
				await route.fulfill({ response: res, headers: { ...res.headers(), "access-control-allow-origin": "*" } });
			},
		);
		page.on("pageerror", (e) => log(`page error: ${e.message}`));
		const raw = process.env.KEEP_RAW ? createWriteStream(path.join(tmp, "raw.ivf")) : null;
		await page.exposeFunction("__emit", (b64) => {
			const b = Buffer.from(b64, "base64");
			raw?.write(b);
			ff.stdin.write(b);
		});
		await page.exposeFunction("__progress", (done, total) => {
			log(`frame ${done} / ${total}`);
			onProgress?.(total ? Math.floor((done / total) * 100) : 0);
		});
		await page.goto(`${base}/b/${board}/r/${rec}?render=1`);
		await page.waitForFunction(() => window.__replay !== undefined);
		await page.evaluate(() => window.__replay.ready);
		log("loaded, rendering");
		const t1 = Date.now();
		let encoded;
		({ frames, encoded } = await page.evaluate((o) => window.__replay.encode(o), { width, height, fps, bitrate, seconds }));
		const took = (Date.now() - t1) / 1000;
		log(`${frames} frames (${encoded} encoded) in ${took.toFixed(1)} s = ${(frames / took).toFixed(0)} frames/s (${(frames / fps / took).toFixed(1)}x real time)`);
	} catch (e) {
		ff.kill();
		throw e;
	} finally {
		await browser.close();
	}
	ff.stdin.end();
	await ffDone;
	copyFileSync(path.join(tmp, "out.mp4"), out);
	log(`wrote ${out}, ${(statSync(out).size / 1024).toFixed(0)} KB`);
	return frames;
}

/** The size and rate of a video: what the job says (the app decides, R-142), else the flags. */
const settings = (job = {}) => {
	const [width, height] = (job.size ?? arg("size", "1920x1080")).split("x").map(Number);
	return {
		width,
		height,
		fps: Number(arg("fps", "30")),
		bitrate: Number(job.bitrate ?? arg("bitrate", "6000000")),
		seconds: arg("seconds") ? Number(arg("seconds")) : undefined,
	};
};

// --- the worker ---------------------------------------------------------------------------------

/** Cleans the sound of one recording (R-164) into `out`, an M4A file. */
async function cleanRecording({ base, board, rec, out, tmp, onProgress }) {
	const res = await fetch(`${base}/api/boards/${board}/recordings/${rec}/play`);
	if (!res.ok) throw new Error(`the player index: ${res.status}`);
	const index = await res.json();
	const audioRes = await fetch(new URL(index.audio, base));
	if (!audioRes.ok) throw new Error(`the sound: ${audioRes.status}`);
	writeFileSync(path.join(tmp, "audio"), Buffer.from(await audioRes.arrayBuffer()));
	await cleanSound({ dir: tmp, input: "audio", output: "clean.m4a", log, onProgress });
	copyFileSync(path.join(tmp, "clean.m4a"), out);
}

/** PUTs a file as it is, with its length (S3 takes no chunked uploads); returns the status. */
function putFile(url, file, type, headers) {
	return new Promise((resolve, reject) => {
		const u = new URL(url);
		const req = (u.protocol === "https:" ? https : http).request(
			u,
			{ method: "PUT", headers: { ...headers, "Content-Type": type, "Content-Length": statSync(file).size } },
			(res) => {
				res.resume();
				res.on("end", () => resolve(res.statusCode));
			},
		);
		req.on("error", reject);
		createReadStream(file).pipe(req);
	});
}

async function worker() {
	const base = arg("base", process.env.RENDER_APP_URL);
	const jobs = arg("jobs", process.env.RENDER_JOBS_URL);
	const token = process.env.RENDER_TOKEN;
	if (!base || !jobs || !token) throw new Error("--worker needs --base (RENDER_APP_URL), --jobs (RENDER_JOBS_URL) and RENDER_TOKEN");
	const auth = { Authorization: `Bearer ${token}` };
	const api = (method, url, body) =>
		fetch(new URL(url, jobs), {
			method,
			headers: { ...auth, "Content-Type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		});
	const pause = Number(process.env.RENDER_POLL_SECONDS ?? 10) * 1000;
	log(`worker: asking ${jobs} for recordings to render`);
	for (;;) {
		let job;
		try {
			const res = await api("POST", "/render/claim");
			if (res.status === 200) job = await res.json();
			else if (res.status !== 204) log(`claim: ${res.status}`);
		} catch (e) {
			log(`claim: ${e.message}`);
		}
		if (!job) {
			await new Promise((r) => setTimeout(r, pause));
			continue;
		}
		const where = `/render/${job.board}/${job.rec}`;
		// A 2K job (R-142) names its video in every report; the default one names none.
		const q = job.quality ? `?quality=${encodeURIComponent(job.quality)}` : "";
		const ref = `${String(job.rec).slice(0, 8)}${job.quality ? ` (${job.quality})` : ""}`;
		const tmp = mkdtempSync(path.join(process.env.RENDER_TMP ?? tmpdir(), "render-"));
		try {
			const sound = job.quality === "audio";
			const file = path.join(tmp, sound ? "sound.m4a" : "video.mp4");
			let last = 0;
			const onProgress = (percent) => {
				if (Date.now() - last < 5000) return;
				last = Date.now();
				api("POST", `${where}/progress${q}`, { percent }).catch(() => {});
			};
			const what = { base, board: job.board, rec: job.rec, out: file, tmp, onProgress };
			if (sound) {
				log(`cleaning the sound of ${ref}`);
				await cleanRecording(what);
			} else {
				const set = settings(job);
				log(`rendering ${ref} at ${set.width}x${set.height}, ${set.bitrate} b/s`);
				await renderRecording({ ...set, ...what });
			}
			const upload = new URL(job.upload, jobs);
			// Our token goes only to our own port; a signed address of the bucket takes nothing else.
			const status = await putFile(upload, file, sound ? "audio/mp4" : "video/mp4", upload.origin === new URL(jobs).origin ? auth : {});
			if (status < 200 || status >= 300) throw new Error(`the store refused the file: ${status}`);
			const done = await api("POST", `${where}/done${q}`, { bytes: statSync(file).size });
			if (!done.ok) log(`done: ${done.status} (the recording is gone?)`);
			else log(`${ref} is ready`);
		} catch (e) {
			log(`failed on ${ref}: ${e.message}`);
			await api("POST", `${where}/fail${q}`, { reason: String(e.message).slice(0, 200) }).catch(() => {});
		} finally {
			rmSync(tmp, { recursive: true, force: true });
		}
	}
}

if (flag("worker")) {
	await worker();
} else {
	const board = arg("board");
	const rec = arg("rec");
	if (!board || !rec) throw new Error("--board and --rec are required");
	const tmp = arg("tmp") ?? mkdtempSync(path.join(tmpdir(), "render-"));
	await renderRecording({ ...settings(), base: arg("base", "http://localhost:8099"), board, rec, out: arg("out", "out.mp4"), tmp });
}
