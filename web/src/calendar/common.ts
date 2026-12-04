import type { Lesson } from "../api";

/** Runs a mutation, then reloads the calendar; resolves to false when the server rejected it. */
export type Act = (f: () => Promise<unknown>) => Promise<boolean>;

export const STATUS_LABEL: Record<Lesson["status"], string> = {
	scheduled: "zaplanowane",
	done: "odbyte",
	cancelled: "odwołane",
};
