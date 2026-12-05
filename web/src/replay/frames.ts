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

/**
 * Which frames are worth encoding (R-165): those whose picture changed, one at every keyframe
 * slot, so a seek has somewhere to start and nothing stays stale for longer, and the last two,
 * so the video is as long as the recording. A frame left out only makes the one before it last
 * longer. Ask for every frame in turn: `changed` says the board did, `look` is whatever else the
 * picture depends on.
 */
export function framePicker(
	keyEvery: number,
	total: number,
): (i: number, changed: boolean, look: string) => boolean {
	let last: string | undefined;
	return (i, changed, look) => {
		const same = look === last;
		last = look;
		return changed || !same || i % keyEvery === 0 || i >= total - 2;
	};
}

// IVF: the simplest container that gives each H.264 frame its time, which a bare stream cannot
// (ffmpeg would take one frame every 1/fps and the video would run short).

/** The 32 bytes before the first frame; the time base is one frame. */
export function ivfHeader(
	width: number,
	height: number,
	fps: number,
): Uint8Array {
	const b = new Uint8Array(32);
	const v = new DataView(b.buffer);
	const tag = (at: number, s: string) => {
		for (let i = 0; i < s.length; i++) b[at + i] = s.charCodeAt(i);
	};
	tag(0, "DKIF");
	v.setUint16(6, b.length, true);
	tag(8, "H264");
	v.setUint16(12, width, true);
	v.setUint16(14, height, true);
	v.setUint32(16, fps, true);
	v.setUint32(20, 1, true);
	return b;
}

/** One frame: its length, its number (the time) and its bytes. */
export function ivfFrame(data: Uint8Array, frame: number): Uint8Array {
	const b = new Uint8Array(12 + data.length);
	const v = new DataView(b.buffer);
	v.setUint32(0, data.length, true);
	v.setBigUint64(4, BigInt(frame), true);
	b.set(data, 12);
	return b;
}
