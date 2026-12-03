import { describe, expect, it, vi } from "vitest";
import {
	type CanvasEnv,
	PdfCanvas,
	PdfPath,
	PdfRegistry,
	parseColor,
} from "./pdf-canvas";

/** A page 100 points high, 1 point per device pixel, with y up as PDF has it. */
function setup(env: Partial<CanvasEnv> = {}) {
	const res = new PdfRegistry();
	const text = vi.fn(() => ({
		rgba: new Uint8ClampedArray(4),
		width: 1,
		height: 1,
		x: 0,
		y: 0,
		w: 10,
		h: 5,
	}));
	const ctx = new PdfCanvas([1, 0, 0, -1, 0, 100], 100, 100, res, {
		text,
		measure: (t) => ({ width: t.length * 5 }) as TextMetrics,
		snapshot: () => ({ rgba: new Uint8ClampedArray(4), width: 1, height: 1 }),
		image: () => null,
		...env,
	});
	return { ctx, res, text };
}

describe("parseColor", () => {
	it("reads the colours the renderer writes", () => {
		expect(parseColor("#ff0000")).toEqual([1, 0, 0, 1]);
		expect(parseColor("#0f08")).toEqual([0, 1, 0, 0x88 / 255]);
		expect(parseColor("rgba(0, 0, 255, 0.5)")).toEqual([0, 0, 1, 0.5]);
		expect(parseColor("rgb(51, 102, 153)")).toEqual([0.2, 0.4, 0.6, 1]);
		expect(parseColor("hsl(0, 100%, 50%)")).toEqual([1, 0, 0, 1]);
		expect(parseColor("transparent")[3]).toBe(0);
		expect(parseColor("white")).toEqual([1, 1, 1, 1]);
	});
});

describe("PdfCanvas paths", () => {
	it("writes a path in page points, y flipped", () => {
		const { ctx } = setup();
		ctx.beginPath();
		ctx.moveTo(10, 20);
		ctx.lineTo(30, 40);
		ctx.stroke();
		expect(ctx.content()).toContain("10 80 m 30 60 l S");
	});

	it("takes the transform of the moment a point is added", () => {
		const { ctx } = setup();
		ctx.translate(5, 0);
		ctx.beginPath();
		ctx.moveTo(0, 0);
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.lineTo(1, 0);
		ctx.stroke();
		expect(ctx.content()).toContain("5 100 m 1 100 l S");
	});

	it("draws a Path2D with the transform of the moment it is filled", () => {
		const { ctx } = setup();
		const p = new PdfPath();
		p.rect(0, 0, 10, 10);
		ctx.scale(2, 2);
		ctx.fill(p);
		expect(ctx.content()).toContain("0 100 m 20 100 l 20 80 l 0 80 l h f");
	});

	it("fills by the even-odd rule when asked", () => {
		const { ctx } = setup();
		const p = new PdfPath();
		p.rect(0, 0, 1, 1);
		ctx.fill(p, "evenodd");
		expect(ctx.content()).toMatch(/h f\*/);
	});

	it("draws a circle as four curves", () => {
		const { ctx } = setup();
		ctx.beginPath();
		ctx.arc(50, 50, 10, 0, Math.PI * 2);
		ctx.fill();
		const ops = ctx.content().match(/ c /g) ?? [];
		expect(ops).toHaveLength(4);
		expect(ctx.content()).toContain("60 50 m");
	});

	it("turns a quadratic curve into a cubic one", () => {
		const { ctx } = setup();
		ctx.beginPath();
		ctx.moveTo(0, 100);
		ctx.quadraticCurveTo(30, 100, 30, 70);
		ctx.stroke();
		expect(ctx.content()).toContain("0 0 m 20 0 30 10 30 30 c S");
	});

	it("draws a round rectangle with curved corners", () => {
		const { ctx } = setup();
		ctx.beginPath();
		ctx.roundRect(0, 0, 40, 20, 5);
		ctx.fill();
		expect(ctx.content().match(/ c /g)).toHaveLength(4);
	});

	it("clips to the path", () => {
		const { ctx } = setup();
		ctx.save();
		ctx.beginPath();
		ctx.rect(0, 0, 10, 10);
		ctx.clip();
		ctx.restore();
		expect(ctx.content()).toMatch(/^q .* h W n Q/);
	});
});

