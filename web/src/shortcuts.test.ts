import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Settings } from "./board/controller";
import {
	applyToolShortcut,
	colorForKey,
	dropsSelection,
	historyAction,
	resetShortcuts,
	setShortcut,
	toolKey,
} from "./shortcuts";

beforeEach(() => {
	localStorage.clear();
	resetShortcuts();
});

const fresh = (tool: Settings["tool"] = "pen"): Settings => ({
	tool,
	color: "#111",
	size: 4,
});
const key = (code: string, extra: Partial<KeyboardEvent> = {}) =>
	({
		code,
		ctrlKey: false,
		metaKey: false,
		altKey: false,
		...extra,
	}) as KeyboardEvent;

describe("tool shortcuts (R-030)", () => {
	test.each([
		["KeyF", "pen"],
		["KeyH", "highlighter"],
		["KeyT", "text"],
		["KeyM", "pan"],
		["KeyQ", "select"],
		["Escape", "select"],
		["KeyE", "eraser"],
		["KeyL", "line"],
		["KeyK", "shape"],
		["KeyP", "laser"],
	] as const)("%s switches to %s", (code, tool) => {
		const s = fresh("eraser");
		expect(applyToolShortcut(key(code), s)).toBe(true);
		expect(s.tool).toBe(tool);
	});

	test("K picks the shape tool and keeps the shape chosen before", () => {
		const s = fresh("pen");
		s.shape = "rhombus";
		applyToolShortcut(key("KeyK"), s);
		expect(s.tool).toBe("shape");
		expect(s.shape).toBe("rhombus");
	});

	test("K while the shape tool is active changes nothing", () => {
		const s = fresh("shape");
		s.shape = "trapezoid";
		expect(applyToolShortcut(key("KeyK"), s)).toBe(true);
		expect(s.tool).toBe("shape");
		expect(s.shape).toBe("trapezoid");
	});

	test("other keys, and keys held with Ctrl, Cmd or Alt, are left alone", () => {
		const s = fresh();
		expect(applyToolShortcut(key("KeyW"), s)).toBe(false);
		expect(applyToolShortcut(key("KeyE", { ctrlKey: true }), s)).toBe(false);
		expect(applyToolShortcut(key("KeyE", { metaKey: true }), s)).toBe(false);
		expect(applyToolShortcut(key("KeyE", { altKey: true }), s)).toBe(false);
		expect(s.tool).toBe("pen");
	});

	test("the tools have labelled keys", () => {
		expect(toolKey("pen")?.label).toBe("F");
		expect(toolKey("highlighter")?.label).toBe("H");
		expect(toolKey("select")?.label).toBe("Q"); // Esc still cancels, but Q is the key of the tool
		expect(toolKey("shape")?.label).toBe("K");
	});

	describe("what happens to the selection", () => {
		test("Escape cancels the selection and picks Select", () => {
			const s = fresh("shape");
			const drop = vi.fn();
			applyToolShortcut(key("Escape"), s, drop);
			expect(drop).toHaveBeenCalledOnce();
			expect(s.tool).toBe("select");
		});

		test("picking a drawing tool drops the selection, so a new drawing starts clean", () => {
			for (const code of ["KeyF", "KeyH", "KeyT", "KeyL", "KeyK"]) {
				const drop = vi.fn();
				applyToolShortcut(key(code), fresh("select"), drop);
				expect(drop).toHaveBeenCalledOnce();
			}
		});

		test("the eraser and the hand keep the selection", () => {
			for (const code of ["KeyE", "KeyM"]) {
				const drop = vi.fn();
				applyToolShortcut(key(code), fresh("select"), drop);
				expect(drop).not.toHaveBeenCalled();
			}
		});

		test("dropsSelection tells which tools start a new drawing", () => {
			for (const t of ["pen", "highlighter", "line", "shape", "text"] as const)
				expect(dropsSelection(t)).toBe(true);
			for (const t of ["select", "eraser", "pan", "laser"] as const)
				expect(dropsSelection(t)).toBe(false);
		});

		test("without a callback nothing breaks", () => {
			expect(() =>
				applyToolShortcut(key("Escape"), fresh("pen")),
			).not.toThrow();
		});
	});
});

