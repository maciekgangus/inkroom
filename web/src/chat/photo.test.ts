import { describe, expect, test } from "vitest";
import { scaledSize } from "./photo";

describe("scaledSize (R-149)", () => {
	test("keeps a small photo as it is", () => {
		expect(scaledSize(800, 600, 2048)).toEqual({ width: 800, height: 600 });
	});
	test("brings the longer side down to the limit, keeping the shape", () => {
		expect(scaledSize(4032, 3024, 2048)).toEqual({ width: 2048, height: 1536 });
		expect(scaledSize(3024, 4032, 2048)).toEqual({ width: 1536, height: 2048 });
	});
});
