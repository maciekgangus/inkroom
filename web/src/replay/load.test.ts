import { afterEach, describe, expect, test, vi } from "vitest";
import { load } from "./load";

const json = (v: unknown, status = 200) =>
	new Response(JSON.stringify(v), { status });

function serve(segment: () => Response) {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			if (url.endsWith("/play"))
				return json({ v: 1, snapshot: "/snap", segments: ["/seg0"] });
			if (url === "/snap")
				return json({
					v: 1,
					strokes: [],
					background: "plain",
					view: { minX: 0, minY: 0, maxX: 1, maxY: 1 },
					win: { w: 1, h: 1 },
				});
			return segment();
		}),
	);
}

describe("load a recording", () => {
	afterEach(() => vi.unstubAllGlobals());

	test("a segment that was never written (404) is an empty one", async () => {
		serve(() => json({ error: "no" }, 404));
		await expect(load("b", "r")).resolves.toBeDefined();
	});

	test("a segment that failed to load is an error, not a silently shorter lesson", async () => {
		serve(() => json({ error: "boom" }, 500));
		await expect(load("b", "r")).rejects.toThrow();
	});
});
