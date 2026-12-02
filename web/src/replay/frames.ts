// The arithmetic of rendering a recording to video frames (R-115).

/** The recording time of frame `i`, in ms. */
export const frameTimeMs = (i: number, fps: number): number => (i * 1000) / fps;

/** How many frames cover `durationMs`; at least one. */
export const frameCount = (durationMs: number, fps: number): number =>
	Math.max(1, Math.ceil((durationMs * fps) / 1000));

/** A keyframe every two seconds: a player can start from it, and so can a seek. */
export const keyframeEvery = (fps: number): number => fps * 2;

/** H.264 levels (Table A-1): the level_idc, the most macroblocks a frame and a second. */
const AVC_LEVELS: [level: number, frame: number, second: number][] = [
	[0x1f, 3600, 108_000], // 3.1
	[0x20, 5120, 216_000], // 3.2
	[0x28, 8192, 245_760], // 4.0
	[0x2a, 8704, 522_240], // 4.2
	[0x32, 22_080, 589_824], // 5.0
	[0x33, 36_864, 983_040], // 5.1
	[0x34, 36_864, 2_073_600], // 5.2
];

/**
 * The codec string for the video: Baseline profile (the browser's software encoder takes no
 * more) at the lowest level that takes this size and rate, or the encoder refuses to start.
 */
export function avcCodec(width: number, height: number, fps: number): string {
	const frame = Math.ceil(width / 16) * Math.ceil(height / 16);
	const fit = AVC_LEVELS.find(([, f, s]) => frame <= f && frame * fps <= s);
	const level = (fit ?? AVC_LEVELS[AVC_LEVELS.length - 1])[0];
	return `avc1.4200${level.toString(16).padStart(2, "0")}`;
}