describe("own shortcuts", () => {
	test("a tool can be given another key, and the old one stops working", () => {
		expect(setShortcut("pen", "KeyG")).toEqual({ ok: true });
		const s = fresh("eraser");
		expect(applyToolShortcut(key("KeyG"), s)).toBe(true);
		expect(s.tool).toBe("pen");
		expect(applyToolShortcut(key("KeyF"), fresh("eraser"))).toBe(false);
		expect(toolKey("pen")).toEqual({ code: "KeyG", label: "G" });
	});

	test("a key of another tool is refused and says whose it is", () => {
		expect(setShortcut("pen", "KeyE")).toEqual({ ok: false, taken: "eraser" });
		expect(setShortcut("pen", "KeyH")).toEqual({
			ok: false,
			taken: "highlighter",
		});
		expect(toolKey("pen")?.label).toBe("F");
	});

	test("highlighter shortcut can be rebound independently", () => {
		expect(setShortcut("highlighter", "KeyZ")).toEqual({ ok: true });
		expect(toolKey("highlighter")?.label).toBe("Z");
		const s = fresh("pen");
		expect(applyToolShortcut(key("KeyZ"), s)).toBe(true);
		expect(s.tool).toBe("highlighter");
	});

	test("the keys that do something else are not offered", () => {
		for (const code of [
			"Escape",
			"Backspace",
			"Delete",
			"Enter",
			"Tab",
			"ShiftLeft",
			"ControlLeft",
		])
			expect(setShortcut("pen", code)).toEqual({ ok: false, reserved: true });
	});

	test("digits and other keys have a readable label", () => {
		setShortcut("pen", "Digit3");
		setShortcut("line", "Numpad7");
		setShortcut("text", "BracketLeft");
		expect(toolKey("pen")?.label).toBe("3");
		expect(toolKey("line")?.label).toBe("Num 7");
		expect(toolKey("text")?.label).toBe("BracketLeft");
	});

	test("the choice is kept on this device and read again", () => {
		setShortcut("pen", "KeyG");
		expect(
			JSON.parse(localStorage.getItem("inkroom.shortcuts") ?? "{}"),
		).toEqual({ pen: "KeyG" });
		resetShortcuts(true); // forget what is in memory, as after a reload
		expect(toolKey("pen")?.code).toBe("KeyG");
	});

	test("damaged or foreign saved data is ignored", () => {
		localStorage.setItem(
			"inkroom.shortcuts",
			'{"pen":5,"nonsense":"KeyX","text":"Escape"}',
		);
		resetShortcuts(true);
		expect(toolKey("pen")?.code).toBe("KeyF");
		expect(toolKey("text")?.code).toBe("KeyT");
		localStorage.setItem("inkroom.shortcuts", "not json");
		resetShortcuts(true);
		expect(toolKey("pen")?.code).toBe("KeyF");
	});

	test("reset brings every default back and forgets the saved ones", () => {
		setShortcut("pen", "KeyG");
		resetShortcuts();
		expect(toolKey("pen")?.code).toBe("KeyF");
		expect(localStorage.getItem("inkroom.shortcuts")).toBeNull();
	});

	test("Escape always cancels the selection, whatever the keys", () => {
		setShortcut("select", "KeyW");
		const drop = vi.fn();
		const s = fresh("pen");
		applyToolShortcut(key("Escape"), s, drop);
		expect(s.tool).toBe("select");
		expect(drop).toHaveBeenCalledOnce();
	});
});

describe("colour keys (R-079)", () => {
	const quick = ["#111111", "#d32f2f", "#1976d2"];
	test.each([
		["Digit1", "#111111"],
		["Digit2", "#d32f2f"],
		["Digit3", "#1976d2"],
		["Digit4", "#ff7043"],
	])("%s picks the colour of its slot", (code, color) => {
		expect(colorForKey(key(code), quick, "#ff7043")).toBe(color);
	});

	test("the fourth key does nothing until a colour was kept there", () => {
		expect(colorForKey(key("Digit4"), quick, null)).toBeNull();
	});

	test("other keys, and digits with Ctrl, Alt or Cmd, are left alone", () => {
		expect(colorForKey(key("Digit5"), quick, "#ff7043")).toBeNull();
		expect(colorForKey(key("KeyA"), quick, "#ff7043")).toBeNull();
		expect(
			colorForKey(key("Digit1", { ctrlKey: true }), quick, null),
		).toBeNull();
		expect(
			colorForKey(key("Digit1", { altKey: true }), quick, null),
		).toBeNull();
		expect(
			colorForKey(key("Digit1", { metaKey: true }), quick, null),
		).toBeNull();
	});
});

