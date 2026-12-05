// The voices of participants in the player (R-116): each is an <audio> of its own, kept in step
// with the lesson's clock.

/** What is used of an <audio> element. */
export type VoiceAudio = Pick<
	HTMLAudioElement,
	| "paused"
	| "ended"
	| "seeking"
	| "currentTime"
	| "duration"
	| "playbackRate"
	| "play"
	| "pause"
>;

export interface Voice {
	/** When in the lesson the track begins. */
	offsetMs: number;
	el: VoiceAudio;
}

/** The drift left alone, in seconds: correcting every little one would be heard. */
const DRIFT = 0.25;

/** Brings every voice to the time `t` of the lesson (ms): playing, waiting or paused. */
export function followVoices(
	voices: Voice[],
	t: number,
	playing: boolean,
	rate: number,
): void {
	for (const { offsetMs, el } of voices) {
		const at = (t - offsetMs) / 1000;
		if (el.playbackRate !== rate) el.playbackRate = rate;
		if (at < 0) {
			if (!el.paused) el.pause();
			if (el.currentTime !== 0) el.currentTime = 0;
			continue;
		}
		// Over: past its length, or ended where we are (a WebM track does not know its length).
		if (at >= el.duration || (el.ended && at >= el.currentTime)) {
			if (!el.paused) el.pause();
			continue;
		}
		if (!playing && !el.paused) el.pause();
		if (!el.seeking && Math.abs(el.currentTime - at) > (playing ? DRIFT : 0))
			el.currentTime = at;
		if (playing && el.paused) void el.play()?.catch(() => {});
	}
}

/**
 * Called from the press of "play": a tablet lets a page start sound only from a press, so every
 * voice that is due later is started and stopped at once.
 */
export function unlockVoices(voices: Voice[], t: number): void {
	for (const { offsetMs, el } of voices) {
		void el.play()?.catch(() => {});
		if (t < offsetMs) el.pause();
	}
}
