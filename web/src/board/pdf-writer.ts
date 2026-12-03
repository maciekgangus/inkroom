/**
 * A small PDF writer (ADR 0048): pages of drawing operators sharing one set of resources
 * (pictures, transparency levels, gradients). Written by hand so no PDF library is needed.
 */

/** A picture ready for the PDF: JPEG bytes as they are, or compressed pixels. */
export interface PdfImage {
	width: number;
	height: number;
	colorSpace: "DeviceRGB" | "DeviceGray";
	filter: "DCTDecode" | "FlateDecode";
	data: Uint8Array;
	/** The opacity of each pixel, compressed like `data`, when the picture is see-through. */
	alpha?: Uint8Array;
}

/** What the pages refer to by name. Pictures are made one at a time, as they are written. */
export interface PdfResources {
	images: Map<string, () => Promise<PdfImage | null>>;
	/** The body of an ExtGState dictionary (`/ca 0.5 /CA 0.5`). */
	states: Map<string, string>;
	/** The body of a shading dictionary. */
	shadings: Map<string, string>;
}

export interface PdfPageContent {
	width: number;
	height: number;
	/** The page's drawing operators. */
	content: string;
}

type Compress = (bytes: Uint8Array) => Promise<Uint8Array>;

/** Compresses in the zlib format of FlateDecode. */
export async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
	const stream = new ReadableStream<BufferSource>({
		start(c) {
			c.enqueue(bytes as BufferSource);
			c.close();
		},
	}).pipeThrough(new CompressionStream("deflate"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The Exif orientation of a JPEG (1 is upright), from its APP1 block at `at`. */
function orientation(b: Uint8Array, at: number, end: number): number {
	const tiff = at + 6;
	if (tiff + 8 > end) return 1;
	const little = b[tiff] === 0x49;
	const u16 = (o: number) =>
		little ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1];
	const u32 = (o: number) =>
		little
			? (u16(o) | (u16(o + 2) << 16)) >>> 0
			: ((u16(o) << 16) | u16(o + 2)) >>> 0;
	const ifd = tiff + u32(tiff + 4);
	if (ifd + 2 > end) return 1;
	const n = u16(ifd);
	for (let i = 0; i < n; i++) {
		const e = ifd + 2 + i * 12;
		if (e + 12 > end) break;
		if (u16(e) === 0x0112) return u16(e + 8);
	}
	return 1;
}

/**
 * A JPEG taken as it is (no second compression), or null when it is not a JPEG or cannot go into
 * a PDF unchanged: CMYK, or turned by its Exif orientation (a PDF ignores Exif).
 */
export function jpegImage(b: Uint8Array): PdfImage | null {
	if (b[0] !== 0xff || b[1] !== 0xd8) return null;
	let at = 2;
	while (at + 4 <= b.length) {
		if (b[at] !== 0xff) return null;
		const marker = b[at + 1];
		const len = (b[at + 2] << 8) | b[at + 3];
		const end = at + 2 + len;
		const exif =
			marker === 0xe1 &&
			b[at + 4] === 0x45 &&
			b[at + 5] === 0x78 &&
			b[at + 6] === 0x69 &&
			b[at + 7] === 0x66;
		if (exif && orientation(b, at + 4, end) !== 1) return null;
		const frame =
			marker >= 0xc0 &&
			marker <= 0xcf &&
			marker !== 0xc4 &&
			marker !== 0xc8 &&
			marker !== 0xcc;
		if (frame) {
			const height = (b[at + 5] << 8) | b[at + 6];
			const width = (b[at + 7] << 8) | b[at + 8];
			const components = b[at + 9];
			if (components !== 1 && components !== 3) return null;
			if (!width || !height) return null;
			return {
				width,
				height,
				colorSpace: components === 1 ? "DeviceGray" : "DeviceRGB",
				filter: "DCTDecode",
				data: b,
			};
		}
		at = end;
	}
	return null;
}

/** Pixels (RGBA, as a canvas gives them) as a compressed picture, with alpha when it is needed. */
export async function pixelsImage(
	rgba: Uint8ClampedArray,
	width: number,
	height: number,
	compress: Compress = deflate,
): Promise<PdfImage> {
	const n = width * height;
	const rgb = new Uint8Array(n * 3);
	const alpha = new Uint8Array(n);
	let opaque = true;
	for (let i = 0; i < n; i++) {
		rgb[i * 3] = rgba[i * 4];
		rgb[i * 3 + 1] = rgba[i * 4 + 1];
		rgb[i * 3 + 2] = rgba[i * 4 + 2];
		alpha[i] = rgba[i * 4 + 3];
		if (alpha[i] !== 255) opaque = false;
	}
	return {
		width,
		height,
		colorSpace: "DeviceRGB",
		filter: "FlateDecode",
		data: await compress(rgb),
		alpha: opaque ? undefined : await compress(alpha),
	};
}

const encoder = new TextEncoder();

/** Writes the pages into a PDF file. */
export async function writePdf(
	pages: PdfPageContent[],
	res: PdfResources,
	compress: Compress = deflate,
): Promise<Uint8Array> {
	const chunks: Uint8Array[] = [];
	const offsets: number[] = [];
	let length = 0;
	let count = 0;
	const push = (b: Uint8Array | string) => {
		const bytes = typeof b === "string" ? encoder.encode(b) : b;
		chunks.push(bytes);
		length += bytes.length;
	};
	const alloc = () => ++count;
	const object = (n: number, body: string, stream?: Uint8Array) => {
		offsets[n] = length;
		push(`${n} 0 obj\n${body}`);
		if (stream) {
			push("\nstream\n");
			push(stream);
			push("\nendstream");
		}
		push("\nendobj\n");
	};
	const streamObject = (n: number, dict: string, data: Uint8Array) =>
		object(n, `<< ${dict} /Length ${data.length} >>`, data);

	// %PDF and a comment of high bytes, so the file is taken as binary.
	push("%PDF-1.4\n");
	push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
	const catalog = alloc();
	const tree = alloc();
	const resources = alloc();
	const kids: number[] = [];
	for (const p of pages) {
		const page = alloc();
		const content = alloc();
		kids.push(page);
		object(
			page,
			`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${p.width} ${p.height}] /Resources ${resources} 0 R /Contents ${content} 0 R >>`,
		);
		const data = await compress(encoder.encode(p.content));
		streamObject(content, "/Filter /FlateDecode", data);
	}
	const xobjects: string[] = [];
	for (const [name, make] of res.images) {
		const n = alloc();
		xobjects.push(`/${name} ${n} 0 R`);
		const img = await make().catch(() => null);
		if (!img) {
			streamObject(
				n,
				"/Type /XObject /Subtype /Form /BBox [0 0 1 1]",
				new Uint8Array(),
			);
			continue;
		}
		let mask = "";
		if (img.alpha) {
			const m = alloc();
			streamObject(
				m,
				`/Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /${img.filter === "DCTDecode" ? "FlateDecode" : img.filter}`,
				img.alpha,
			);
			mask = ` /SMask ${m} 0 R`;
		}
		streamObject(
			n,
			`/Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /${img.colorSpace} /BitsPerComponent 8 /Filter /${img.filter}${mask}`,
			img.data,
		);
	}
	const dict = (entries: Map<string, string>) =>
		[...entries].map(([k, v]) => `/${k} << ${v} >>`).join(" ");
	const parts: string[] = [];
	if (xobjects.length) parts.push(`/XObject << ${xobjects.join(" ")} >>`);
	if (res.states.size) parts.push(`/ExtGState << ${dict(res.states)} >>`);
	if (res.shadings.size) parts.push(`/Shading << ${dict(res.shadings)} >>`);
	object(resources, `<< ${parts.join(" ")} >>`);
	object(
		tree,
		`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`,
	);
	object(catalog, `<< /Type /Catalog /Pages ${tree} 0 R >>`);

	const xref = length;
	push(`xref\n0 ${count + 1}\n0000000000 65535 f \n`);
	for (let n = 1; n <= count; n++)
		push(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`);
	push(
		`trailer\n<< /Size ${count + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
	);
	const out = new Uint8Array(length);
	let at = 0;
	for (const c of chunks) {
		out.set(c, at);
		at += c.length;
	}
	return out;
}
