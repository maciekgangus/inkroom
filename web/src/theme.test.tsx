import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
	currentLook,
	currentTheme,
	displayColor,
	initTheme,
	setTheme,
	ThemeToggle,
} from "./theme";

const systemDark = (dark: boolean) =>
	vi.stubGlobal("matchMedia", () => ({
		matches: dark,
		addEventListener: () => {},
	}));

describe("theme", () => {
	beforeEach(() => {
		localStorage.clear();
		delete document.documentElement.dataset.theme;
		delete document.documentElement.dataset.black;
	});
	afterEach(() => vi.unstubAllGlobals());

	test("follows the system setting until the user chooses", () => {
		expect(currentTheme()).toBe("light");
		systemDark(true);
		expect(currentTheme()).toBe("dark");
		setTheme("light");
		expect(currentTheme()).toBe("light");
		expect(localStorage.getItem("inkroom.theme")).toBe("light");
	});

	test("initTheme and setTheme mark the document", () => {
		systemDark(true);
		initTheme();
		expect(document.documentElement.dataset.theme).toBe("dark");
		setTheme("light");
		expect(document.documentElement.dataset.theme).toBe("light");
	});

	test("initTheme and setTheme sync the theme-color meta tag", () => {
		document.head.innerHTML =
			'<meta name="theme-color" content="#f7f7f9" media="(prefers-color-scheme: light)">' +
			'<meta name="theme-color" content="#0e0f13" media="(prefers-color-scheme: dark)">';
		try {
			systemDark(true);
			initTheme();
			let metas = [...document.querySelectorAll('meta[name="theme-color"]')];
			expect(metas).toHaveLength(1);
			expect(metas[0].getAttribute("content")).toBe("#0e0f13");
			expect(metas[0].hasAttribute("media")).toBe(false);

			setTheme("light");
			metas = [...document.querySelectorAll('meta[name="theme-color"]')];
			expect(metas).toHaveLength(1);
			expect(metas[0].getAttribute("content")).toBe("#f7f7f9");
		} finally {
			document.head.innerHTML = "";
		}
	});

	test("in dark mode default black ink shows as the light violet of the logo and white as black (R-026)", () => {
		expect(displayColor("#111111", "dark")).toBe("#8f8fff");
		expect(displayColor("#FFFFFF", "dark")).toBe("#111111");
		expect(displayColor("#d32f2f", "dark")).toBe("#d32f2f");
		expect(displayColor("#111111", "light")).toBe("#111111");
		expect(displayColor("#ffffff", "light")).toBe("#ffffff");
	});

	test("black is a variant of dark, remembered on the device (R-160)", () => {
		document.head.innerHTML = '<meta name="theme-color" content="#f7f7f9">';
		try {
			setTheme("black");
			expect(currentLook()).toBe("black");
			expect(currentTheme()).toBe("dark"); // the ink and the logo work as in dark
			expect(document.documentElement.dataset.theme).toBe("dark");
			expect(document.documentElement.dataset.black).toBe("");
			expect(localStorage.getItem("inkroom.theme")).toBe("black");
			const meta = () => document.querySelector('meta[name="theme-color"]');
			expect(meta()?.getAttribute("content")).toBe("#000000");
			setTheme("dark");
			expect(document.documentElement.dataset.black).toBeUndefined();
			expect(meta()?.getAttribute("content")).toBe("#0e0f13");
		} finally {
			document.head.innerHTML = "";
		}
	});

	test("the system setting never turns black on by itself (R-160)", () => {
		systemDark(true);
		expect(currentLook()).toBe("dark");
	});

	const open = (root: HTMLElement) =>
		act(() =>
			(
				root.querySelector('[aria-label="toggle theme"]') as HTMLButtonElement
			).click(),
		);
	const items = (root: HTMLElement) => [
		...root.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'),
	];
	const pick = (root: HTMLElement, name: string) => {
		open(root);
		act(() =>
			items(root)
				.find((b) => b.textContent === name)
				?.click(),
		);
	};

	test("the theme button offers light, dark and black and remembers the pick", () => {
		const root = document.createElement("div");
		document.body.appendChild(root);
		try {
			act(() => render(<ThemeToggle />, root));
			expect(items(root)).toHaveLength(0);
			open(root);
			expect(items(root).map((b) => b.textContent)).toEqual([
				"Jasny",
				"Ciemny",
				"Czarny (OLED)",
			]);
			expect(items(root).map((b) => b.getAttribute("aria-checked"))).toEqual([
				"true",
				"false",
				"false",
			]);
			act(() => items(root)[2].click());
			expect(items(root)).toHaveLength(0);
			expect(currentLook()).toBe("black");
			pick(root, "Jasny");
			expect(currentLook()).toBe("light");
		} finally {
			render(null, root);
			root.remove();
		}
	});

	test("on the board page the theme switches at once: a full-page view transition would snapshot the two full-screen canvases", () => {
		const doc = document as unknown as {
			startViewTransition?: (cb: () => Promise<void>) => unknown;
		};
		const vt = vi.fn((cb: () => Promise<void>) => {
			void cb();
			return {};
		});
		doc.startViewTransition = vt;
		const root = document.createElement("div");
		document.body.appendChild(root);
		try {
			const boardCanvas = document.createElement("canvas");
			boardCanvas.id = "board";
			document.body.appendChild(boardCanvas);
			act(() => render(<ThemeToggle />, root));
			pick(root, "Ciemny");
			// at once on the board, no transition snapshotting the canvases
			expect(document.documentElement.dataset.theme).toBe("dark");
			expect(vt).not.toHaveBeenCalled();
			boardCanvas.remove();
			pick(root, "Jasny");
			// elsewhere the cross-fade stays
			expect(vt).toHaveBeenCalledTimes(1);
			expect(currentTheme()).toBe("light");
		} finally {
			delete doc.startViewTransition;
			render(null, root);
			document.body.innerHTML = "";
		}
	});
});
