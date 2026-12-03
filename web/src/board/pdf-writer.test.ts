import { describe, expect, it } from "vitest";
import {
	deflate,
	jpegImage,
	type PdfImage,
	pixelsImage,
	writePdf,
} from "./pdf-writer";

const text = (b: Uint8Array) => new TextDecoder("latin1").decode(b);
const same = async (b: Uint8Array) => b;

/** The smallest JPEG header the writer reads: SOI, a baseline frame (SOF0) and EOI. */
function jpeg(w: number, h: number, components = 3, app1?: number[]) {
	return new Uint8Array([
		0xff,
		0xd8,
		...(app1 ? [0xff, 0xe1, 0, app1.length + 2, ...app1] : []),
		0xff,
		0xc0,
		0,
		8 + components * 3,
		8,
		h >> 8,
		h & 255,
		w >> 8,
		w & 255,
		components,
		...Array(components * 3).fill(0),
		0xff,
		0xd9,
	]);
}

/** An Exif block (big endian) with one entry: the orientation. */
const exif = (orientation: number) => [
	...[0x45, 0x78, 0x69, 0x66, 0, 0],
	...[0x4d, 0x4d, 0, 42, 0, 0, 0, 8],
	...[0, 1],
	...[0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0],
	...[0, 0, 0, 0],
];

describe("jpegImage", () => {
	it("takes a JPEG as it is, with its size from the frame header", () => {
		const bytes = jpeg(640, 480);
		const img = jpegImage(bytes);
		expect(img).toMatchObject({
			width: 640,
			height: 480,
			colorSpace: "DeviceRGB",
			filter: "DCTDecode",
		});
		expect(img?.data).toBe(bytes);
	});

	it("knows a greyscale JPEG", () => {
		expect(jpegImage(jpeg(10, 10, 1))?.colorSpace).toBe("DeviceGray");
	});

	it("refuses a JPEG it cannot take as it is: CMYK, or turned by its Exif orientation", () => {
		expect(jpegImage(jpeg(10, 10, 4))).toBeNull();
		expect(jpegImage(jpeg(10, 10, 3, exif(6)))).toBeNull();
		expect(jpegImage(jpeg(10, 10, 3, exif(1)))).not.toBeNull();
	});

	it("refuses what is not a JPEG", () => {
		expect(jpegImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
	});
});

describe("pixelsImage", () => {
	it("keeps the colours and drops an alpha channel that is all opaque", async () => {
		const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]);
		const img = await pixelsImage(rgba, 2, 1, same);
		expect([...img.data]).toEqual([255, 0, 0, 0, 0, 255]);
		expect(img.alpha).toBeUndefined();
	});

	it("keeps a see-through picture's alpha as a soft mask", async () => {
		const rgba = new Uint8ClampedArray([0, 0, 0, 0, 9, 9, 9, 128]);
		const img = await pixelsImage(rgba, 2, 1, same);
		expect([...(img.alpha ?? [])]).toEqual([0, 128]);
	});
});

describe("writePdf", () => {
	const rgb: PdfImage = {
		width: 1,
		height: 1,
		colorSpace: "DeviceRGB",
		filter: "FlateDecode",
		data: new Uint8Array([1, 2, 3]),
		alpha: new Uint8Array([7]),
	};

	async function sample() {
		const photo = jpeg(4, 4);
		return writePdf(
			[
				{ width: 595.28, height: 841.89, content: "q /Im0 Do Q" },
				{ width: 841.89, height: 595.28, content: "/G0 gs 0 0 m 1 1 l S" },
			],
			{
				images: new Map([
					["Im0", async () => rgb],
					["Im1", async () => jpegImage(photo)],
					["Im2", async () => null],
				]),
				states: new Map([["G0", "/ca 0.5 /CA 0.5"]]),
				shadings: new Map([
					[
						"Sh0",
						"/ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 1 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [0 0 0] /C1 [1 1 1] /N 1 >>",
					],
				]),
			},
			same,
		);
	}

	it("writes every page with its own size", async () => {
		const pdf = text(await sample());
		expect(pdf.startsWith("%PDF-1.4")).toBe(true);
		expect(pdf).toContain("/Count 2");
		expect(pdf).toContain("/MediaBox [0 0 595.28 841.89]");
		expect(pdf).toContain("/MediaBox [0 0 841.89 595.28]");
		expect(pdf).toContain("q /Im0 Do Q");
		expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true);
	});

	it("names the pictures, transparency and gradients the pages use", async () => {
		const pdf = text(await sample());
		expect(pdf).toMatch(
			/\/XObject << \/Im0 \d+ 0 R \/Im1 \d+ 0 R \/Im2 \d+ 0 R >>/,
		);
		expect(pdf).toContain("/SMask");
		expect(pdf).toContain("/DCTDecode");
		expect(pdf).toContain("/G0 << /ca 0.5 /CA 0.5 >>");
		expect(pdf).toContain("/Sh0 << /ShadingType 2");
		// A picture that did not load is an empty form, so the page still opens.
		expect(pdf).toContain("/Subtype /Form");
	});

	it("has a cross reference table that points at every object", async () => {
		const bytes = await sample();
		const pdf = text(bytes);
		const start = Number(pdf.match(/startxref\n(\d+)/)?.[1]);
		expect(pdf.slice(start, start + 4)).toBe("xref");
		const rows = pdf.slice(start).split("\n");
		const count = Number(rows[1].split(" ")[1]);
		for (let n = 1; n < count; n++) {
			const offset = Number(rows[2 + n].slice(0, 10));
			expect(pdf.slice(offset).startsWith(`${n} 0 obj`)).toBe(true);
		}
	});
});

describe("deflate", () => {
	it("compresses in the zlib format PDF's FlateDecode reads", async () => {
		const input = new TextEncoder().encode("0 0 m 10 10 l S ".repeat(50));
		const packed = await deflate(input);
		expect(packed.length).toBeLessThan(input.length);
		const back = new Uint8Array(
			await new Response(
				new ReadableStream<BufferSource>({
					start(c) {
						c.enqueue(packed as BufferSource);
						c.close();
					},
				}).pipeThrough(new DecompressionStream("deflate")),
			).arrayBuffer(),
		);
		expect(text(back)).toBe(text(input));
	});
});
