import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Stroke } from "./board/board";
import type { StylePatch } from "./board/style";
import { PropertiesPanel } from "./properties-panel";

const COLORS = ["#111111", "#d32f2f", "#1976d2", "#388e3c", "#f57c00"];
const base = { id: "e", authorId: "a", color: "#111111", size: 5, z: 0 };
const pts = (...p: [number, number][]) =>
	p.map(([x, y]) => [x, y, 0.5] as [number, number, number]);
const freehand: Stroke = { ...base, points: pts([0, 0], [5, 5]) };
const rect: Stroke = { ...base, kind: "rect", points: pts([0, 0], [5, 5]) };
const text: Stroke = { ...base, kind: "text", text: "hi", points: pts([0, 0]) };
const image: Stroke = {
	...base,
	kind: "image",
	src: "x",
	points: pts([0, 0], [5, 5]),
};

describe("PropertiesPanel", () => {
	let root: HTMLElement;
	let onChange: (patch: StylePatch) => void;
	let onPreview: (patch: StylePatch) => void;

	const mount = (elements: Stroke[]) => {
		render(
			<PropertiesPanel
				elements={elements}
				colors={COLORS}
				onChange={onChange}
				onPreview={onPreview}
			/>,
			root,
		);
	};
	const btn = (label: string) =>
		root.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement | null;
	const has = (label: string) => btn(label) !== null;
	const slider = (label: string) =>
		root.querySelector(
			`input[type="range"][aria-label="${label}"]`,
		) as HTMLInputElement | null;
	const move = (
		el: HTMLInputElement,
		value: number,
		event: "input" | "change",
	) => {
		el.value = String(value);
		el.dispatchEvent(new Event(event, { bubbles: true }));
	};

	beforeEach(() => {
		root = document.createElement("div");
		onChange = vi.fn();
		onPreview = vi.fn();
	});

	test("shows nothing when nothing is selected", () => {
		mount([]);
		expect(root.querySelector(".properties")).toBeNull();
	});

	test("a freehand stroke offers colour, width, opacity and line style, but no fill", () => {
		mount([freehand]);
		expect(has("prop color #d32f2f")).toBe(true);
		expect(slider("prop size")).not.toBeNull();
		expect(slider("prop opacity")).not.toBeNull();
		expect(has("prop dash dashed")).toBe(true);
		expect(has("prop fill none")).toBe(false);
	});

	test("a line offers its heads: none, at the end, at both ends (R-156)", () => {
		const line = { ...rect, kind: "line", arrow: "end" } as Stroke;
		mount([line]);
		expect(btn("prop arrow end")?.getAttribute("aria-pressed")).toBe("true");
		btn("prop arrow both")?.click();
		expect(onChange).toHaveBeenLastCalledWith({ arrow: "both" });
		btn("prop arrow none")?.click();
		expect(onChange).toHaveBeenLastCalledWith({ arrow: "none" });
		mount([rect]);
		expect(has("prop arrow end")).toBe(false);
	});

	test("a coordinate system offers a switch for the numbers on its marks", () => {
		const axes = { ...rect, kind: "axes" } as Stroke;
		mount([axes]);
		const sw = root.querySelector(
			'[aria-label="prop numbers"]',
		) as HTMLButtonElement;
		expect(sw).not.toBeNull();
		expect(sw.getAttribute("aria-pressed")).toBe("false");
		sw.click();
		expect(onChange).toHaveBeenCalledWith({ numbered: true });
	});

	test("the switch shows it is on, and is not there for other shapes", () => {
		mount([{ ...rect, kind: "axes", numbered: true } as Stroke]);
		const sw = root.querySelector('[aria-label="prop numbers"]');
		expect(sw?.getAttribute("aria-pressed")).toBe("true");
		mount([rect]);
		expect(root.querySelector('[aria-label="prop numbers"]')).toBeNull();
	});

	describe("a coordinate plane (R-084)", () => {
		const plane = {
			...rect,
			kind: "plane",
			numbered: true,
			points: pts([0, 0], [400, 400]),
		} as Stroke;

		test("offers the grid, the axes and the numbers, and the size of a cell", () => {
			mount([plane]);
			expect(has("prop grid")).toBe(true);
			expect(has("prop axes")).toBe(true);
			expect(has("prop numbering numbers")).toBe(true);
			expect(has("prop numbering pi")).toBe(true);
			expect(has("prop numbering none")).toBe(true);
			expect(has("prop numbers")).toBe(false); // the plane has its own three
			expect(slider("prop cell")).not.toBeNull();
			expect(btn("prop grid")?.getAttribute("aria-pressed")).toBe("true");
			expect(btn("prop numbering numbers")?.getAttribute("aria-pressed")).toBe(
				"true",
			);
		});

		test("switching the grid and the axes off asks for exactly that", () => {
			mount([plane]);
			act(() => btn("prop grid")?.click());
			expect(onChange).toHaveBeenLastCalledWith({ grid: false });
			act(() => btn("prop axes")?.click());
			expect(onChange).toHaveBeenLastCalledWith({ showAxes: false });
		});

		test("the numbering is chosen from numbers, π and none", () => {
			mount([plane]);
			act(() => btn("prop numbering pi")?.click());
			expect(onChange).toHaveBeenLastCalledWith({ numbering: "pi" });
			act(() => btn("prop numbering none")?.click());
			expect(onChange).toHaveBeenLastCalledWith({ numbering: "none" });
		});

		test("the one that is on is marked", () => {
			mount([{ ...plane, pi: true }]);
			expect(btn("prop numbering pi")?.getAttribute("aria-pressed")).toBe(
				"true",
			);
			expect(btn("prop numbering numbers")?.getAttribute("aria-pressed")).toBe(
				"false",
			);
		});

		test("the size of a cell is a slider", () => {
			mount([plane]);
			const s = slider("prop cell") as HTMLInputElement;
			act(() => move(s, 80, "change"));
			expect(onChange).toHaveBeenLastCalledWith({ cell: 80 });
		});

		test("an ordinary shape has none of it", () => {
			mount([rect]);
			expect(has("prop grid")).toBe(false);
			expect(slider("prop cell")).toBeNull();
		});
	});

	describe("points on a function graph (R-162)", () => {
		const fn = {
			id: "f",
			k: "quad",
			c: [1, 0, -4],
			color: "#d32f2f",
			w: 2,
		};
		const mark = { id: "m", name: "A", f: "f", kind: "zero", x: 2, n: 1 };
		const plane = (extra: Record<string, unknown> = {}) =>
			({
				...rect,
				kind: "plane",
				numbered: true,
				points: pts([0, 0], [480, 480]),
				fns: [fn],
				...extra,
			}) as Stroke;
		const last = (): StylePatch =>
			(onChange as ReturnType<typeof vi.fn>).mock.lastCall?.[0] ?? {};

		test("a plane with a function offers to put points, one without does not", () => {
			const onPoints = vi.fn();
			const show = (el: Stroke) =>
				render(
					<PropertiesPanel
						elements={[el]}
						colors={COLORS}
						onChange={onChange}
						onPoints={onPoints}
					/>,
					root,
				);
			show(plane({ fns: undefined }));
			expect(has("fn points")).toBe(false);
			show(plane());
			act(() => btn("fn points")?.click());
			expect(onPoints).toHaveBeenCalled();
		});

		test("each point is listed with its place and coordinates", () => {
			mount([plane({ fnPoints: [mark] })]);
			expect(root.textContent).toContain("Miejsce zerowe");
			expect(root.textContent).toContain("(2, 0)");
		});

		test("a point whose place is gone says so", () => {
			mount([plane({ fnPoints: [mark], fns: [{ ...fn, c: [1, 0, 4] }] })]);
			expect(root.textContent).toContain("nie ma teraz takiego miejsca");
		});

		test("its letter can be changed, its coordinates hidden and it can be removed", () => {
			mount([plane({ fnPoints: [mark] })]);
			const name = root.querySelector<HTMLInputElement>(
				'[aria-label="point m name"]',
			) as HTMLInputElement;
			name.value = "P";
			act(() => {
				name.dispatchEvent(new Event("change", { bubbles: true }));
			});
			expect(last().fnPoints).toEqual([{ ...mark, name: "P" }]);
			act(() => btn("point m coords")?.click());
			expect(last().fnPoints).toEqual([{ ...mark, hide: true }]);
			act(() => btn("point m remove")?.click());
			expect(last().fnPoints).toEqual([]);
		});
	});

	describe("functions on a coordinate plane (R-092)", () => {
		const plane = {
			...rect,
			kind: "plane",
			numbered: true,
			points: pts([0, 0], [400, 400]),
		} as Stroke;
		const f1 = { id: "f1", k: "linear", c: [2, -1], color: "#d32f2f", w: 2 };
		const f2 = {
			id: "f2",
			k: "quad",
			c: [1, 0, -4],
			color: "#1976d2",
			w: 2,
		};
		const lastPatch = (fn: unknown): StylePatch =>
			(fn as ReturnType<typeof vi.fn>).mock.lastCall?.[0] ?? {};
		const withFns = (...fns: unknown[]) => ({ ...plane, fns }) as Stroke;
		const input = (label: string) =>
			root.querySelector<HTMLInputElement>(`[aria-label="${label}"]`);
		const type = (el: HTMLInputElement, v: number) => {
			el.value = String(v);
			el.dispatchEvent(new Event("change", { bubbles: true }));
		};

		test("a plane offers to add a function, an ordinary shape does not", () => {
			mount([plane]);
			expect(has("fn add")).toBe(true);
			mount([rect]);
			expect(has("fn add")).toBe(false);
		});

		test("the add button lists the presets and picking one adds a function with its own colour", () => {
			mount([plane]);
			act(() => btn("fn add")?.click());
			expect(has("fn add sin")).toBe(true);
			expect(has("fn add hom")).toBe(true);
			act(() => btn("fn add linear")?.click());
			const patch = (onChange as ReturnType<typeof vi.fn>).mock
				.lastCall?.[0] as StylePatch;
			expect(patch.fns).toHaveLength(1);
			expect(patch.fns?.[0]).toMatchObject({ k: "linear", c: [1, 0] });
			expect(patch.fns?.[0].id).toBeTruthy();
		});

		test("a second function gets another colour than the first", () => {
			mount([withFns(f1)]);
			act(() => btn("fn add")?.click());
			act(() => btn("fn add abs")?.click());
			const fns = lastPatch(onChange).fns;
			expect(fns).toHaveLength(2);
			expect(fns?.[1].color).not.toBe(fns?.[0].color);
		});

		test("each function shows its formula and its coefficients in fields and sliders", () => {
			mount([withFns(f1, f2)]);
			// Every coefficient is written with its value, so a change in any of them is seen.
			expect(root.textContent).toContain("y = 2·x − 1");
			expect(root.textContent).toContain("y = 1·x² + 0·x − 4");
			expect(input("fn f1 coef 0")?.value).toBe("2");
			expect(input("fn f1 coef 1")?.value).toBe("-1");
			expect(input("fn f2 coef 2")?.value).toBe("-4");
			expect(slider("fn f1 slider 0")).not.toBeNull();
		});

		describe("a formula of one's own (R-155)", () => {
			const own = {
				id: "f1",
				k: "expr",
				c: [],
				e: "x^2",
				color: "#d32f2f",
				w: 2,
			};
			const write = (el: HTMLInputElement, v: string, ev = "change") => {
				el.value = v;
				el.dispatchEvent(new Event(ev, { bubbles: true }));
			};

			test("is the last preset and starts from x^2", () => {
				mount([plane]);
				act(() => btn("fn add")?.click());
				act(() => btn("fn add expr")?.click());
				expect(lastPatch(onChange).fns?.[0]).toMatchObject({
					k: "expr",
					e: "x^2",
					c: [],
				});
			});

			test("has a formula field instead of coefficients", () => {
				mount([withFns(own)]);
				expect(input("fn f1 expr")?.value).toBe("x^2");
				expect(input("fn f1 coef 0")).toBeNull();
			});

			test("a good formula is shown live and kept when the field is left", () => {
				mount([withFns(own)]);
				const field = input("fn f1 expr") as HTMLInputElement;
				act(() => write(field, "x^3 - 3x", "input"));
				expect(lastPatch(onPreview).fns?.[0].e).toBe("x^3 - 3x");
				act(() => write(field, "x^3 - 3x"));
				expect(lastPatch(onChange).fns?.[0].e).toBe("x^3 - 3x");
			});

			test("a broken formula says what is wrong and is not kept", () => {
				mount([withFns(own)]);
				const field = input("fn f1 expr") as HTMLInputElement;
				act(() => write(field, "2(x + 1", "input"));
				expect(root.textContent).toContain("Brakuje nawiasu )");
				act(() => write(field, "2(x + 1"));
				expect(onChange).not.toHaveBeenCalled();
			});

			test("a domain from … to … cuts the curve; empty fields take it away", () => {
				mount([withFns(own)]);
				act(() => write(input("fn f1 dom 0") as HTMLInputElement, "0"));
				expect(lastPatch(onChange).fns?.[0].dom).toEqual([0, 10000]);
				mount([withFns({ ...own, dom: [0, 10000] })]);
				act(() => write(input("fn f1 dom 1") as HTMLInputElement, "2,5"));
				expect(lastPatch(onChange).fns?.[0].dom).toEqual([0, 2.5]);
				mount([withFns({ ...own, dom: [0, 2.5] })]);
				act(() => write(input("fn f1 dom 0") as HTMLInputElement, ""));
				expect(lastPatch(onChange).fns?.[0].dom).toEqual([-10000, 2.5]);
				mount([withFns({ ...own, dom: [-10000, 2.5] })]);
				act(() => write(input("fn f1 dom 1") as HTMLInputElement, ""));
				expect(lastPatch(onChange).fns?.[0].dom).toBeUndefined();
			});

			test("an empty domain (from after to) is not kept", () => {
				mount([withFns({ ...own, dom: [0, 2] })]);
				act(() => write(input("fn f1 dom 0") as HTMLInputElement, "3"));
				expect(onChange).not.toHaveBeenCalled();
			});
		});

		test("the formula follows the coefficients while a slider moves", () => {
			mount([withFns(f1)]);
			expect(root.querySelector(".fn-formula")?.textContent).toBe(
				"y = 2·x − 1",
			);
			act(() => move(slider("fn f1 slider 1") as HTMLInputElement, 5, "input"));
			expect(lastPatch(onPreview).fns?.[0].c).toEqual([2, 5]);
		});

		test("the colour of a curve is behind its dot: the row is closed until the dot is pressed", () => {
			mount([withFns(f1)]);
			expect(root.querySelector(".fn-colors-wrap.open")).toBeNull();
			act(() => btn("fn f1 colors")?.click());
			expect(root.querySelector(".fn-colors-wrap.open")).not.toBeNull();
		});

		test("the colours of a curve are the same row as the colours of the plane: seven tiles and the tile for any other colour", () => {
			mount([withFns(f1)]);
			const curve = root.querySelector(".fn .palette-grid") as HTMLElement;
			const top = root.querySelector(
				".panel-body > .prop-group .palette-grid",
			) as HTMLElement;
			expect(curve.querySelectorAll(".swatch:not(.custom)")).toHaveLength(7);
			expect(curve.querySelectorAll(".swatch.custom")).toHaveLength(1);
			// The same row as at the top (ColorRow), only with the colours of curves.
			expect(curve.className).toBe(top.className);
			expect(btn("fn f1 color custom")).not.toBeNull();
		});

		test("pressing a colour of the curve shuts the row; the picker of its own colour does not", () => {
			mount([withFns(f1)]);
			act(() => btn("fn f1 colors")?.click());
			expect(root.querySelector(".fn-colors-wrap.open")).not.toBeNull();
			act(() => btn("fn f1 color custom")?.click());
			expect(root.querySelector(".fn-colors-wrap.open")).not.toBeNull();
			act(() => btn("fn f1 color #388e3c")?.click());
			expect(root.querySelector(".fn-colors-wrap.open")).toBeNull();
		});

		test("a coordinate plane has a wide menu for its formulas, the other objects a narrower one", () => {
			mount([withFns(f1)]);
			expect(root.querySelector(".properties.wide")).not.toBeNull();
			render(null, root);
			mount([freehand]);
			expect(root.querySelector(".properties.wide")).toBeNull();
		});

		test("typing a coefficient changes only that function and that number", () => {
			mount([withFns(f1, f2)]);
			act(() => type(input("fn f2 coef 1") as HTMLInputElement, 3));
			const fns = lastPatch(onChange).fns;
			expect(fns?.[0]).toEqual(f1);
			expect(fns?.[1].c).toEqual([1, 3, -4]);
		});

		test("typing a fractional coefficient accepts comma and snaps to hundredths (0.01)", () => {
			document.body.replaceChildren(root);
			act(() => mount([withFns(f1)]));
			const field = input("fn f1 coef 0") as HTMLInputElement;
			expect(slider("fn f1 slider 0")?.step).toBe("0.1");
			act(() => {
				field.focus();
				field.value = "0,256";
				field.dispatchEvent(new Event("input", { bubbles: true }));
				field.dispatchEvent(
					new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
				);
			});
			expect(onChange).toHaveBeenCalledOnce();
			expect(lastPatch(onChange).fns?.[0].c).toEqual([0.26, -1]);
			expect(field.value).toBe("0.26");
		});

		test("switching a quadratic to vertex form rounds coefficients to hundredths (0.01)", () => {
			const f3 = {
				id: "f3",
				k: "quad" as const,
				c: [3, 2, 1],
				color: "#1976d2",
				w: 2,
			};
			mount([withFns(f3)]);
			act(() => btn("fn canon f3")?.click());
			expect(lastPatch(onChange).fns?.[0].c).toEqual([3, -0.33, 0.67]);
		});

		test("moving a slider is a preview, releasing it is the change", () => {
			mount([withFns(f1)]);
			const s = slider("fn f1 slider 0") as HTMLInputElement;
			act(() => move(s, 4, "input"));
			expect(lastPatch(onPreview).fns?.[0].c).toEqual([4, -1]);
			act(() => move(s, 4, "change"));
			expect(lastPatch(onChange).fns?.[0].c).toEqual([4, -1]);
		});

		test("a function is removed with its own button", () => {
			mount([withFns(f1, f2)]);
			act(() => btn("fn remove f1")?.click());
			expect(onChange).toHaveBeenLastCalledWith({ fns: [f2] });
		});

		test("a quadratic switches to the vertex form and back", () => {
			mount([withFns(f2)]);
			act(() => btn("fn canon f2")?.click());
			expect(onChange).toHaveBeenLastCalledWith({
				fns: [{ ...f2, canon: true }],
			});
			expect(has("fn canon f1")).toBe(false);
		});

		test("the colour and the width of a curve are its own", () => {
			mount([withFns(f1)]);
			act(() => btn("fn f1 colors")?.click());
			act(() => btn("fn f1 color #388e3c")?.click());
			expect(onChange).toHaveBeenLastCalledWith({
				fns: [{ ...f1, color: "#388e3c" }],
			});
			act(() => move(slider("fn f1 width") as HTMLInputElement, 6, "change"));
			expect(lastPatch(onChange).fns?.[0].w).toBe(6);
		});

		test("no more than the most allowed can be added", () => {
			const many = Array.from({ length: 8 }, (_, i) => ({
				...f1,
				id: `f${i}`,
			}));
			mount([withFns(...many)]);
			expect(btn("fn add")?.hasAttribute("disabled")).toBe(true);
		});
	});

	describe("the menu of an object (R-060)", () => {
		const anchor = { minX: 300, minY: 200, maxX: 500, maxY: 300 };
		const mountWith = (extra: Record<string, unknown>) =>
			render(
				<PropertiesPanel
					elements={[rect]}
					colors={COLORS}
					anchor={anchor}
					onChange={onChange}
					{...extra}
				/>,
				root,
			);
		const mouse = (el: Element, type: string, x: number, y: number) =>
			el.dispatchEvent(
				new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }),
			);

		describe("while a slider in it is being moved", () => {
			const place = () => {
				const el = root.querySelector(".properties") as HTMLElement;
				return { left: el.style.left, top: el.style.top };
			};
			const rangeOf = () =>
				root.querySelector(".properties input[type=range]") as HTMLInputElement;
			const grown = { minX: 300, minY: 120, maxX: 780, maxY: 520 };

			test("the menu stays where it was, however the object grows, and keeps the place after", async () => {
				vi.useFakeTimers();
				try {
					mountWith({});
					const before = place();
					act(() => {
						rangeOf().dispatchEvent(
							new PointerEvent("pointerdown", { bubbles: true }),
						);
					});
					// the object grows under the hand: its box moves the menu's natural place
					mountWith({ anchor: grown });
					expect(place()).toEqual(before);
					mountWith({ anchor: { ...grown, maxX: 1100 } });
					expect(place()).toEqual(before);
					// the hand lets go: after a moment the menu is still there, now as a move from its object
					act(() => {
						window.dispatchEvent(new PointerEvent("pointerup"));
						vi.advanceTimersByTime(100);
					});
					expect(place()).toEqual(before);
				} finally {
					vi.useRealTimers();
				}
			});

			test("the keys on a slider hold the menu too, until a pause", () => {
				vi.useFakeTimers();
				try {
					mountWith({});
					const before = place();
					act(() => {
						rangeOf().dispatchEvent(
							new KeyboardEvent("keydown", {
								key: "ArrowRight",
								bubbles: true,
							}),
						);
					});
					mountWith({ anchor: grown });
					expect(place()).toEqual(before);
					act(() => {
						vi.advanceTimersByTime(100);
					});
					expect(place()).toEqual(before);
				} finally {
					vi.useRealTimers();
				}
			});

			test("without a slider in hand the menu follows its object", () => {
				mountWith({});
				const before = place();
				mountWith({ anchor: grown });
				expect(place()).not.toEqual(before);
			});
		});

		test("closed, it leaves a small tile by the object that opens the menu again", () => {
			const onExpand = vi.fn();
			mountWith({ collapsed: true, onExpand });
			expect(root.querySelector(".properties")).toBeNull();
			const tile = root.querySelector(".panel-tile") as HTMLButtonElement;
			expect(tile).not.toBeNull();
			expect(tile.getAttribute("aria-label")).toBe("Pokaż menu obiektu");
			tile.click();
			expect(onExpand).toHaveBeenCalledTimes(1);
		});

		const at = (sel: string) => {
			const e = root.querySelector(sel) as HTMLElement;
			return [e.style.left, e.style.top];
		};

		test("the title is a handle: dragging it moves the menu", async () => {
			mountWith({});
			const home = at(".properties");
			const title = root.querySelector(".panel-title") as HTMLElement;
			await act(async () => void mouse(title, "pointerdown", 100, 100));
			await act(async () => void mouse(title, "pointermove", 130, 120));
			const moved = at(".properties");
			expect(parseFloat(moved[0]) - parseFloat(home[0])).toBe(30);
			expect(parseFloat(moved[1]) - parseFloat(home[1])).toBe(20);
			await act(async () => void mouse(title, "pointerup", 130, 120));
			await act(async () => void mouse(title, "pointermove", 200, 200));
			expect(at(".properties")).toEqual(moved);
		});

		test("the move is only for the moment: shut and opened again, the menu is back by its object", async () => {
			mountWith({});
			const home = at(".properties");
			const title = root.querySelector(".panel-title") as HTMLElement;
			await act(async () => void mouse(title, "pointerdown", 100, 100));
			await act(async () => void mouse(title, "pointermove", 160, 140));
			await act(async () => void mouse(title, "pointerup", 160, 140));
			expect(at(".properties")).not.toEqual(home);
			await act(async () => mountWith({ collapsed: true }));
			await act(async () => mountWith({ collapsed: false }));
			expect(at(".properties")).toEqual(home);
		});

		test("the tile stays where it is by the object", async () => {
			mountWith({ collapsed: true });
			const tile = at(".panel-tile");
			await act(async () => mountWith({ collapsed: false }));
			await act(async () => mountWith({ collapsed: true }));
			expect(at(".panel-tile")).toEqual(tile);
		});
	});

	describe("its place by the object (R-060)", () => {
		const px = (v: string) => parseFloat(v);
		const spot = (sel: string) => {
			const e = root.querySelector(sel) as HTMLElement;
			return { left: px(e.style.left), top: px(e.style.top) };
		};
		const mountAt = (anchor: object, collapsed = false) =>
			render(
				<PropertiesPanel
					elements={[rect]}
					colors={COLORS}
					anchor={anchor as never}
					collapsed={collapsed}
					onChange={onChange}
				/>,
				root,
			);

		test("the menu and the tile stand on the right of the object, level with its top", () => {
			mountAt({ minX: 300, minY: 200, maxX: 500, maxY: 300 });
			expect(spot(".properties").left).toBeGreaterThan(500);
			expect(spot(".properties").top).toBe(200);
			mountAt({ minX: 300, minY: 200, maxX: 500, maxY: 300 }, true);
			expect(spot(".panel-tile").left).toBeGreaterThan(500);
			expect(spot(".panel-tile").top).toBe(200);
		});

		test("on the left when there is no room on the right", () => {
			const a = {
				minX: innerWidth - 220,
				minY: 200,
				maxX: innerWidth - 20,
				maxY: 300,
			};
			mountAt(a);
			expect(spot(".properties").left).toBeLessThan(a.minX);
		});

		test("it moves with the object and is gone when the object is off the screen", async () => {
			mountAt({ minX: 300, minY: 200, maxX: 500, maxY: 300 });
			const here = spot(".properties");
			await act(async () =>
				mountAt({ minX: 400, minY: 200, maxX: 600, maxY: 300 }),
			);
			expect(spot(".properties").left - here.left).toBe(100);
			await act(async () =>
				mountAt({
					minX: innerWidth + 50,
					minY: 200,
					maxX: innerWidth + 250,
					maxY: 300,
				}),
			);
			expect(root.querySelector(".properties")).toBeNull();
			await act(async () =>
				mountAt(
					{
						minX: innerWidth + 50,
						minY: 200,
						maxX: innerWidth + 250,
						maxY: 300,
					},
					true,
				),
			);
			expect(root.querySelector(".panel-tile")).toBeNull();
		});

		test("the side does not change while the object stays selected", async () => {
			mountAt({ minX: 300, minY: 200, maxX: 500, maxY: 300 });
			expect(spot(".properties").left).toBeGreaterThan(500);
			// pushed to the right edge: it is held on the screen, but does not jump to the left side
			await act(async () =>
				mountAt({
					minX: innerWidth - 220,
					minY: 200,
					maxX: innerWidth - 20,
					maxY: 300,
				}),
			);
			expect(spot(".properties").left).toBeGreaterThan(innerWidth - 20 - 340);
		});
	});

	describe("colour tiles (R-060)", () => {
		const FIVE = ["#111111", "#d32f2f", "#1976d2", "#388e3c", "#f57c00"];
		const counts = () =>
			[...root.querySelectorAll(".palette-grid")].map((g) => g.children.length);

		test("every row has the same number of tiles, the fill row too", () => {
			render(
				<PropertiesPanel
					elements={[rect]}
					colors={FIVE}
					onChange={onChange}
					onPreview={onPreview}
				/>,
				root,
			);
			const n = counts();
			expect(n).toHaveLength(2);
			expect(n[0]).toBe(n[1]);
		});

		test("a colour of the person's own shows on the last tile, which is then marked", () => {
			render(
				<PropertiesPanel
					elements={[{ ...rect, color: "#abcdef" }]}
					colors={FIVE}
					onChange={onChange}
				/>,
				root,
			);
			const custom = root.querySelector(".swatch.custom") as HTMLElement;
			expect(custom.classList.contains("active")).toBe(true);
			expect(custom.style.getPropertyValue("--swatch")).not.toBe("");
		});
	});

	test("a freehand stroke can switch to the natural pen and back to solid", () => {
		mount([freehand]);
		expect(has("prop dash solid")).toBe(true);
		expect(has("prop dash natural")).toBe(true);
		expect(has("prop dash dotted")).toBe(true);
		btn("prop dash natural")?.click();
		expect(onChange).toHaveBeenLastCalledWith({ dash: "natural" });
	});

	test("a rectangle has no natural pen, a mixed selection has all four", () => {
		mount([rect]);
		expect(has("prop dash natural")).toBe(false);
		mount([rect, freehand]);
		for (const d of ["solid", "dashed", "dotted", "natural"])
			expect(has(`prop dash ${d}`)).toBe(true);
	});

	test("a rectangle also offers dash and fill", () => {
		mount([rect]);
		expect(has("prop dash dotted")).toBe(true);
		expect(has("prop fill none")).toBe(true);
		expect(has("prop fill #1976d2")).toBe(true);
	});

	test("an image offers only opacity", () => {
		mount([image]);
		expect(slider("prop opacity")).not.toBeNull();
		expect(has("prop color #d32f2f")).toBe(false);
		expect(slider("prop size")).toBeNull();
	});

	test("a text offers colour and a font size, not a line width", () => {
		mount([text]);
		expect(has("prop color #d32f2f")).toBe(true);
		expect(slider("prop font size")).not.toBeNull();
		expect(slider("prop size")).toBeNull();
		expect(has("prop dash dashed")).toBe(false);
	});

	test("each button reports the matching change", () => {
		mount([rect]);
		btn("prop color #d32f2f")?.click();
		btn("prop dash dashed")?.click();
		btn("prop fill #1976d2")?.click();
		btn("prop fill none")?.click();
		expect(
			(onChange as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]),
		).toEqual([
			{ color: "#d32f2f" },
			{ dash: "dashed" },
			{ fill: "#1976d2" },
			{ fill: null },
		]);
	});

	test("the width slider shows pixels, previews while moving and commits on release", () => {
		mount([{ ...rect, size: 7 }]);
		const s = slider("prop size") as HTMLInputElement;
		// the number shown is twice the width drawn (the scale of the pens)
		expect(s.value).toBe("14");
		expect(
			(root.querySelector('[aria-label="prop size value"]') as HTMLInputElement)
				.value,
		).toBe("14");
		expect(root.querySelector(".slider .value")?.textContent).toBe(" px");
		move(s, 46, "input");
		expect(onPreview).toHaveBeenLastCalledWith({ size: 23 });
		expect(onChange).not.toHaveBeenCalled();
		move(s, 46, "change");
		expect(onChange).toHaveBeenCalledWith({ size: 23 });
	});

	test("the width can be typed, and Enter commits it once without a preview (one undo step)", () => {
		document.body.replaceChildren(root);
		act(() => mount([{ ...rect, size: 7 }]));
		const field = root.querySelector(
			'[aria-label="prop size value"]',
		) as HTMLInputElement;
		act(() => {
			field.focus();
			field.value = "20";
			field.dispatchEvent(new Event("input", { bubbles: true }));
		});
		act(() => {
			field.dispatchEvent(
				new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
			);
		});
		expect(onChange).toHaveBeenCalledOnce();
		expect(onChange).toHaveBeenCalledWith({ size: 10 });
		expect(onPreview).not.toHaveBeenCalled();
	});

	test("typing a fractional width in the panel snaps to tenths (0.1 px)", () => {
		document.body.replaceChildren(root);
		act(() => mount([{ ...rect, size: 7 }]));
		const field = root.querySelector(
			'[aria-label="prop size value"]',
		) as HTMLInputElement;
		act(() => {
			field.focus();
			field.value = "12,36";
			field.dispatchEvent(new Event("input", { bubbles: true }));
			field.dispatchEvent(
				new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
			);
		});
		expect(onChange).toHaveBeenCalledOnce();
		expect(onChange).toHaveBeenCalledWith({ size: 6.2 });
		expect(field.value).toBe("12.4");
	});

	test("a text's font size stays a number to read", () => {
		mount([{ ...text, fontSize: 30 }]);
		expect(
			root.querySelector('[aria-label="prop font size value"]'),
		).toBeNull();
	});

	test("the opacity slider is in percent", () => {
		mount([{ ...rect, opacity: 0.6 }]);
		const s = slider("prop opacity") as HTMLInputElement;
		expect(s.value).toBe("60");
		expect(root.querySelectorAll(".slider .value")[1]?.textContent).toBe("60%");
		move(s, 35, "input");
		expect(onPreview).toHaveBeenLastCalledWith({ opacity: 0.35 });
		move(s, 35, "change");
		expect(onChange).toHaveBeenCalledWith({ opacity: 0.35 });
	});

	test("a text's slider is its font size in pixels", () => {
		mount([{ ...text, fontSize: 30 }]);
		const s = slider("prop font size") as HTMLInputElement;
		expect(s.value).toBe("30");
		expect(root.querySelector(".slider .value")?.textContent).toBe("30 px");
		move(s, 48, "change");
		expect(onChange).toHaveBeenCalledWith({ fontSize: 48 });
	});

	test("highlights the current values of the first selected element", () => {
		mount([
			{
				...rect,
				color: "#d32f2f",
				dash: "dashed",
				fill: "#1976d2",
			},
		]);
		for (const label of [
			"prop color #d32f2f",
			"prop dash dashed",
			"prop fill #1976d2",
		]) {
			expect(btn(label)?.classList.contains("active")).toBe(true);
		}
		expect(btn("prop color #111111")?.classList.contains("active")).toBe(false);
	});

	test("with no fill, 'no fill' is the highlighted choice", () => {
		mount([rect]);
		expect(btn("prop fill none")?.classList.contains("active")).toBe(true);
	});

	describe("attached to an object (R-042)", () => {
		const mountAt = (
			elements: Stroke[],
			anchor: { minX: number; minY: number; maxX: number; maxY: number } | null,
		) => {
			render(
				<PropertiesPanel
					elements={elements}
					colors={COLORS}
					anchor={anchor}
					onChange={onChange}
					onPreview={onPreview}
				/>,
				root,
			);
			return root.querySelector(".properties") as HTMLElement;
		};
		const box = { minX: 400, minY: 200, maxX: 600, maxY: 300 };

		test("is placed near the object it edits", () => {
			// room for the menu on the right of the object
			const panel = mountAt([rect], {
				minX: 100,
				minY: 200,
				maxX: 300,
				maxY: 300,
			});
			expect(panel.classList.contains("floating")).toBe(true);
			expect(panel.style.top).toBe("200px"); // level with the top of the object
			expect(parseFloat(panel.style.left)).toBeGreaterThan(300); // on its right
		});

		test("without an anchor it keeps the corner it always had", () => {
			const panel = mountAt([rect], null);
			expect(panel.classList.contains("floating")).toBe(false);
			expect(panel.style.top).toBe("");
		});

		test("names the class of the object in a title", () => {
			mountAt([text], box);
			expect(root.querySelector(".panel-title")?.textContent).toBe("Tekst");
			mountAt([rect, text], box);
			expect(root.querySelector(".panel-title")?.textContent).toBe(
				"Zaznaczenie (2)",
			);
		});

		test("clicking a button does not take the focus from a text field being edited", () => {
			mountAt([rect], box);
			const button = btn("prop dash dashed") as HTMLElement;
			const e = new MouseEvent("mousedown", {
				bubbles: true,
				cancelable: true,
			});
			button.dispatchEvent(e);
			expect(e.defaultPrevented).toBe(true);
		});

		test("a slider can still be grabbed", () => {
			mountAt([rect], box);
			const s = slider("prop size") as HTMLInputElement;
			const e = new MouseEvent("mousedown", {
				bubbles: true,
				cancelable: true,
			});
			s.dispatchEvent(e);
			expect(e.defaultPrevented).toBe(false);
		});

		test("the list of solids still opens (R-132)", () => {
			const sheet: Stroke = {
				...base,
				kind: "space",
				points: pts([0, 0], [480, 480]),
			};
			mountAt([sheet], box);
			const button = root.querySelector(
				"button[aria-label='prop solid']",
			) as HTMLButtonElement;
			act(() => button.click());
			expect(document.querySelector("[role='listbox']")).not.toBeNull();
			act(() => button.click());
		});
	});
});

