// Needs ffmpeg and deep-filter, so it runs in the renderer's image:
//   docker run --rm -v "$PWD/renderer:/t:ro" --entrypoint node <renderer image> --test /t/sound.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { cleanSound } from "./sound.mjs";

const ffmpeg = (...args) => execFileSync("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...args]);
const seconds = (file) =>
	Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]));

/** Cleans `sound` (made by ffmpeg from `source`) and returns how long the result is. */
async function cleaned(source, filter) {
	const dir = mkdtempSync(path.join(tmpdir(), "sound-"));
	try {
		ffmpeg("-f", "lavfi", "-i", source, ...(filter ? ["-af", filter] : []), "-c:a", "libopus", path.join(dir, "in.webm"));
		await cleanSound({ dir, input: "in.webm", output: "out.m4a" });
		return seconds(path.join(dir, "out.m4a"));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

// What a browser records has holes in its timestamps; the board's log counts that time.
test("the cleaned sound keeps its place in time where the recording has holes", async () => {
	const got = await cleaned("sine=frequency=300:duration=20", "aselect='not(between(t,5,8))'");
	assert.ok(Math.abs(got - 20) < 0.2, `${got} s, want 20`);
});

test("a sound longer than one piece is joined again at full length", async () => {
	const got = await cleaned("anoisesrc=duration=310:amplitude=0.05");
	assert.ok(Math.abs(got - 310) < 0.2, `${got} s, want 310`);
});

test("a recording of silence is cleaned too", async () => {
	const got = await cleaned("anullsrc=r=48000:cl=mono:d=5");
	assert.ok(Math.abs(got - 5) < 0.2, `${got} s, want 5`);
});
