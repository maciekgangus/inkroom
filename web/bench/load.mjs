// First load benchmark for big boards: where the time goes between opening the board and seeing it.
//   cd web && npm run bench:load          (BENCH_SIZES=5000,20000, BENCH_THROTTLE=1,4 by default)
// It builds the server and the seed tool, starts a throwaway server, seeds boards through the real
// store (as bench/memory.mjs does), opens each in a fresh Chromium (optionally with the CPU slowed
// down, as on a phone) and prints a timeline of the load and the functions that took the most CPU.

import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";

const ROOT = path.resolve(import.meta.dirname, "../..");
const PORT = Number(process.env.BENCH_PORT ?? 8196);
const BASE = `http://localhost:${PORT}`;
const SIZES = (process.env.BENCH_SIZES ?? "5000,20000").split(",").map(Number);
const THROTTLE = (process.env.BENCH_THROTTLE ?? "1,4").split(",").map(Number);
const EMAIL = "bench@example.test";
const PASS = "bench-pass-12345";
const W = 1600;
const H = 900;

const log = (...a) => console.error("[bench]", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tmp = mkdtempSync(path.join(tmpdir(), "inkroom-bench-load-"));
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
		// BENCH_STATIC serves another build (to compare a change with the one before it).
		STATIC_DIR: process.env.BENCH_STATIC ?? path.join(ROOT, "web/dist"),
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

const md = [`# Load benchmark ${new Date().toISOString()}`, ""];
for (const n of SIZES) {
	log(`seeding ${n} elements`);
	const id = seed(n);
	for (const rate of THROTTLE) {
		log(`${n} elements, CPU slowed ${rate}x`);
		const browser = await chromium.launch();
		const context = await browser.newContext({
			viewport: { width: 1600, height: 900 },
			deviceScaleFactor: 1,
		});
		await context.request.post(`${BASE}/api/login`, {
			data: { login: EMAIL, password: PASS },
		});
		await context.request.put(`${BASE}/api/boards/${id}/view`, {
			data: { x: -500, y: -500, scale: 0.1 },
		});
		const page = await context.newPage();
		const cdp = await context.newCDPSession(page);
		if (rate > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate });
		const t = {};
		let bytes = 0;
		let chunks = 0;
		const t0 = Date.now();
		const mark = (k) => {
			if (t[k] === undefined) t[k] = Date.now() - t0;
		};
		page.on("websocket", (ws) => {
			mark("ws open");
			ws.on("framereceived", (f) => {
				if (typeof f.payload !== "string") return;
				const p = f.payload;
				if (p.includes('"t":"snapshot_start"')) mark("snapshot_start");
				if (p.includes('"t":"snapshot_chunk"')) {
					mark("first chunk");
					chunks++;
					bytes += p.length;
					t["last chunk"] = Date.now() - t0;
				}
				if (p.includes('"t":"snapshot_end"')) mark("snapshot_end");
			});
		});
		await cdp.send("Profiler.enable");
		await cdp.send("Profiler.setSamplingInterval", { interval: 500 });
		await cdp.send("Profiler.start");
		// The moments the user sees: the loader gone (R-144) and the map drawn, polled in the page.
		await page.addInitScript(() => {
			const t0 = performance.now();
			const seen = {};
			const look = () => {
				if (!seen.loader && document.querySelector(".board-loader"))
					seen.loader = 1;
				if (seen.loader === 1 && !document.querySelector(".board-loader"))
					seen.loader = performance.now() - t0;
				if (!seen.map && document.querySelector(".minimap canvas"))
					seen.map = performance.now() - t0;
				window.__seen = seen;
				requestAnimationFrame(look);
			};
			requestAnimationFrame(look);
		});
		await page.goto(`${BASE}/b/${id}`);
		mark("page loaded");
		await page.waitForSelector(".participants", { timeout: 900_000 });
		mark(".participants (board ready)");
		// The first picture of the board: ink on the board layer.
		await page.waitForFunction(
			() => {
				const c = document.querySelector("canvas#board");
				const ctx = c?.getContext("2d");
				if (!c || !ctx || !c.width) return false;
				const d = ctx.getImageData(
					c.width / 2 - 200,
					c.height / 2 - 200,
					400,
					400,
				).data;
				for (let i = 3; i < d.length; i += 4) if (d[i]) return true;
				return false;
			},
			null,
			{ timeout: 900_000, polling: 100 },
		);
		mark("ink on screen");
		await page.waitForTimeout(4000 * rate); // the map comes after the board
		const seen = await page.evaluate(() => window.__seen ?? {});
		if (seen.loader > 1)
			t["loader gone (board shown)"] = Math.round(seen.loader);
		if (seen.map) t["minimap shown"] = Math.round(seen.map);
		const { profile } = await cdp.send("Profiler.stop");
		const self = new Map();
		const byId = new Map(profile.nodes.map((nd) => [nd.id, nd]));
		profile.samples.forEach((sid, i) => {
			const f = byId.get(sid).callFrame;
			const key = `${f.functionName || "(anon)"} ${f.url.split("/").pop()}:${f.lineNumber}:${f.columnNumber}`;
			self.set(key, (self.get(key) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000);
		});
		const heap = await cdp.send("Runtime.getHeapUsage");
		md.push(
			`## ${n} elements, CPU ${rate}x`,
			"",
			`snapshot: ${chunks} chunks, ${(bytes / 1024 / 1024).toFixed(1)} MB of JSON; JS heap after: ${(heap.usedSize / 1024 / 1024).toFixed(0)} MB`,
			"",
			"| ms from navigation | event |",
			"| --- | --- |",
			...Object.entries(t)
				.sort((a, b) => a[1] - b[1])
				.map(([k, v]) => `| ${v} | ${k} |`),
			"",
			"CPU self time (top 15):",
			"",
			"```",
			...[...self]
				.sort((a, b) => b[1] - a[1])
				.slice(0, 15)
				.map(([k, v]) => `${v.toFixed(0).padStart(7)} ms  ${k}`),
			"```",
			"",
		);
		await browser.close();
	}
}
console.log(md.join("\n"));
const out = process.env.BENCH_OUT;
if (out) writeFileSync(`${out}.md`, md.join("\n"));
// The server it started keeps node running otherwise.
process.exit(0);
