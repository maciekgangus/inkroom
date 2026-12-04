import { describe, expect, it } from "vitest";
import { applyChatEvent, creditsLabel, type Thread } from "./model";

const thread = (over: Partial<Thread> = {}): Thread => ({
	id: "t1",
	status: "reading",
	author: "Ola",
	task: "",
	messages: [],
	...over,
});

describe("chat events", () => {
	it("adds a thread and replaces it by id", () => {
		let list = applyChatEvent([], { t: "chat", thread: thread() });
		list = applyChatEvent(list, {
			t: "chat",
			thread: thread({ status: "draft", task: "x" }),
		});
		expect(list).toEqual([thread({ status: "draft", task: "x" })]);
	});

	it("grows the transcription and an answer as they stream", () => {
		const start = thread({
			messages: [
				{
					id: 7,
					role: "assistant",
					mode: "hint",
					author: "",
					text: "",
					status: "pending",
				},
			],
		});
		let list = applyChatEvent([start], {
			t: "chat_delta",
			threadId: "t1",
			messageId: 0,
			delta: "Zad",
		});
		list = applyChatEvent(list, {
			t: "chat_delta",
			threadId: "t1",
			messageId: 7,
			delta: "Spróbuj",
		});
		expect(list[0].task).toBe("Zad");
		expect(list[0].messages[0].text).toBe("Spróbuj");
	});

	it("marks an answer while Python calculates (R-154)", () => {
		const start = thread({
			messages: [
				{
					id: 7,
					role: "assistant",
					mode: "solve",
					author: "",
					text: "",
					status: "pending",
				},
			],
		});
		const on = applyChatEvent([start], {
			t: "chat_calc",
			threadId: "t1",
			messageId: 7,
			running: true,
		});
		expect(on[0].messages[0].calculating).toBe(true);
		const off = applyChatEvent(on, {
			t: "chat_calc",
			threadId: "t1",
			messageId: 7,
			running: false,
		});
		expect(off[0].messages[0].calculating).toBe(false);
	});

	it("removes a deleted thread and ignores what it does not know", () => {
		const list = [thread()];
		expect(applyChatEvent(list, { t: "chat_gone", threadId: "t1" })).toEqual(
			[],
		);
		expect(applyChatEvent(list, { t: "chat_settings" })).toBe(list);
	});
});

describe("credits in Polish (R-148)", () => {
	it("takes the right form of the word", () => {
		const forms = [0, 1, 2, 4, 5, 12, 14, 21, 22, 25, 112, 122].map(
			creditsLabel,
		);
		expect(forms).toEqual([
			"0 kredytów",
			"1 kredyt",
			"2 kredyty",
			"4 kredyty",
			"5 kredytów",
			"12 kredytów",
			"14 kredytów",
			"21 kredytów",
			"22 kredyty",
			"25 kredytów",
			"112 kredytów",
			"122 kredyty",
		]);
	});
});
