import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Calculator } from "./calculator";

describe("Calculator (R-159)", () => {
	let root: HTMLElement;
	let onClose: () => void;

	const mount = (open = true) =>
		act(() => {
			render(<Calculator open={open} onClose={onClose} />, root);
		});
	const find = (name: string) => {
		const b = [...root.querySelectorAll("button")].find(
			(b) => (b.getAttribute("aria-label") ?? b.textContent) === name,
		);
		if (!b) throw new Error(`no button ${name}`);
		return b;
	};
	const press = (...names: string[]) => {
		for (const n of names) act(() => find(n).click());
	};
	const type = (key: string, init: KeyboardEventInit = {}) => {
		const e = new KeyboardEvent("keydown", {
			key,
			bubbles: true,
			cancelable: true,
			...init,
		});
		act(() => {
			(root.querySelector(".calc") as HTMLElement).dispatchEvent(e);
		});
		return e;
	};
	const text = (cls: string) => root.querySelector(cls)?.textContent;
	const result = () => text(".calc-result");
	const expression = () => text(".calc-expression");

	beforeEach(() => {
		localStorage.clear();
		root = document.createElement("div");
		document.body.append(root);
		onClose = vi.fn();
		mount();
	});
	afterEach(() => {
		act(() => render(null, root));
		root.remove();
		vi.unstubAllGlobals();
	});

	test("works out what was pressed and keeps the expression above the result", () => {
		expect(result()).toBe("0");
		press("2", "dodaj", "3", "pomnóż", "4");
		expect(result()).toBe("2+3×4");
		press("równa się");
		expect(expression()).toBe("2+3×4 =");
		expect(result()).toBe("14");
	});

	test("an operator carries the result on, a digit starts anew", () => {
		press("6", "pomnóż", "7", "równa się", "dodaj", "1", "równa się");
		expect(result()).toBe("43");
		press("5");
		expect(result()).toBe("5");
		expect(expression()).toBe("");
	});

	test("a digit after a carried result is a product, shown as one", () => {
		press("6", "równa się", "dodaj", "skasuj znak", "2");
		expect(result()).toBe("6×2");
	});

	test("one decimal comma per number, with a zero before a leading one", () => {
		press("przecinek", "5", "przecinek", "1");
		expect(result()).toBe("0,51");
	});

	test("the sign of the last number turns over and back", () => {
		press("5", "odejmij", "3", "zmień znak");
		expect(result()).toBe("5−−3");
		press("zmień znak");
		expect(result()).toBe("5−3");
	});

	test("an error is told in Polish; deleting goes back to the expression", () => {
		press("1", "podziel", "0", "równa się");
		expect(result()).toBe("Nie można dzielić przez zero");
		press("skasuj znak");
		expect(result()).toBe("1÷0");
		press("wyczyść");
		expect(result()).toBe("0");
	});

	test("starts simple; the scientific keys come with the switch and a function deletes whole", () => {
		expect(() => find("sinus")).toThrow();
		press("Naukowy", "sinus", "3", "0");
		expect(result()).toBe("sin(30");
		press("równa się");
		expect(result()).toBe("0,5");
		press("wyczyść", "sinus", "skasuj znak");
		expect(result()).toBe("0");
	});

	test("the mode and the angle unit are remembered on this device", () => {
		press("Naukowy", "jednostka kąta: stopnie");
		act(() => render(null, root));
		mount();
		expect(find("jednostka kąta: radiany")).toBeTruthy();
	});

	test("the keyboard works it and its keys do not reach the board", () => {
		const board = vi.fn();
		addEventListener("keydown", board);
		for (const k of ["6", "*", "7"]) type(k);
		expect(type("Enter").defaultPrevented).toBe(true);
		expect(result()).toBe("42");
		type("f");
		type("z", { ctrlKey: true });
		type("Delete");
		expect(result()).toBe("0");
		expect(board).not.toHaveBeenCalled();
		removeEventListener("keydown", board);
	});

	test("Escape and the cross close it", () => {
		type("Escape");
		press("Zamknij kalkulator");
		expect(onClose).toHaveBeenCalledTimes(2);
	});

	test("it takes the focus when opened and lets it go on a press outside", () => {
		const panel = root.querySelector(".calc") as HTMLElement;
		expect(document.activeElement).toBe(panel);
		act(() => {
			document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
		});
		expect(document.activeElement).not.toBe(panel);
	});

	test("closed it stays hidden and keeps what was typed", () => {
		press("8");
		mount(false);
		expect((root.querySelector(".calc") as HTMLElement).hidden).toBe(true);
		mount(true);
		expect(result()).toBe("8");
	});

	test("the result can be copied, with a plain minus", async () => {
		const writeText = vi.fn(async () => {});
		vi.stubGlobal("navigator", { clipboard: { writeText } });
		press("2", "odejmij", "5", "równa się");
		await act(async () => find("Kopiuj wynik").click());
		expect(writeText).toHaveBeenCalledWith("-3");
	});
});
