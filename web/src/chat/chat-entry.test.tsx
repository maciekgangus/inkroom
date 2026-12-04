import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as api from "./api";
import { ChatEntry, chatBus } from "./chat-entry";
import type { ChatInfo, Thread } from "./model";

vi.mock("./api");

const thread: Thread = {
	id: "t1",
	status: "reading",
	author: "Ola",
	task: "",
	messages: [],
};
const info: ChatInfo = {
	available: true,
	enabled: true,
	owner: false,
	canEnable: false,
	canAsk: true,
	better: false,
	betterLeft: 0,
	today: 0,
	perDay: 100,
	loggedIn: true,
	credits: 100,
	threads: [],
};

describe("the hidden chat (R-145)", () => {
	let root: HTMLElement;
	const bus = chatBus();
	const flush = () => act(() => new Promise((r) => setTimeout(r, 0)));
	const tab = () =>
		document.querySelector<HTMLButtonElement>("button[aria-label='Czat AI']");
	const show = async () => {
		await act(() =>
			render(
				<ChatEntry
					boardId="b"
					author="Ola"
					hasSelection={false}
					capture={() => null}
					captureRect={() => null}
					onInsert={() => {}}
					subscribe={bus.subscribe}
				/>,
				root,
			),
		);
		await flush();
	};

	beforeEach(() => {
		root = document.body.appendChild(document.createElement("div"));
	});
	afterEach(() => {
		render(null, root);
		root.remove();
		vi.resetAllMocks();
	});

	test("shows a tab that tells of work in progress and of a new answer", async () => {
		vi.mocked(api.getChat).mockResolvedValue(info);
		await show();
		expect(tab()?.dataset.state).toBe("idle");
		await act(() => bus.emit({ t: "chat", thread }));
		expect(tab()?.dataset.state).toBe("busy");
		await act(() =>
			bus.emit({ t: "chat", thread: { ...thread, status: "draft" } }),
		);
		expect(tab()?.dataset.state).toBe("fresh");
	});

	test("shows nothing where there is no chat to use", async () => {
		vi.mocked(api.getChat).mockResolvedValue({
			...info,
			enabled: false,
			canAsk: false,
		});
		await show();
		expect(tab()).toBeNull();
	});
});
