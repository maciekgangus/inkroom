import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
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

	test("the toggle button switches the theme and remembers it", () => {
		const root = document.createElement("div");
		act(() => render(<ThemeToggle />, root));
		const button = () =>
			root.querySelector('[aria-label="toggle theme"]') as HTMLButtonElement;
		expect(button().getAttribute("aria-pressed")).toBe("false");
		act(() => button().click());
		expect(document.documentElement.dataset.theme).toBe("dark");
		expect(button().getAttribute("aria-pressed")).toBe("true");
		expect(localStorage.getItem("inkroom.theme")).toBe("dark");
		act(() => button().click());
		expect(currentTheme()).toBe("light");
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
		try {
			const boardCanvas = document.createElement("canvas");
			boardCanvas.id = "board";
			document.body.appendChild(boardCanvas);
			const root = document.createElement("div");
			act(() => render(<ThemeToggle />, root));
			const button = () =>
				root.querySelector('[aria-label="toggle theme"]') as HTMLButtonElement;
			act(() => button().click());
			// at once on the board, no transition snapshotting the canvases
			expect(document.documentElement.dataset.theme).toBe("dark");
			expect(vt).not.toHaveBeenCalled();
			boardCanvas.remove();
			act(() => button().click());
			// elsewhere the cross-fade stays
			expect(vt).toHaveBeenCalledTimes(1);
			expect(currentTheme()).toBe("light");
		} finally {
			delete doc.startViewTransition;
			document.body.innerHTML = "";
		}
	});
});