describe("PdfCanvas paint", () => {
	it("sets the fill and stroke colours", () => {
		const { ctx } = setup();
		ctx.fillStyle = "#ff0000";
		ctx.strokeStyle = "#0000ff";
		ctx.fillRect(0, 0, 1, 1);
		ctx.strokeRect(0, 0, 1, 1);
		expect(ctx.content()).toContain("1 0 0 rg");
		expect(ctx.content()).toContain("0 0 1 RG");
	});

	it("does not repeat a colour that is already set", () => {
		const { ctx } = setup();
		ctx.fillStyle = "#ff0000";
		ctx.fillRect(0, 0, 1, 1);
		ctx.fillRect(2, 0, 1, 1);
		expect(ctx.content().match(/rg/g)).toHaveLength(1);
	});

	it("sets a colour again after a restore drops it", () => {
		const { ctx } = setup();
		ctx.fillStyle = "#ff0000";
		ctx.save();
		ctx.fillRect(0, 0, 1, 1);
		ctx.restore();
		ctx.fillRect(2, 0, 1, 1);
		expect(ctx.content().match(/1 0 0 rg/g)).toHaveLength(2);
	});

	it("makes see-through paint with a transparency state", () => {
		const { ctx, res } = setup();
		ctx.globalAlpha = 0.5;
		ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
		ctx.fillRect(0, 0, 1, 1);
		const [[name, body]] = [...res.resources.states];
		expect(body).toBe("/ca 0.25 /CA 0.25");
		expect(ctx.content()).toContain(`/${name} gs`);
	});

	it("scales the line width and dashes with the transform", () => {
		const { ctx } = setup();
		ctx.scale(2, 2);
		ctx.lineWidth = 3;
		ctx.setLineDash([2, 4]);
		ctx.lineCap = "round";
		ctx.lineJoin = "bevel";
		ctx.strokeRect(0, 0, 1, 1);
		expect(ctx.content()).toContain("6 w");
		expect(ctx.content()).toContain("[4 8] 0 d");
		expect(ctx.content()).toContain("1 J");
		expect(ctx.content()).toContain("2 j");
	});

	it("ignores a line width that is not positive, as a canvas does", () => {
		const { ctx } = setup();
		ctx.lineWidth = 2;
		ctx.lineWidth = 0;
		expect(ctx.lineWidth).toBe(2);
	});

	it("fills with a radial gradient as a PDF shading", () => {
		const { ctx, res } = setup();
		const g = ctx.createRadialGradient(50, 50, 0, 50, 50, 10);
		g.addColorStop(0, "#ffffff");
		g.addColorStop(1, "#000000");
		ctx.fillStyle = g;
		ctx.beginPath();
		ctx.arc(50, 50, 10, 0, Math.PI * 2);
		ctx.fill();
		const [[name, body]] = [...res.resources.shadings];
		expect(body).toContain("/ShadingType 3");
		expect(body).toContain("/Coords [50 50 0 50 50 10]");
		expect(ctx.content()).toMatch(new RegExp(`W n /${name} sh Q`));
	});
});

describe("PdfCanvas text and pictures", () => {
	it("draws text as a picture made at about 300 dpi", () => {
		const { ctx, res, text } = setup();
		ctx.scale(2, 2);
		ctx.font = "16px Inter";
		ctx.fillStyle = "#123456";
		ctx.fillText("x²", 3, 4);
		const q = text.mock.calls[0] as unknown as [
			{ text: string; color: string; pxPerUnit: number; font: string },
		];
		expect(q[0]).toMatchObject({
			text: "x²",
			color: "#123456",
			font: "16px Inter",
		});
		expect(q[0].pxPerUnit).toBeCloseTo((2 * 300) / 72, 5);
		expect(res.resources.images.size).toBe(1);
		expect(ctx.content()).toMatch(/cm \/Im\d+ Do Q/);
	});

	it("draws the same picture twice from one copy in the file", () => {
		const snapshot = vi.fn(() => ({
			rgba: new Uint8ClampedArray(4),
			width: 1,
			height: 1,
		}));
		const { ctx, res } = setup({ snapshot });
		const img = {} as CanvasImageSource;
		ctx.drawImage(img, 0, 0, 10, 10);
		ctx.drawImage(img, 20, 0, 10, 10);
		expect(snapshot).toHaveBeenCalledTimes(1);
		expect(res.resources.images.size).toBe(1);
		expect(ctx.content().match(/Do/g)).toHaveLength(2);
	});

	it("places a picture top down: its top edge at the given point", () => {
		const { ctx } = setup();
		ctx.drawImage({} as CanvasImageSource, 10, 20, 30, 40);
		// x 10 to 40, and y 20 to 60 on the board is 80 down to 40 on the page.
		expect(ctx.content()).toContain("30 0 0 40 10 40 cm");
	});

	it("measures text with the browser's fonts", () => {
		const { ctx } = setup();
		expect(ctx.measureText("abc").width).toBe(15);
	});

	it("gives the canvas transform back", () => {
		const { ctx } = setup();
		ctx.scale(3, 3);
		expect(ctx.getTransform()).toMatchObject({ a: 3, b: 0, d: 3 });
	});
});
