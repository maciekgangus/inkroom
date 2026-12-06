import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as api from "./api";
import { ChatPanel } from "./chat-panel";
import type { ChatEvent, ChatInfo, Thread } from "./model";
import { readPhoto } from "./photo";
import type { Shot } from "./scene-compile";

vi.mock("./api");
vi.mock("./photo", async (real) => ({
	...(await real<typeof import("./photo")>()),
	readPhoto: vi.fn(),
}));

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
	better: false,
	betterLeft: 0,
	today: 1,
	perDay: 100,
	loggedIn: true,
	credits: 120,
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
	const model = (name: string) =>
		[...root.querySelectorAll(".chat-model button")].find(
			(b) => b.textContent?.trim() === name,
		) as HTMLButtonElement | undefined;
	const click = async (name: string) => {
		await act(() => button(name)?.click());
		await flush();
	};
	const editorBox = () =>
		root.querySelector<HTMLTextAreaElement>(
			"textarea[aria-label='Odczytana treść']",
		);
	const onCrop = vi.fn();
	const onInsert = vi.fn();
	const show = async (
		capture: () => Shot | null = () => null,
		open = true,
		selection = true,
	) => {
		await act(() =>
			render(
				<ChatPanel
					open={open}
					boardId="b"
					author="Ola"
					hasSelection={selection}
					capture={capture}
					onCrop={onCrop}
					onInsert={onInsert}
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
		const place = { x: 1, y: 2, w: 30, h: 40, task: "t" };
		await show(() => ({ image: "data:image/png;base64,AA==", place }));
		await click("Zaznaczenie");
		// Where the picture was taken goes with it, for marks on the work (R-157).
		expect(api.newThread).toHaveBeenCalledWith(
			"b",
			"data:image/png;base64,AA==",
			"Ola",
			false,
			place,
		);
		expect(root.textContent).toContain("Czytam");
		await act(() => listener({ t: "chat", thread: draft }));
		// What was read is shown typeset; the source opens only to correct it.
		expect(editorBox()).toBeNull();
		await click("Popraw");
		const editor = editorBox() as HTMLTextAreaElement;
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
		await click("Podpowiedź");
		expect(api.askThread).toHaveBeenCalledWith(
			"b",
			"t1",
			"hint",
			"",
			"Ola",
			false,
		);
		expect(root.textContent).toContain("Za szybko");
	});

	test("offers a teacher whose chat is off only the switch", async () => {
		vi.mocked(api.getChat).mockResolvedValue(
			info({ enabled: false, canAsk: false, owner: true, canEnable: true }),
		);
		vi.mocked(api.setChat).mockResolvedValue();
		await show();
		expect(button("Zaznaczenie")).toBeUndefined();
		await click("Włącz czat");
		expect(api.setChat).toHaveBeenCalledWith("b", true);
	});

	test("says where the picture goes before the first use", async () => {
		localStorage.clear();
		vi.mocked(api.getChat).mockResolvedValue(info());
		await show();
		expect(root.textContent).toContain("zewnętrznego dostawcy");
		expect(button("Zaznaczenie")).toBeUndefined();
		await click("Rozumiem");
		expect(button("Zaznaczenie")).toBeDefined();
	});

	test("confirms a good reading with one tap", async () => {
		vi.mocked(api.getChat).mockResolvedValue(info({ threads: [draft] }));
		vi.mocked(api.confirmThread).mockResolvedValue();
		await show();
		await click("Zgadza się");
		expect(api.confirmThread).toHaveBeenCalledWith("b", "t1", draft.task);
	});

	test("opens the source at once when the reading failed", async () => {
		vi.mocked(api.getChat).mockResolvedValue(
			info({
				threads: [{ ...draft, task: "", error: "Model nie odpowiedział" }],
			}),
		);
		await show();
		expect(editorBox()).not.toBeNull();
	});

	test("asks the better model when it is chosen, and remembers the choice", async () => {
		vi.mocked(api.getChat).mockResolvedValue(
			info({
				better: true,
				betterLeft: 5,
				threads: [{ ...draft, status: "ready" }],
			}),
		);
		vi.mocked(api.askThread).mockResolvedValue();
		await show();
		await act(() => model("Pro")?.click());
		await flush();
		await click("Podpowiedź");
		expect(vi.mocked(api.askThread).mock.calls[0]?.[5]).toBe(true);
		expect(localStorage.getItem("inkroom.chat.better")).toBe("1");
	});

	test("offers no choice of model where there is only one", async () => {
		vi.mocked(api.getChat).mockResolvedValue(info());
		await show();
		expect(model("Pro")).toBeUndefined();
	});

	test("names the models Normal and Pro (R-147)", async () => {
		vi.mocked(api.getChat).mockResolvedValue(
			info({ better: true, betterLeft: 5 }),
		);
		await show();
		expect(model("Normal")?.getAttribute("aria-pressed")).toBe("true");
		expect(model("Pro")?.getAttribute("aria-pressed")).toBe("false");
	});

	test("shows the asker's own AI credits (R-148)", async () => {
		vi.mocked(api.getChat).mockResolvedValue(info({ credits: 122 }));
		await show();
		expect(root.querySelector(".chat-credits")?.textContent).toBe(
			"122 kredyty",
		);
	});

	test("a guest sees the chat and is asked to log in to ask (R-148)", async () => {
		vi.mocked(api.getChat).mockResolvedValue(
			info({
				loggedIn: false,
				credits: null,
				canAsk: false,
				better: true,
				betterLeft: 5,
				threads: [{ ...draft, status: "ready" }],
			}),
		);
		await show();
		expect(root.querySelector(".chat-credits")).toBeNull();
		expect(root.querySelector(".chat-model")).toBeNull();
		const notice = root.querySelector(".chat-notice");
		expect(notice?.textContent).toContain("Zaloguj się");
		expect(notice?.querySelector("a")?.getAttribute("href")).toBe("/");
		expect(button("Podpowiedź")?.disabled ?? true).toBe(true);
	});

	test("says where to get credits when there are none (R-148)", async () => {
		vi.mocked(api.getChat).mockResolvedValue(info({ credits: 0 }));
		await show();
		expect(root.querySelector(".chat-notice")?.textContent).toContain(
			"administrator",
		);
	});

	test("asks for the credits again when an answer is in, not when it closes (R-148)", async () => {
		const reading: Thread = { ...draft, status: "reading", task: "" };
		vi.mocked(api.getChat).mockResolvedValue(info({ threads: [reading] }));
		await show();
		const before = vi.mocked(api.getChat).mock.calls.length;
		await act(() => listener({ t: "chat", thread: draft }));
		await flush();
		expect(vi.mocked(api.getChat).mock.calls.length).toBe(before + 1);
		await act(() => listener({ t: "chat", thread: { ...reading, id: "t2" } }));
		await flush();
		const busy = vi.mocked(api.getChat).mock.calls.length;
		// closed while the model is still working
		await act(() => render(null, root));
		expect(vi.mocked(api.getChat).mock.calls.length).toBe(busy);
	});

	test("stays in place but out of reach while hidden", async () => {
		vi.mocked(api.getChat).mockResolvedValue(info());
		await show(() => null, false);
		const panel = root.querySelector(".chat");
		expect(panel?.getAttribute("data-open")).toBe("false");
		expect(panel?.hasAttribute("inert")).toBe(true);
	});

	test("shows that an answer is being made before its first words", async () => {
		const pending: Thread = {
			...draft,
			status: "ready",
			messages: [
				{
					id: 2,
					role: "assistant",
					mode: "",
					author: "",
					text: "",
					status: "pending",
				},
			],
		};
		vi.mocked(api.getChat).mockResolvedValue(info({ threads: [pending] }));
		await show();
		expect(root.querySelector("[role='status'].chat-skeleton")).not.toBeNull();
	});

	test("cuts a rectangle out of the board when nothing is selected", async () => {
		vi.mocked(api.getChat).mockResolvedValue(info());
		await show(undefined, true, false);
		expect(button("Prostokąt")).toBeUndefined();
		await click("Zaznaczenie");
		expect(onCrop).toHaveBeenCalled();
		expect(api.newThread).not.toHaveBeenCalled();
	});

	test("puts a finished answer on the board or on the clipboard", async () => {
		const text = "Policz $\\Delta$";
		const done: Thread = {
			...draft,
			status: "ready",
			messages: [
				{
					id: 1,
					role: "user",
					mode: "hint",
					author: "Ola",
					text: "",
					status: "done",
				},
				{
					id: 2,
					role: "assistant",
					mode: "",
					author: "",
					text,
					status: "done",
				},
			],
		};
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText },
			configurable: true,
		});
		vi.mocked(api.getChat).mockResolvedValue(info({ threads: [done] }));
		await show();
		await click("Na tablicę");
		expect(onInsert).toHaveBeenCalledWith([{ t: "text", md: text }], undefined);
		await click("Kopiuj");
		expect(writeText).toHaveBeenCalledWith(text);
		expect(root.textContent).toContain("Skopiowano");
	});

	test("copies without the clipboard API (plain HTTP on the LAN)", async () => {
		const done: Thread = {
			...draft,
			status: "ready",
			messages: [
				{
					id: 2,
					role: "assistant",
					mode: "",
					author: "",
					text: "Policz",
					status: "done",
				},
			],
		};
		Object.defineProperty(navigator, "clipboard", {
			value: undefined,
			configurable: true,
		});
		let copiedText = "";
		const execCommand = vi.fn(() => {
			copiedText = (document.activeElement as HTMLTextAreaElement).value;
			return true;
		});
		Object.defineProperty(document, "execCommand", {
			value: execCommand,
			configurable: true,
		});
		vi.mocked(api.getChat).mockResolvedValue(info({ threads: [done] }));
		await show();
		await click("Kopiuj");
		expect(execCommand).toHaveBeenCalledWith("copy");
		expect(copiedText).toBe("Policz");
		expect(root.textContent).toContain("Skopiowano");
	});

	test("starts a task from a photo (R-149)", async () => {
		vi.mocked(api.getChat).mockResolvedValue(info());
		vi.mocked(api.newThread).mockResolvedValue({
			...draft,
			status: "reading",
			task: "",
		});
		vi.mocked(readPhoto).mockResolvedValue("data:image/jpeg;base64,AA==");
		await show();
		const input = root.querySelector<HTMLInputElement>(
			"input[type='file']",
		) as HTMLInputElement;
		expect(input.accept).toBe("image/*");
		const file = new File(["x"], "zadanie.jpg", { type: "image/jpeg" });
		Object.defineProperty(input, "files", { value: [file] });
		await act(() => {
			input.dispatchEvent(new Event("change"));
		});
		await flush();
		expect(readPhoto).toHaveBeenCalledWith(file);
		expect(api.newThread).toHaveBeenCalledWith(
			"b",
			"data:image/jpeg;base64,AA==",
			"Ola",
			false,
			undefined,
		);
		expect(root.textContent).toContain("Czytam");
	});

	test("resizes from the top-left corner and remembers the size", async () => {
		vi.mocked(api.getChat).mockResolvedValue(info());
		await show();
		const panel = root.querySelector<HTMLElement>(".chat") as HTMLElement;
		vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(
			new DOMRect(500, 200, 480, 600),
		);
		const grip = root.querySelector(".chat-resize") as HTMLElement;
		const at = (type: string, x: number, y: number) =>
			act(() => {
				grip.dispatchEvent(
					new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }),
				);
			});
		await at("pointerdown", 500, 200);
		await at("pointermove", 400, 150);
		await at("pointerup", 400, 150);
		expect(panel.style.getPropertyValue("--chat-w")).toBe("580px");
		expect(panel.style.getPropertyValue("--chat-h")).toBe("650px");
		expect(localStorage.getItem("inkroom.chat.size")).toBe("580,650");
		render(null, root);
		await show();
		const again = root.querySelector<HTMLElement>(".chat") as HTMLElement;
		expect(again.style.getPropertyValue("--chat-w")).toBe("580px");
	});

	test("one name per request with its price; the AI's choice is labelled (R-166)", async () => {
		const done: Thread = {
			...draft,
			status: "ready",
			messages: [
				{
					id: 1,
					role: "user",
					mode: "ask",
					author: "Ola",
					text: "Co to jest delta?",
					status: "done",
				},
				{
					id: 2,
					role: "assistant",
					mode: "note",
					author: "",
					text: "Wyróżnik.",
					status: "done",
				},
				{
					id: 3,
					role: "user",
					mode: "check",
					author: "Ola",
					text: "",
					status: "done",
				},
				{
					id: 4,
					role: "assistant",
					mode: "check",
					author: "",
					text: "Błąd w linii 2.",
					status: "done",
				},
			],
		};
		vi.mocked(api.getChat).mockResolvedValue(
			info({
				threads: [done],
				prices: {
					hint: 20,
					next: 20,
					solve: 100,
					check: 60,
					note: 40,
					draw: 60,
					ask: 60,
				},
				pricesPro: {
					hint: 40,
					next: 40,
					solve: 200,
					check: 120,
					note: 80,
					draw: 120,
					ask: 120,
				},
			}),
		);
		vi.mocked(api.askThread).mockResolvedValue();
		await show();
		expect(
			[...root.querySelectorAll(".chat-style")].map((s) => s.textContent),
		).toEqual(["Teoria (wybrało AI)", "Sprawdź moje rozwiązanie"]);
		expect(button("Inaczej")).toBeUndefined();
		expect(
			[...root.querySelectorAll(".chat-modes button")].map(
				(b) => b.textContent,
			),
		).toEqual([
			"Podpowiedź20",
			"Następny krok20",
			"Całe rozwiązanie100",
			"Sprawdź moje rozwiązanie60",
			"Teoria40",
			"Rysunek60",
		]);
		expect(button("Podpowiedź")?.title).toContain("bez wyniku");
		expect(
			root.querySelector<HTMLTextAreaElement>(
				"textarea[aria-label='Twoje pytanie']",
			)?.placeholder,
		).toContain("60");
		await click("Całe rozwiązanie");
		expect(api.askThread).toHaveBeenCalledWith(
			"b",
			"t1",
			"solve",
			"",
			"Ola",
			false,
		);
	});

	test("says what the buttons are for before the first question (R-166)", async () => {
		vi.mocked(api.getChat).mockResolvedValue(
			info({ threads: [{ ...draft, status: "ready" }] }),
		);
		await show();
		expect(root.querySelector(".chat-foot")?.textContent).toContain(
			"Wybierz, jakiej pomocy potrzebujesz",
		);
	});

	test("says it calculates and shows the calculations under the answer (R-154)", async () => {
		const asking: Thread = {
			...draft,
			status: "ready",
			messages: [
				{
					id: 1,
					role: "user",
					mode: "solve",
					author: "Ola",
					text: "",
					status: "done",
				},
				{
					id: 2,
					role: "assistant",
					mode: "solve",
					author: "",
					text: "Policzę.",
					status: "pending",
					calculating: true,
				},
			],
		};
		vi.mocked(api.getChat).mockResolvedValue(info({ threads: [asking] }));
		await show();
		expect(root.querySelector("[role='status']")?.textContent).toContain(
			"Liczę",
		);
		const done: Thread = {
			...asking,
			messages: [
				asking.messages[0],
				{
					...asking.messages[1],
					text: "Pierwiastki to $2$ i $3$.",
					status: "done",
					calculating: false,
					calc: [{ code: "print(solve(x**2-5*x+6))", output: "[2, 3]\n" }],
				},
			],
		};
		await act(() => listener({ t: "chat", thread: done }));
		expect(root.textContent).not.toContain("Liczę");
		const details = root.querySelector("details.chat-calc") as HTMLElement;
		expect(details.querySelector("summary")?.textContent).toContain(
			"Obliczenia",
		);
		expect(details.textContent).toContain("print(solve(x**2-5*x+6))");
		expect(details.textContent).toContain("[2, 3]");
	});

	test("offers no copy of an answer still on its way", async () => {
		const pending: Thread = {
			...draft,
			status: "ready",
			messages: [
				{
					id: 2,
					role: "assistant",
					mode: "",
					author: "",
					text: "Pol",
					status: "pending",
				},
			],
		};
		vi.mocked(api.getChat).mockResolvedValue(info({ threads: [pending] }));
		await show();
		expect(button("Na tablicę")).toBeUndefined();
	});

	describe("drawings in an answer (R-157)", () => {
		const plot =
			'```inkroom\n{"type":"plot","x":[-1,5],"y":[-2,4],"fns":[{"f":"x^2"},{"f":"bad("}]}\n```';
		const answer = (text: string, status: "done" | "pending" = "done") => ({
			...draft,
			status: "ready" as const,
			place: { x: 0, y: 0, w: 100, h: 50 },
			messages: [
				{
					id: 2,
					role: "assistant" as const,
					mode: "",
					author: "",
					text,
					status,
				},
			],
		});

		test("a drawing being written says so instead of showing its JSON", async () => {
			vi.mocked(api.getChat).mockResolvedValue(
				info({
					threads: [answer('Patrz:\n```inkroom\n{"type":"pl', "pending")],
				}),
			);
			await show();
			expect(root.textContent).toContain("Rysuję");
			expect(root.textContent).not.toContain('"type"');
		});

		test("a finished drawing is a card that goes on the board alone, and says what was left out", async () => {
			vi.mocked(api.getChat).mockResolvedValue(
				info({ threads: [answer(`Wykres:\n\n${plot}\n\nKoniec`)] }),
			);
			await show();
			const card = root.querySelector(".chat-drawing") as HTMLElement;
			expect(card).not.toBeNull();
			expect(card.textContent).toContain("Pominięto 1");
			const alone = card.querySelector("button") as HTMLButtonElement;
			await act(() => alone.click());
			expect(onInsert).toHaveBeenLastCalledWith(
				[{ t: "scene", src: expect.stringContaining('"plot"'), done: true }],
				{ x: 0, y: 0, w: 100, h: 50 },
			);
		});

		test("the whole answer goes on the board with the place of its picture", async () => {
			vi.mocked(api.getChat).mockResolvedValue(
				info({ threads: [answer(`Wykres:\n\n${plot}`)] }),
			);
			await show();
			const whole = root.querySelector(
				".chat-answer-actions button",
			) as HTMLButtonElement;
			await act(() => whole.click());
			const [parts, place] = onInsert.mock.lastCall ?? [];
			expect(parts).toHaveLength(2);
			expect(place).toEqual({ x: 0, y: 0, w: 100, h: 50 });
		});

		test("a drawing that cannot be read says so and shows its source", async () => {
			vi.mocked(api.getChat).mockResolvedValue(
				info({ threads: [answer("```inkroom\n{zepsute\n```")] }),
			);
			await show();
			expect(root.textContent).toContain("Nie udało się odczytać rysunku");
			expect(root.querySelector(".chat-drawing pre")?.textContent).toBe(
				"{zepsute",
			);
		});

		test("there is a ready-made request to draw", async () => {
			vi.mocked(api.getChat).mockResolvedValue(
				info({ threads: [{ ...draft, status: "ready" }] }),
			);
			vi.mocked(api.askThread).mockResolvedValue();
			await show();
			await click("Rysunek");
			expect(api.askThread).toHaveBeenCalledWith(
				"b",
				"t1",
				"draw",
				"",
				"Ola",
				false,
			);
		});
	});
});
