// Cleans the sound of a recorded lesson for listening (R-164, ADR 0060): a neural noise
// suppression (DeepFilterNet), then ffmpeg filters that make speech even and clear, then one
// loudness for every lesson. Nothing leaves this machine.
//
// ffmpeg is `$FFMPEG` and DeepFilterNet `$DEEP_FILTER` (default "deep-filter").
import { execFile } from "node:child_process";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

// DeepFilterNet loads a whole file into memory (about 22 MB for a minute), so the sound is cleaned
// in pieces of this many seconds: a lesson of any length needs under 300 MB.
const PIECE_S = 300;

/** Rumble out, less mud, more presence, softer "s", quiet and loud words closer together. */
const VOICE = [
	"highpass=f=80",
	"equalizer=f=250:t=q:w=1:g=-2",
	"equalizer=f=3500:t=q:w=1:g=3",
	"deesser=i=0.4",
	"acompressor=threshold=-24dB:ratio=3:attack=10:release=200",
].join(",");

/** The loudness every lesson is brought to: -16 LUFS, peaks under -1.5 dBTP. */
const LOUDNESS = "loudnorm=I=-16:TP=-1.5:LRA=11";

/**
 * Cleans `dir/input` (what the browser recorded) into `dir/output` (AAC in M4A), of the same
 * length, so the log of the board stays in step with it. `onProgress(percent)` is told how far it
 * is, after every piece.
 */
export async function cleanSound({ dir, input, output, log = () => {}, onProgress }) {
	const t0 = Date.now();
	const command = (process.env.FFMPEG ?? "ffmpeg").split(" ");
	const inside = (name) => (process.env.FFMPEG_DIR ? path.posix.join(process.env.FFMPEG_DIR, name) : path.join(dir, name));
	const ffmpeg = (...args) =>
		run(command[0], [...command.slice(1), "-y", "-hide_banner", "-nostats", ...args], { maxBuffer: 16 << 20 });

	// What a browser records has small holes in its timestamps: `async` fills them with silence,
	// where without it every hole would shorten the sound.
	await ffmpeg("-i", inside(input), "-vn", "-af", "aresample=48000:async=1:first_pts=0", "-ac", "1", "-c:a", "pcm_s16le",
		"-f", "segment", "-segment_time", String(PIECE_S), inside("piece-%03d.wav"));
	const pieces = readdirSync(dir).filter((f) => /^piece-\d+\.wav$/.test(f)).sort();
	if (pieces.length === 0) throw new Error("no sound to clean");
	for (const [i, piece] of pieces.entries()) {
		// -D takes the delay of the network out again, so each piece keeps its place in time.
		await run(process.env.DEEP_FILTER ?? "deep-filter", ["-D", "-o", path.join(dir, "denoised"), path.join(dir, piece)]);
		rmSync(path.join(dir, piece));
		onProgress?.(Math.floor(((i + 1) / (pieces.length + 1)) * 100));
	}
	writeFileSync(path.join(dir, "pieces.txt"), pieces.map((p) => `file 'denoised/${p}'\n`).join(""));
	const joined = ["-f", "concat", "-safe", "0", "-i", inside("pieces.txt")];

	// Loudness in two passes: the first measures, the second applies one steady gain.
	const { stderr } = await ffmpeg(...joined, "-af", `${VOICE},${LOUDNESS}:print_format=json`, "-f", "null", "-");
	const measured = JSON.parse(stderr.slice(stderr.lastIndexOf("{"), stderr.lastIndexOf("}") + 1));
	const values = {
		measured_I: measured.input_i,
		measured_TP: measured.input_tp,
		measured_LRA: measured.input_lra,
		measured_thresh: measured.input_thresh,
		offset: measured.target_offset,
	};
	// A recording of silence measures as "-inf": there is nothing to bring to a loudness.
	const audible = Object.values(values).every((v) => Number.isFinite(Number(v)));
	const loudness = audible ? `,${LOUDNESS}:linear=true:${Object.entries(values).map(([k, v]) => `${k}=${v}`).join(":")}` : "";
	await ffmpeg(...joined, "-af", `${VOICE}${loudness},aresample=48000`,
		"-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", inside(output));
	rmSync(path.join(dir, "denoised"), { recursive: true, force: true });
	log(`sound cleaned in ${((Date.now() - t0) / 1000).toFixed(0)} s, ${pieces.length} piece(s)${audible ? "" : ", silence"}`);
}