describe("the cross in the panel's title", () => {
	test("is offered when the board can put the panel away, and calls it", () => {
		const root = document.createElement("div");
		const onClose = vi.fn();
		const show = (close?: () => void) =>
			render(
				<PropertiesPanel
					elements={[rect]}
					colors={COLORS}
					onChange={() => {}}
					onClose={close}
				/>,
				root,
			);
		show();
		expect(root.querySelector('[aria-label="close panel"]')).toBeNull();
		show(onClose);
		(root.querySelector('[aria-label="close panel"]') as HTMLElement).click();
		expect(onClose).toHaveBeenCalledTimes(1);
	});
});

describe("the colour windows of the panel", () => {
	const show = (els: Stroke[], palette?: string[]) => {
		const root = document.createElement("div");
		render(
			<PropertiesPanel
				elements={els}
				colors={COLORS}
				palette={palette}
				onChange={() => {}}
			/>,
			root,
		);
		return root;
	};

	test("show the current colour, and that a shape has no fill, without words on the buttons", () => {
		const root = show([{ ...rect, color: "#d32f2f" }]);
		// No hex code, no black window: the current colour is the ring on its round tile.
		expect(root.textContent).not.toMatch(/#[0-9a-f]{6}/i);
		expect(root.querySelector(".color-current, .chip, .color-name")).toBeNull();
		expect(
			root
				.querySelector('[aria-label="prop color #d32f2f"]')
				?.classList.contains("active"),
		).toBe(true);
		expect(
			root
				.querySelector('[aria-label="prop fill none"]')
				?.classList.contains("active"),
		).toBe(true);
		expect(root.textContent).not.toContain("Bez wypełnienia");
		expect(
			root.querySelector('[aria-label="prop fill none"] svg'),
		).not.toBeNull();
	});

	test("offer the whole palette, and a tile for any other colour", () => {
		const palette = [...COLORS, "#6b7280", "#8d5a2b"];
		const root = show([rect], palette);
		expect(root.querySelectorAll('[aria-label^="prop color #"]')).toHaveLength(
			palette.length,
		);
		expect(
			root.querySelector('[aria-label="prop color custom"]'),
		).not.toBeNull();
		expect(
			root.querySelector('[aria-label="prop fill custom"]'),
		).not.toBeNull();
	});

	test("the sliders say what they are for with an icon", () => {
		const root = show([rect]);
		expect(root.querySelectorAll(".slider .slider-icon svg")).toHaveLength(2); // width, opacity
	});

	test("the custom colour is a round tile that opens our own picker: a preview while it moves, one change on release", () => {
		const onChange = vi.fn();
		const onPreview = vi.fn();
		const root = document.createElement("div");
		render(
			<PropertiesPanel
				elements={[rect]}
				colors={COLORS}
				onChange={onChange}
				onPreview={onPreview}
			/>,
			root,
		);
		expect(root.querySelector('input[type="color"]')).toBeNull();
		act(() =>
			(
				root.querySelector('[aria-label="prop color custom"]') as HTMLElement
			).click(),
		);
		// The picker is a window of its own on the page, not part of the menu: it does not push it.
		expect(root.querySelector(".color-picker")).toBeNull();
		const shade = document.querySelector(
			'input[aria-label="prop color custom shade"]',
		) as HTMLInputElement;
		shade.value = "30";
		act(() => {
			shade.dispatchEvent(new Event("input", { bubbles: true }));
		});
		expect(onPreview).toHaveBeenLastCalledWith({
			color: expect.stringMatching(/^#[0-9a-f]{6}$/),
		});
		expect(onChange).not.toHaveBeenCalled();
		act(() => {
			shade.dispatchEvent(new Event("change", { bubbles: true }));
		});
		expect(onChange).toHaveBeenCalledOnce();
	});
});

describe("the picker window beside the menu", () => {
	const open = () => {
		const root = document.createElement("div");
		document.body.appendChild(root);
		render(
			<PropertiesPanel elements={[rect]} colors={COLORS} onChange={() => {}} />,
			root,
		);
		act(() =>
			(
				root.querySelector('[aria-label="prop color custom"]') as HTMLElement
			).click(),
		);
		return root;
	};

	test("shuts on Escape and on a press outside it, but not on a press inside", () => {
		const root = open();
		expect(document.querySelector(".color-popover")).not.toBeNull();
		act(() => {
			document
				.querySelector(".color-popover")
				?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
		});
		expect(document.querySelector(".color-popover")).not.toBeNull();
		act(() => {
			document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
		});
		expect(document.querySelector(".color-popover")).toBeNull();
		act(() =>
			(
				root.querySelector('[aria-label="prop color custom"]') as HTMLElement
			).click(),
		);
		expect(document.querySelector(".color-popover")).not.toBeNull();
		const reached = vi.fn();
		addEventListener("keydown", reached); // what else listens on the page, as the selection does
		act(() => {
			dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
		});
		removeEventListener("keydown", reached);
		expect(document.querySelector(".color-popover")).toBeNull();
		// Escape shut the picker only: the selection behind it did not hear it.
		expect(reached).not.toHaveBeenCalled();
		render(null, root);
		root.remove();
	});

	test("goes away with the menu", () => {
		const root = open();
		act(() => render(null, root));
		expect(document.querySelector(".color-popover")).toBeNull();
		root.remove();
	});
});

describe("the object menu in the language of the wide bar", () => {
	const show = (els: Stroke[]) => {
		const root = document.createElement("div");
		const onChange = vi.fn();
		render(
			<PropertiesPanel elements={els} colors={COLORS} onChange={onChange} />,
			root,
		);
		return { root, onChange };
	};
	const groups = (root: HTMLElement) =>
		root.querySelectorAll(".panel-body > .prop-group").length;

	test("is made of groups split by a rule: a shape has four, a text two, an image one", () => {
		expect(groups(show([rect]).root)).toBe(4); // colours, fill, widths and styles, sliders
		expect(groups(show([text]).root)).toBe(2); // colours, size and opacity
		expect(groups(show([image]).root)).toBe(1); // opacity
	});

	test("never uses the pastel settings button of the narrow bar", () => {
		const { root } = show([rect]);
		expect(
			root.querySelector(".settings-button, .settings-title, .settings-color"),
		).toBeNull();
	});

	test("the ready widths are dots, as in the bar, for a line but not for a text or an image", async () => {
		const { root, onChange } = show([
			{ ...base, kind: "line", size: 2, points: pts([0, 0], [5, 5]) } as Stroke,
		]);
		expect(
			[1, 2, 8].map(
				(s) =>
					(
						root.querySelector(
							`[aria-label="prop size ${s}"] .dot`,
						) as HTMLElement
					).style.width,
			),
		).toEqual(["4px", "6px", "10px"]);
		expect(
			root
				.querySelector('[aria-label="prop size 2"]')
				?.getAttribute("aria-pressed"),
		).toBe("true");
		act(() =>
			(root.querySelector('[aria-label="prop size 8"]') as HTMLElement).click(),
		);
		expect(onChange).toHaveBeenLastCalledWith({ size: 8 });
		expect(
			show([text]).root.querySelector('[aria-label="prop size 1"]'),
		).toBeNull();
		expect(
			show([image]).root.querySelector('[aria-label="prop size 1"]'),
		).toBeNull();
	});

	test("line styles are icons in the bar's order, with the natural pen first for a freehand stroke", () => {
		const { root } = show([freehand]);
		const dashes = [...root.querySelectorAll('[aria-label^="prop dash "]')];
		expect(dashes.map((b) => b.getAttribute("aria-label"))).toEqual([
			"prop dash natural",
			"prop dash solid",
			"prop dash dashed",
			"prop dash dotted",
		]);
		for (const b of dashes) expect(b.querySelector("svg")).not.toBeNull();
	});

	test("the cross is an icon, not a letter", () => {
		const root = document.createElement("div");
		render(
			<PropertiesPanel
				elements={[rect]}
				colors={COLORS}
				onClose={() => {}}
				onChange={() => {}}
			/>,
			root,
		);
		const close = root.querySelector(
			'[aria-label="close panel"]',
		) as HTMLElement;
		expect(close.querySelector("svg")).not.toBeNull();
		expect(close.textContent).toBe("");
	});
});

describe("the menu of a coordinate plane", () => {
	const plane = {
		...base,
		kind: "plane",
		points: pts([0, 0], [5, 5]),
	} as Stroke;
	const show = () => {
		const root = document.createElement("div");
		render(
			<PropertiesPanel
				elements={[plane]}
				colors={COLORS}
				onChange={() => {}}
			/>,
			root,
		);
		return root;
	};
	const q = (root: HTMLElement, label: string) =>
		root.querySelector(`[aria-label="${label}"]`) as HTMLElement | null;

	test("is titled Wykres and has no ready widths, only the slider", () => {
		const root = show();
		expect(root.querySelector(".panel-title span")?.textContent).toBe("Wykres");
		for (const s of [1, 2, 4]) expect(q(root, `prop size ${s}`)).toBeNull();
		expect(root.querySelector('input[aria-label="prop size"]')).not.toBeNull();
	});

	test("the grid, the axes and the numbering are icon buttons of one size with titles, on one line split by a rule", () => {
		const root = show();
		const labels = [
			"prop grid",
			"prop axes",
			"prop numbering numbers",
			"prop numbering pi",
			"prop numbering none",
		];
		for (const l of labels) {
			const b = q(root, l) as HTMLElement;
			expect(b.classList.contains("icon")).toBe(true);
			expect(b.title).not.toBe("");
			expect(b.getAttribute("aria-pressed")).not.toBeNull();
		}
		// Words are gone from the buttons: an icon, the digits or the symbol.
		expect(q(root, "prop grid")?.querySelector("svg")).not.toBeNull();
		expect(q(root, "prop axes")?.querySelector("svg")).not.toBeNull();
		expect(q(root, "prop numbering none")?.querySelector("svg")).not.toBeNull();
		expect(q(root, "prop numbering pi")?.textContent).toBe("π");
		expect(q(root, "prop numbering numbers")?.textContent).toBe("123");
		expect(root.textContent).not.toMatch(/Siatka|Osie|Bez/);
		// One group: grid and axes in one cluster, numbering in the other, a rule between.
		const row = q(root, "prop grid")?.closest(".prop-group") as HTMLElement;
		expect(row.classList.contains("split")).toBe(true);
		expect(row.contains(q(root, "prop numbering pi"))).toBe(true);
		expect(row.querySelectorAll(".prop-cluster")).toHaveLength(2);
		expect(row.querySelectorAll(":scope > .prop-sep")).toHaveLength(1);
	});

	test("the size of a cell is the first thing under the title", () => {
		const root = show();
		const first = root.querySelector(".panel-body > .prop-group");
		expect(
			first?.querySelector('input[aria-label="prop cell"]'),
		).not.toBeNull();
	});
});

describe("the colour rows say what they colour", () => {
	const show = (els: Stroke[]) => {
		const root = document.createElement("div");
		render(
			<PropertiesPanel elements={els} colors={COLORS} onChange={() => {}} />,
			root,
		);
		return root;
	};
	const labels = (root: HTMLElement) =>
		[...root.querySelectorAll(".prop-label")].map((l) => l.textContent);

	test("a shape has two rows, the outline and the fill", () => {
		const root = show([rect]);
		expect(labels(root)).toEqual(["Kontur", "Wypełnienie"]);
		// the rows are the same and still found by their old labels
		expect(
			root.querySelector('[aria-label="prop color #d32f2f"]'),
		).not.toBeNull();
		expect(root.querySelector('[aria-label="prop fill none"]')).not.toBeNull();
	});

	test("a stroke, a line, a text have one row, the colour", () => {
		expect(labels(show([freehand]))).toEqual(["Kolor"]);
		expect(labels(show([text]))).toEqual(["Kolor"]);
		expect(
			labels(
				show([
					{ ...base, kind: "line", points: pts([0, 0], [5, 5]) } as Stroke,
				]),
			),
		).toEqual(["Kolor"]);
	});

	test("an image has no colour row, so no label", () => {
		expect(labels(show([image]))).toEqual([]);
	});
});
