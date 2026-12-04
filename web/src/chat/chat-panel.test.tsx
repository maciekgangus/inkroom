import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as api from "./api";
import { ChatPanel } from "./chat-panel";
import type { ChatEvent, ChatInfo, Thread } from "./model";

vi.mock("./api");

const draft: Thread = {
	id: "t1",
	status: "draft",
	author: "Ola",
	task: "Rozwiąż $x^2=1$",
	messages: [],
};
const info = (over: Partial<ChatInfo> = {}): ChatInfo => ({
	available: true,
	enabled: true,
	owner: false,
	canEnable: false,
	canAsk: true,
	today: 1,
	perDay: 100,
	threads: [],
	...over,
});

describe("ChatPanel (R-145)", () => {
	let root: HTMLElement;
	let listener: (e: ChatEvent) => void = () => {};
	const flush = () => act(() => new Promise((r) => setTimeout(r, 0)));
	const button = (name: string) =>
		[...root.querySelectorAll("button")].find((b) =>
			b.textContent?.includes(name),
		) as HTMLButtonElement | undefined;
	const click = async (name: string) => {
		await act(() => button(name)?.click());
		await flush();
	};
	const show = async (capture: () => string | null = () => null) => {
		await act(() =>
			render(
				<ChatPanel
					boardId="b"
					author="Ola"
					hasSelection
					capture={capture}
					subscribe={(on) => {
						listener = on;
						return () => {};
					}}
					onClose={() => {}}
				/>,
				root,
			),
		);
		await flush();
	};

	beforeEach(() => {
		root = document.body.appendChild(document.createElement("div"));
		localStorage.setItem("inkroom.chat.notice", "1");
		vi.mocked(api.threadImage).mockReturnValue("/img");
	});
	afterEach(() => {
		render(null, root);
		root.remove();
		localStorage.clear();
		vi.resetAllMocks();
	});

	test("sends the selection and lets a person correct what was read", async () => {
		vi.mocked(api.getChat).mockResolvedValue(info());
		vi.mocked(api.newThread).mockResolvedValue({
			...draft,
			status: "reading",
			task: "",
		});
		vi.mocked(api.confirmThread).mockResolvedValue();
		await show(() => "data:image/png;base64,AA==");
		await click("z zaznaczenia");
		expect(root.textContent).toContain("Czytam");
		await act(() => listener({ t: "chat", thread: draft }));
		const editor = root.querySelector(
			"textarea[aria-label='Odczytana treść']",
		) as HTMLTextAreaElement;
		expect(editor.value).toBe(draft.task);
		await act(() => {
			editor.value = "Rozwiąż $x^2=4$";
			editor.dispatchEvent(new Event("input", { bubbles: true }));
		});
		await click("Zatwierdź");
		expect(api.confirmThread).toHaveBeenCalledWith(
			"b",
			"t1",
			"Rozwiąż $x^2=4$",
		);
	});

	test("asks with a ready-made request and shows why one was refused", async () => {
		vi.mocked(api.getChat).mockResolvedValue(
			info({ threads: [{ ...draft, status: "ready" }] }),
		);
		vi.mocked(api.askThread).mockRejectedValue(new Error("Za szybko"));
		await show();
		await click("Naprowadź");
		expect(api.askThread).toHaveBeenCalledWith("b", "t1", "hint", "", "Ola");
		expect(root.textContent).toContain("Za szybko");
	});

	test("offers a teacher whose chat is off only the switch", async () => {
		vi.mocked(api.getChat).mockResolvedValue(
			info({ enabled: false, canAsk: false, owner: true, canEnable: true }),
		);
		vi.mocked(api.setChat).mockResolvedValue();
		await show();
		expect(button("z zaznaczenia")).toBeUndefined();
		await click("Włącz czat");
		expect(api.setChat).toHaveBeenCalledWith("b", true);
	});

	test("says where the picture goes before the first use", async () => {
		localStorage.clear();
		vi.mocked(api.getChat).mockResolvedValue(info());
		await show();
		expect(root.textContent).toContain("zewnętrznego dostawcy");
		expect(button("z zaznaczenia")).toBeUndefined();
		await click("Rozumiem");
		expect(button("z zaznaczenia")).toBeDefined();
	});
});