describe("shortcuts kept on the account (R-086)", () => {
	test("a change or a reset tells the sync listener the whole set", async () => {
		const { setShortcutSync } = await import("./shortcuts");
		const seen: Record<string, string>[] = [];
		setShortcutSync((m) => seen.push(m));
		setShortcut("pen", "KeyJ");
		setShortcut("eraser", "KeyX");
		resetShortcuts();
		setShortcutSync(null);
		expect(seen).toEqual([
			{ pen: "KeyJ" },
			{ pen: "KeyJ", eraser: "KeyX" },
			{},
		]);
	});

	test("importing replaces the keys, drops reserved and unknown ones, and does not echo back", async () => {
		const { importShortcuts, exportShortcuts, setShortcutSync } = await import(
			"./shortcuts"
		);
		const seen: unknown[] = [];
		setShortcutSync((m) => seen.push(m));
		setShortcut("pen", "KeyJ");
		seen.length = 0;
		importShortcuts({ eraser: "KeyX", pen: "Escape", nonsense: "KeyZ" });
		setShortcutSync(null);
		expect(exportShortcuts()).toEqual({ eraser: "KeyX" });
		expect(toolKey("pen")?.code).toBe("KeyF");
		expect(toolKey("eraser")?.code).toBe("KeyX");
		expect(seen).toEqual([]);
		expect(
			JSON.parse(localStorage.getItem("inkroom.shortcuts") ?? "{}"),
		).toEqual({
			eraser: "KeyX",
		});
	});
});

describe("undo and redo shortcuts (R-008, R-030)", () => {
	test.each([
		["Ctrl+z", "KeyZ", { key: "z", ctrlKey: true, shiftKey: false }, "undo"],
		["Cmd+z", "KeyZ", { key: "z", metaKey: true, shiftKey: false }, "undo"],
		[
			"Ctrl+Z (CapsLock)",
			"KeyZ",
			{ key: "Z", ctrlKey: true, shiftKey: false },
			"undo",
		],
		[
			"Ctrl+Shift+Z",
			"KeyZ",
			{ key: "Z", ctrlKey: true, shiftKey: true },
			"redo",
		],
		[
			"Cmd+Shift+Z",
			"KeyZ",
			{ key: "Z", metaKey: true, shiftKey: true },
			"redo",
		],
		["Ctrl+y", "KeyY", { key: "y", ctrlKey: true, shiftKey: false }, "redo"],
		["Cmd+y", "KeyY", { key: "y", metaKey: true, shiftKey: false }, "redo"],
		[
			"Ctrl+Y (CapsLock)",
			"KeyY",
			{ key: "Y", ctrlKey: true, shiftKey: false },
			"redo",
		],
		[
			"repeated Ctrl+z",
			"KeyZ",
			{ key: "z", ctrlKey: true, shiftKey: false, repeat: true },
			"undo",
		],
		[
			"repeated Ctrl+Shift+Z",
			"KeyZ",
			{ key: "Z", ctrlKey: true, shiftKey: true, repeat: true },
			"redo",
		],
		[
			"repeated Ctrl+y",
			"KeyY",
			{ key: "y", ctrlKey: true, shiftKey: false, repeat: true },
			"redo",
		],
		[
			"QWERTZ Ctrl+y (code KeyZ, key y)",
			"KeyZ",
			{ key: "y", ctrlKey: true, shiftKey: false },
			"redo",
		],
		[
			"QWERTZ Ctrl+z (code KeyY, key z)",
			"KeyY",
			{ key: "z", ctrlKey: true, shiftKey: false },
			"undo",
		],
		[
			"non-Latin Ctrl+y (code KeyY, key н)",
			"KeyY",
			{ key: "н", ctrlKey: true, shiftKey: false },
			"redo",
		],
		[
			"non-Latin Ctrl+z (code KeyZ, key я)",
			"KeyZ",
			{ key: "я", ctrlKey: true, shiftKey: false },
			"undo",
		],
		[
			"non-Latin Ctrl+Shift+Z (code KeyZ, key Я)",
			"KeyZ",
			{ key: "Я", ctrlKey: true, shiftKey: true },
			"redo",
		],
	] as const)("%s", (_label, code, extra, expected) => {
		expect(historyAction(key(code, extra))).toBe(expected);
	});

	test.each([
		["Ctrl+Shift+Y", "KeyY", { key: "Y", ctrlKey: true, shiftKey: true }],
		[
			"Ctrl+Alt+z (AltGr)",
			"KeyZ",
			{ key: "z", ctrlKey: true, altKey: true, shiftKey: false },
		],
		[
			"Ctrl+Alt+y (AltGr)",
			"KeyY",
			{ key: "y", ctrlKey: true, altKey: true, shiftKey: false },
		],
		["plain z", "KeyZ", { key: "z", shiftKey: false }],
		["plain y", "KeyY", { key: "y", shiftKey: false }],
		["Alt+z", "KeyZ", { key: "z", altKey: true, shiftKey: false }],
		["Alt+y", "KeyY", { key: "y", altKey: true, shiftKey: false }],
	] as const)("%s is ignored (null)", (_label, code, extra) => {
		expect(historyAction(key(code, extra))).toBeNull();
	});
});
