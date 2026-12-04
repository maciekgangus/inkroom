// Pan smoothness benchmark for big boards seen from far away (R-043). Not part of the test suites or CI:
//   cd web && npm run bench:pan          (BENCH_SIZES=5000,20000 by default)
// It builds the server and the seed tool, starts a throwaway server, seeds boards through the real
// store (as bench/memory.mjs does), opens each zoomed out in a fresh Chromium and times the frames
// while the hand tool pans: one long drag, then short drags with pauses (the view settles in between).

import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";

const ROOT = path.resolve(import.meta.dirname, "../..");
const PORT = Number(process.env.BENCH_PORT ?? 8197);
const BASE = `http://localhost:${PORT}`;
const SIZES = (process.env.BENCH_SIZES ?? "5000,20000").split(",").map(Number);
const SCALES = (process.env.BENCH_SCALES ?? "0.1,0.25").split(",").map(Number);
const EMAIL = "bench@example.test";
const PASS = "bench-pass-12345";
const W = 1600;
const H = 900;

const log = (...a) => console.error("[bench]", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tmp = mkdtempSync(path.join(tmpdir(), "inkroom-bench-pan-"));
const dataDir = path.join(tmp, "data");
mkdirSync(dataDir);
log("building the server and the seed tool");
for (const cmd of ["server", "benchseed"])
	execFileSync("go", ["build", "-o", path.join(tmp, cmd), `./cmd/${cmd}`], {
		cwd: path.join(ROOT, "server"),
		stdio: "inherit",
	});
const server = spawn(path.join(tmp, "server"), [], {
	env: {
		...process.env,
		DATA_DIR: dataDir,
		PORT: String(PORT),
		BIND_ADDR: `127.0.0.1:${PORT}`,
		STATIC_DIR: path.join(ROOT, "web/dist"),
		METRICS_ADDR: `127.0.0.1:${PORT + 1000}`,
		SEED_USER_EMAIL: EMAIL,
		SEED_USER_PASSWORD: PASS,
		APP_VERSION: "bench",
		LOG_LEVEL: "ERROR",
	},
	stdio: "ignore",
});
process.on("exit", () => {
	server.kill();
	rmSync(tmp, { recursive: true, force: true });
});
for (let i = 0; i < 60; i++) {
	try {
		if ((await fetch(`${BASE}/healthz`)).ok) break;
	} catch {}
	await sleep(500);
}

const seed = (n) =>
	execFileSync(
		path.join(tmp, "benchseed"),
		[
			"-db",
			path.join(dataDir, "inkroom.db"),
			"-email",
			EMAIL,
			"-n",
			String(n),
			"-name",
			`bench-${n}`,
		],
		{ encoding: "utf8" },
	).trim();

const stats = (xs) => {
	const s = [...xs].sort((a, b) => a - b);
	const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
	return {
		n: s.length,
		p50: +q(0.5).toFixed(1),
		p95: +q(0.95).toFixed(1),
		max: +s[s.length - 1].toFixed(1),
		over33ms: s.filter((x) => x > 33).length,
	};
};

/** Drags of `steps` frames each, `pause` ms apart: the time between frames while dragging. */
const drags = (page, count, steps, pause) =>
	page.evaluate(
		async ({ count, steps, pause }) => {
			const live = document.querySelector("canvas#live");
			live.setPointerCapture = () => {};
			const fire = (type, x, y, down) =>
				live.dispatchEvent(
					new PointerEvent(type, {
						bubbles: true,
						cancelable: true,
						pointerId: 1,
						pointerType: "mouse",
						isPrimary: true,
						clientX: x,
						clientY: y,
						pressure: down ? 0.5 : 0,
						button: 0,
						buttons: down ? 1 : 0,
					}),
				);
			const frame = () => new Promise((r) => requestAnimationFrame(r));
			const times = [];
			for (let d = 0; d < count; d++) {
				let x = 1200;
				let y = 700;
				fire("pointerdown", x, y, true);
				let last = await frame();
				for (let i = 0; i < steps; i++) {
					x -= 8;
					y -= 3;
					fire("pointermove", x, y, true);
					const t = await frame();
					times.push(t - last);
					last = t;
				}
				// Held still before letting go: no glide, so the next drag starts from a settled view.
				await new Promise((r) => setTimeout(r, 100));
				fire("pointerup", x, y, false);
				await new Promise((r) => setTimeout(r, pause));
			}
			return times;
		},
		{ count, steps, pause },
	);

const results = { date: new Date().toISOString(), window: [W, H], runs: [] };
for (const n of SIZES) {
	log(`seeding ${n} elements`);
	const id = seed(n);
	for (const scale of SCALES) {
		const browser = await chromium.launch();
		const context = await browser.newContext({
			viewport: { width: W, height: H },
			deviceScaleFactor: 1,
		});
		const req = context.request;
		await req.post(`${BASE}/api/login`, {
			data: { login: EMAIL, password: PASS },
		});
		// The whole 15000 x 8000 board fits the window at 0.1.
		await req.put(`${BASE}/api/boards/${id}/view`, {
			data: { x: -500, y: -500, scale },
		});
		const page = await context.newPage();
		await page.goto(`${BASE}/b/${id}`);
		await page.waitForSelector(".participants", { timeout: 600_000 });
		await sleep(3000);
		await page.keyboard.press("KeyM"); // the hand tool
		log(`${n} at ${scale}: one long drag`);
		const long = stats(await drags(page, 1, 120, 600));
		log(`${n} at ${scale}: short drags with pauses`);
		const short = stats(await drags(page, 6, 20, 400));
		results.runs.push({ n, scale, long, short });
		await browser.close();
	}
}

const fmt = (s) =>
	`${s.p50} / ${s.p95} / ${s.max}, ${s.over33ms} of ${s.n} > 33 ms`;
const md = [
	`# Pan benchmark ${results.date}`,
	"",
	`Window ${W}x${H}, dpr 1, headless Chromium (software rendering): frame deltas in ms, p50 / p95 / max.`,
	"",
	"| elements | scale | one long drag (120 frames) | 6 short drags (20 frames, 400 ms apart) |",
	"| --- | --- | --- | --- |",
	...results.runs.map(
		(r) => `| ${r.n} | ${r.scale} | ${fmt(r.long)} | ${fmt(r.short)} |`,
	),
	"",
].join("\n");
console.log(md);
const out = process.env.BENCH_OUT;
if (out) {
	writeFileSync(`${out}.md`, md);
	writeFileSync(`${out}.json`, JSON.stringify(results, null, 2));
}

// The server it started keeps node running otherwise.
process.exit(0);
