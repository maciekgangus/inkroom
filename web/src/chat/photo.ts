/** What the server takes (R-146): at most this many pixels on a side and bytes in the picture. */
const MAX_SIDE = 2048;
const MAX_URL = 5_000_000;

/** The size a photo is drawn at so its longer side stays within the limit. */
export function scaledSize(
	width: number,
	height: number,
	max: number,
): { width: number; height: number } {
	const scale = Math.min(1, max / Math.max(width, height));
	return {
		width: Math.round(width * scale),
		height: Math.round(height * scale),
	};
}

/** A photo from the device as a JPEG small enough for the chat (R-149). */
export async function readPhoto(file: File): Promise<string> {
	const bitmap = await createImageBitmap(file);
	const { width, height } = scaledSize(bitmap.width, bitmap.height, MAX_SIDE);
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Nie da się odczytać zdjęcia");
	// A transparent picture would turn black as JPEG.
	ctx.fillStyle = "#fff";
	ctx.fillRect(0, 0, width, height);
	ctx.drawImage(bitmap, 0, 0, width, height);
	bitmap.close();
	for (const quality of [0.85, 0.7, 0.5]) {
		const url = canvas.toDataURL("image/jpeg", quality);
		if (url.length <= MAX_URL) return url;
	}
	throw new Error("Zdjęcie jest za duże");
}
