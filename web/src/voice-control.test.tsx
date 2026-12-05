import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Peer } from "./sync/sync";
import { STOP_AFTER_MS, VoiceControl } from "./voice-control";

const teacher = (recording = true): Peer => ({
	id: "t",
	name: "Anna",
	...(recording ? { recording } : {}),
});
const me: Peer = { id: "me", name: "Ola" };

describe("VoiceControl (R-116)", () => {
	let root: HTMLElement;
	const stop = vi.fn(async () => undefined);
	const start = vi.fn();
	const onVoice = vi.fn();
	const button = () => root.querySelector("button");
	const wait = (ms: number) =>
		act(async () => {
			await vi.advanceTimersByTimeAsync(ms);
		});
	const flush = () => wait(0);
	const show = (peers: Peer[]) =>
		act(() =>
			render(
				<VoiceControl
					boardId="b"
					name="Ola"
					peers={peers}
					selfId="me"
					onVoice={onVoice}
					start={start}
				/>,
				root,
			),
		);

	beforeEach(() => {
		vi.useFakeTimers();
		root = document.createElement("div");
		document.body.append(root);
		stop.mockClear();
		onVoice.mockClear();
		start.mockReset().mockResolvedValue({ stop });
	});
	afterEach(() => {
		act(() => render(null, root));
		root.remove();
		vi.useRealTimers();
	});

	test("offered only while somebody else records", () => {
		show([me, teacher(false)]);
		expect(button()).toBeNull();
		show([{ ...me, recording: true }]);
		expect(button()).toBeNull();
		show([me, teacher()]);
		expect(button()?.getAttribute("aria-label")).toBe(
			"Dołącz głos do nagrania",
		);
		expect(start).not.toHaveBeenCalled(); // nobody is recorded without pressing
	});

	test("pressing joins and tells everyone; pressing again leaves", async () => {
		show([me, teacher()]);
		act(() => button()?.click());
		await flush();
		expect(start).toHaveBeenCalledWith("b", "Ola", expect.any(Function));
		expect(onVoice).toHaveBeenLastCalledWith(true);
		expect(button()?.getAttribute("aria-label")).toBe("Odłącz głos");
		act(() => button()?.click());
		await flush();
		expect(stop).toHaveBeenCalled();
		expect(onVoice).toHaveBeenLastCalledWith(false);
		expect(button()?.getAttribute("aria-label")).toBe(
			"Dołącz głos do nagrania",
		);
	});

	test("the voice ends with the recording, but not at a short break of the connection", async () => {
		show([me, teacher()]);
		act(() => button()?.click());
		await flush();
		show([me, teacher(false)]);
		await wait(STOP_AFTER_MS - 100);
		show([me, teacher()]);
		await wait(STOP_AFTER_MS);
		expect(stop).not.toHaveBeenCalled();
		show([me, teacher(false)]);
		await wait(STOP_AFTER_MS);
		expect(stop).toHaveBeenCalledTimes(1);
		expect(button()).toBeNull();
	});

	test("leaving the board ends the voice, also one still joining", async () => {
		let ready = (_: unknown) => {};
		start.mockReturnValue(new Promise((r) => (ready = r)));
		show([me, teacher()]);
		act(() => button()?.click());
		act(() => render(null, root));
		await act(async () => ready({ stop }));
		await flush();
		expect(stop).toHaveBeenCalled();
	});

	test("a refusal is said", async () => {
		start.mockRejectedValue(new Error("Brak dostępu do mikrofonu"));
		show([me, teacher()]);
		act(() => button()?.click());
		await flush();
		expect(root.querySelector("[role=alert]")?.textContent).toBe(
			"Brak dostępu do mikrofonu",
		);
		expect(onVoice).not.toHaveBeenCalled();
	});
});
