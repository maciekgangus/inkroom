import type { VideoState } from "../api";
import type { LogEvent } from "../recording-log";
import { ReplayEngine, type Snapshot } from "./engine";

/** What `GET .../play` answers: where the sound and the event log are (R-114). */
export interface PlayIndex {
	v: number;
	name: string;
	durationMs: number;
	mime: string;
	audio: string;
	/** The voices of participants, each a track of its own (R-116). */
	voices?: { name: string; offsetMs: number; url: string }[];
	snapshot: string;
	segments: string[];
	/** The video rendered on the server (R-115); its address only once it is ready. */
	videoState: VideoState;
	videoProgress: number;
	video?: string;
}

export const playIndexUrl = (boardId: string, recId: string) =>
	`/api/boards/${boardId}/recordings/${recId}/play`;

/** A failed request, with the status so a caller can tell "not there" from "broken". */
class HttpError extends Error {
	constructor(
		public status: number,
		message: string,
	) {
		super(message);
	}
}

export async function getJSON<T>(url: string): Promise<T> {
	const res = await fetch(url, { cache: "no-store" });
	if (!res.ok) {
		let message = `Błąd ${res.status}`;
		try {
			message = ((await res.json()) as { error?: string }).error ?? message;
		} catch {
			// not JSON: the status will do
		}
		throw new HttpError(res.status, message);
	}
	return (await res.json()) as T;
}

/** Reads the index, the starting state and every segment of the log (a missing segment is empty). */
export async function load(boardId: string, recId: string) {
	const index = await getJSON<PlayIndex>(playIndexUrl(boardId, recId));
	const [snapshot, segments] = await Promise.all([
		getJSON<Snapshot>(index.snapshot),
		Promise.all(
			// A segment never written (404) is an empty stretch of the lesson; any other failure is
			// an error, or the lesson would silently play with a hole in it.
			index.segments.map((u) =>
				getJSON<LogEvent[]>(u).catch((e) => {
					if (e instanceof HttpError && e.status === 404) return [];
					throw e;
				}),
			),
		),
	]);
	return { index, engine: new ReplayEngine(snapshot, segments.flat()) };
}
