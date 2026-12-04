import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { BoardTitle } from "./board-title";

describe("BoardTitle (R-045)", () => {
	let root: HTMLElement;
	let onRename: (name: string) => Promise<void>;

	const mount = (props: { name?: string; editable?: boolean } = {}) =>
		act(() =>
			render(
				<BoardTitle
					name={props.name ?? "Matma"}
					editable={props.editable ?? true}
					onRename={onRename}
				/>,
				root,
			),
		);
	const input = () => root.querySelector("input") as HTMLInputElement | null;
	const open = () =>
		act(() =>
			(root.querySelector(".board-title button") as HTMLElement).click(),
		);
	const type = (value: string) =>
		act(() => {
			const i = input() as HTMLInputElement;
			i.value = value;
			i.dispatchEvent(new Event("input", { bubbles: true }));
		});
	const key = (k: string) =>
		act(() => {
			input()?.dispatchEvent(
				new KeyboardEvent("keydown", { key: k, bubbles: true }),
			);
		});
	const flush = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

	beforeEach(() => {
		root = document.createElement("div");
		document.body.replaceChildren(root);
		onRename = vi.fn(async () => {});
	});

	test("shows the name of the board", () => {
		mount({ name: "Lekcja 5" });
		expect(root.textContent).toContain("Lekcja 5");
		expect(root.querySelector(".board-title")).not.toBeNull();
	});

	test("a guest or participant only reads it: there is nothing to click", () => {
		mount({ editable: false });
		expect(root.querySelector("button")).toBeNull();
		expect(input()).toBeNull();
		expect(root.textContent).toContain("Matma");
	});

	test("the owner clicks the name and gets a field with it", () => {
		mount();
		open();
		expect(input()?.value).toBe("Matma");
		expect(input()?.maxLength).toBe(100); // the same limit as on the server
	});

	test("Enter saves the new name, trimmed, and the field closes", async () => {
		mount();
		open();
		type("  Lekcja 6  ");
		key("Enter");
		await flush();
		expect(onRename).toHaveBeenCalledWith("Lekcja 6");
		expect(input()).toBeNull();
	});

	test("leaving the field saves it too", async () => {
		mount();
		open();
		type("Fizyka");
		act(() => {
			input()?.dispatchEvent(new Event("blur"));
		});
		await flush();
		expect(onRename).toHaveBeenCalledWith("Fizyka");
	});

	test("Escape throws the change away", async () => {
		mount();
		open();
		type("Coś innego");
		key("Escape");
		await flush();
		expect(onRename).not.toHaveBeenCalled();
		expect(input()).toBeNull();
		expect(root.textContent).toContain("Matma");
	});

	test("an empty or unchanged name is not sent", async () => {
		mount();
		open();
		type("   ");
		key("Enter");
		await flush();
		open();
		type("Matma");
		key("Enter");
		await flush();
		expect(onRename).not.toHaveBeenCalled();
	});

	test("Enter during IME composition does not save or close", async () => {
		mount();
		open();
		type("Fizyka");
		act(() => {
			input()?.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "Enter",
					isComposing: true,
					bubbles: true,
				}),
			);
			input()?.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "Enter",
					keyCode: 229,
					bubbles: true,
				}),
			);
		});
		await flush();
		expect(onRename).not.toHaveBeenCalled();
		expect(input()).not.toBeNull();
	});

	test("when saving fails the old name comes back and the owner is told", async () => {
		onRename = vi.fn(async () => {
			throw new Error("boom");
		});
		mount();
		open();
		type("Nowa");
		key("Enter");
		await flush();
		expect(root.textContent).toContain("Matma");
		expect(root.querySelector('[role="alert"]')).not.toBeNull();
	});

	test("a name that arrives from outside replaces the shown one", () => {
		mount({ name: "Matma" });
		mount({ name: "Lekcja 7" });
		expect(root.textContent).toContain("Lekcja 7");
	});

	test("a long name is cut to a fixed width, the whole name is in the tooltip", () => {
		const long = "Bardzo długa nazwa tablicy z lekcji matematyki w klasie 3b";
		mount({ name: long, editable: false });
		const name = root.querySelector(".board-title .name") as HTMLElement;
		expect(name.title).toBe(long);
		mount({ name: long, editable: true });
		const button = root.querySelector(".board-title button") as HTMLElement;
		expect(button.title).toContain(long);
	});

	describe("folded on a phone (R-110)", () => {
		const mountFolded = (editable = true) =>
			act(() =>
				render(
					<BoardTitle
						name="Matma"
						editable={editable}
						onRename={onRename}
						folded
					/>,
					root,
				),
			);
		const fold = () =>
			root.querySelector(
				"button[aria-label='Nazwa tablicy']",
			) as HTMLButtonElement | null;

		test("only a button shows, and it opens the name", async () => {
			await mountFolded(false);
			expect(fold()).not.toBeNull();
			expect(fold()?.title).toBe("Matma");
			expect(root.querySelector(".board-title .name")).toBeNull();
			await act(() => fold()?.click());
			expect(root.querySelector(".board-title .name")?.textContent).toBe(
				"Matma",
			);
			await act(() => {
				dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
			});
			expect(root.querySelector(".board-title .name")).toBeNull();
		});

		test("the owner renames the board inside it", async () => {
			await mountFolded(true);
			await act(() => fold()?.click());
			await open();
			await type("Fizyka");
			await key("Enter");
			await flush();
			expect(onRename).toHaveBeenCalledWith("Fizyka");
		});
	});

	describe("the tick next to the field", () => {
		test("saves the name, like Enter", async () => {
			const onRename = vi.fn(async () => {});
			const root = document.createElement("div");
			document.body.append(root);
			await act(async () => {
				render(<BoardTitle name="Matma" editable onRename={onRename} />, root);
			});
			await act(async () => {
				(root.querySelector("button.name") as HTMLElement).click();
			});
			const input = root.querySelector("input") as HTMLInputElement;
			await act(async () => {
				input.value = "Fizyka";
				input.dispatchEvent(new Event("input", { bubbles: true }));
			});
			await act(async () => {
				(root.querySelector('[aria-label="save name"]') as HTMLElement).click();
			});
			expect(onRename).toHaveBeenCalledWith("Fizyka");
		});
	});
});
