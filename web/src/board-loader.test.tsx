import { render } from "preact";
import { describe, expect, test } from "vitest";
import { BoardLoader, type LoadState } from "./board-loader";

const mount = (state: LoadState) => {
	const root = document.createElement("div");
	render(<BoardLoader state={state} />, root);
	return root;
};

describe("BoardLoader (R-144)", () => {
	test("a spinner and the words, before the server says how big the board is", () => {
		const root = mount({
			got: 0,
			total: 0,
			reconnecting: false,
			applied: false,
		});
		expect(root.querySelector(".board-loader-spinner")).not.toBeNull();
		expect(root.textContent).toBe("Wczytywanie tablicy…");
		expect(root.querySelector("[role=status]")).not.toBeNull();
	});

	test("the share of the board that came, in whole percent", () => {
		const root = mount({
			got: 999,
			total: 2000,
			reconnecting: false,
			applied: false,
		});
		expect(root.textContent).toContain("Wczytywanie tablicy…");
		expect(root.textContent).toContain("49%");
	});

	test("a connection lost while loading says it is connecting again, without a share", () => {
		const root = mount({
			got: 500,
			total: 2000,
			reconnecting: true,
			applied: false,
		});
		expect(root.textContent).toBe("Łączenie ponownie…");
	});

	test("it holds the pen back until the board is on, then lets it through while the picture is drawn", () => {
		const loading = mount({
			got: 0,
			total: 10,
			reconnecting: false,
			applied: false,
		});
		expect(loading.querySelector(".board-loader.applied")).toBeNull();
		const applied = mount({
			got: 10,
			total: 10,
			reconnecting: false,
			applied: true,
		});
		expect(applied.querySelector(".board-loader.applied")).not.toBeNull();
	});
});
