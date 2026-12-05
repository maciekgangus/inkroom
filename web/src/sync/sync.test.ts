import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Board, type Stroke } from "../board/board";
import { packedOf, packStroke } from "../board/points";
import { type SocketLike, SyncClient } from "./sync";

// The real packing, watched: a chunked snapshot must pack each chunk as it comes (R-120).
vi.mock("../board/points", async (importOriginal) => {
	const real = await importOriginal<typeof import("../board/points")>();
	return { ...real, packStroke: vi.fn(real.packStroke) };
});

class FakeSocket implements SocketLike {
	sent: Record<string, unknown>[] = [];
	closed = false;
	onopen: (() => void) | null = null;
	onmessage: ((ev: { data: string }) => void) | null = null;
	onclose: (() => void) | null = null;
	send(data: string) {
		this.sent.push(JSON.parse(data));
	}
	close() {
		this.closed = true;
	}
	open() {
		this.onopen?.();
	}
	receive(msg: object) {
		this.onmessage?.({ data: JSON.stringify(msg) });
	}
	drop() {
		this.onclose?.();
	}
}

function stroke(id: string, z = Number(id), authorId = "me"): Stroke {
	return { id, authorId, color: "#111", size: 4, z, points: [[0, 0, 0.5]] };
}

describe("SyncClient", () => {
	let board: Board;
	let sockets: FakeSocket[];
	let onUpdate: () => void;
	let client: SyncClient;
	let flush: () => void;
	let onCursors: () => void;
	let clock: number;

	const sock = () => sockets[sockets.length - 1];
	const connectAndJoin = (strokes: Stroke[] = []) => {
		sock().open();
		sock().receive({ t: "snapshot", strokes });
	};

	beforeEach(() => {
		vi.useFakeTimers();
		board = new Board();
		sockets = [];
		onUpdate = vi.fn();
		onCursors = vi.fn();
		clock = 1_000_000;
		let scheduled: (() => void) | null = null;
		flush = () => {
			const f = scheduled;
			scheduled = null;
			f?.();
		};
		client = new SyncClient(board, {
			createSocket: () => {
				const s = new FakeSocket();
				sockets.push(s);
				return s;
			},
			onUpdate,
			onCursors,
			self: { authorId: "me", name: "Ola" },
			now: () => clock,
			schedule: (f) => {
				scheduled = f;
			},
		});
		client.connect();
	});

	afterEach(() => vi.useRealTimers());

	describe("following a view (R-093)", () => {
		const sentOf = (t: string) => sock().sent.filter((m) => m.t === t);
		const rect = { minX: 0, minY: 10, maxX: 800, maxY: 610 };

		test("tells when a connection opens, every time (R-099)", () => {
			const onOpen = vi.fn();
			const c = new SyncClient(new Board(), {
				createSocket: () => {
					const s = new FakeSocket();
					sockets.push(s);
					return s;
				},
				onUpdate: () => {},
				onOpen,
			});
			c.connect();
			sock().open();
			expect(onOpen).toHaveBeenCalledTimes(1);
			sock().drop();
			vi.advanceTimersByTime(60_000);
			sock().open();
			expect(onOpen).toHaveBeenCalledTimes(2);
			c.close();
		});

		test("follow and stop are sent as follow messages", () => {
			connectAndJoin();
			client.follow("tutor");
			client.follow("");
			expect(sentOf("follow")).toEqual([
				{ t: "follow", id: "tutor" },
				{ t: "follow", id: "" },
			]);
		});

		test("the follow is asked for again after a reconnect", () => {
			connectAndJoin();
			client.follow("tutor");
			sock().drop();
			vi.advanceTimersByTime(600);
			connectAndJoin();
			expect(sentOf("follow")).toEqual([{ t: "follow", id: "tutor" }]);
		});

		test("a stopped follow is not asked for again after a reconnect", () => {
			connectAndJoin();
			client.follow("tutor");
			client.follow("");
			sock().drop();
			vi.advanceTimersByTime(600);
			connectAndJoin();
			expect(sentOf("follow")).toEqual([]);
		});

		test("our view goes out with our id, at most once per interval", () => {
			connectAndJoin();
			client.sendView(rect);
			client.sendView({ ...rect, minX: 5 });
			client.sendView({ ...rect, minX: 9 });
			expect(sentOf("view")).toEqual([{ t: "view", id: "me", ...rect }]);
			clock += 60;
			client.sendView({ ...rect, minX: 12 });
			expect(sentOf("view")).toHaveLength(2);
		});

		test("a view is sent again on demand even if it did not change (a new follower)", () => {
			connectAndJoin();
			client.sendView(rect);
			clock += 60;
			client.sendView(rect, true);
			expect(sentOf("view")).toHaveLength(2);
		});

		test("the latest view held back by the interval goes out once the interval is over", () => {
			connectAndJoin();
			client.sendView(rect);
			client.sendView({ ...rect, minX: 9 });
			clock += 60;
			vi.advanceTimersByTime(60);
			expect(sentOf("view").at(-1)).toMatchObject({ minX: 9 });
		});

		test("an invite carries our id", () => {
			connectAndJoin();
			client.invite();
			expect(sentOf("invite")).toEqual([{ t: "invite", id: "me" }]);
		});

		test("views, invites and follower counts reach the callbacks", () => {
			const onView = vi.fn();
			const onInvite = vi.fn();
			const onFollowers = vi.fn();
			client.setFollowHandlers({ onView, onInvite, onFollowers });
			connectAndJoin();
			sock().receive({ t: "view", id: "tutor", ...rect });
			sock().receive({ t: "invite", id: "tutor" });
			sock().receive({ t: "followers", n: 2 });
			expect(onView).toHaveBeenCalledWith("tutor", rect);
			expect(onInvite).toHaveBeenCalledWith("tutor");
			expect(onFollowers).toHaveBeenCalledWith(2);
		});

		test("peers carry whom they follow", () => {
			const onPeers = vi.fn();
			const c = new SyncClient(board, {
				createSocket: () => {
					const s = new FakeSocket();
					sockets.push(s);
					return s;
				},
				onUpdate,
				onPeers,
				self: { authorId: "me", name: "Ola" },
			});
			c.connect();
			connectAndJoin();
			sock().receive({
				t: "peers",
				peers: [
					{ id: "a", name: "A", follows: "b" },
					{ id: "b", name: "B", follows: "" },
				],
			});
			expect(onPeers).toHaveBeenLastCalledWith([
				{ id: "a", name: "A", follows: "b" },
				{ id: "b", name: "B" },
			]);
		});

		test("peers carry the picture of their account (R-111)", () => {
			const onPeers = vi.fn();
			const c = new SyncClient(board, {
				createSocket: () => {
					const s = new FakeSocket();
					sockets.push(s);
					return s;
				},
				onUpdate,
				onPeers,
				self: { authorId: "me", name: "Ola" },
			});
			c.connect();
			connectAndJoin();
			sock().receive({
				t: "peers",
				peers: [
					{ id: "a", name: "A", avatar: "fox" },
					{ id: "b", name: "B", avatar: 7 },
				],
			});
			expect(onPeers).toHaveBeenLastCalledWith([
				{ id: "a", name: "A", avatar: "fox" },
				{ id: "b", name: "B" },
			]);
		});

		test("peers carry who records the lesson (R-094)", () => {
			const onPeers = vi.fn();
			const c = new SyncClient(board, {
				createSocket: () => {
					const s = new FakeSocket();
					sockets.push(s);
					return s;
				},
				onUpdate,
				onPeers,
				self: { authorId: "me", name: "Ola" },
			});
			c.connect();
			connectAndJoin();
			sock().receive({
				t: "peers",
				peers: [
					{ id: "a", name: "A", recording: true },
					{ id: "b", name: "B", recording: "yes" },
				],
			});
			expect(onPeers).toHaveBeenLastCalledWith([
				{ id: "a", name: "A", recording: true },
				{ id: "b", name: "B" },
			]);
		});

		test("a tap sees what comes in and what goes out, and only while it is set (R-113)", () => {
			connectAndJoin();
			const seen: [string, boolean][] = [];
			client.setTap((m, outgoing) => seen.push([m.t, outgoing]));
			sock().receive({ t: "remove", id: "x" });
			client.liveUpdate({
				id: "s1",
				authorId: "me",
				color: "#111",
				size: 4,
				z: 1,
				points: [[1, 1, 1]],
			});
			flush();
			expect(seen).toEqual([
				["remove", false],
				["live", true],
			]);
			client.setTap(null);
			sock().receive({ t: "remove", id: "y" });
			expect(seen).toHaveLength(2);
		});

		test("recording is announced and stopped, and announced again after a reconnect", () => {
			connectAndJoin();
			client.setRecording(true);
			expect(sentOf("recording")).toEqual([{ t: "recording", on: true }]);
			sock().drop();
			vi.advanceTimersByTime(600);
			connectAndJoin();
			expect(sentOf("recording")).toEqual([{ t: "recording", on: true }]);
			client.setRecording(false);
			sock().drop();
			vi.advanceTimersByTime(600);
			connectAndJoin();
			expect(sentOf("recording")).toEqual([]); // a stopped recording is not announced again
		});

		test("a refusal or an end calls back and is not asked for again after a reconnect", () => {
			const onRefused = vi.fn();
			const onEnded = vi.fn();
			client.setFollowHandlers({ onRefused, onEnded });
			connectAndJoin();
			client.follow("a");
			sock().receive({ t: "follow_refused", id: "a" });
			client.follow("b");
			sock().receive({ t: "follow_end", id: "b" });
			expect(onRefused).toHaveBeenCalledWith("a");
			expect(onEnded).toHaveBeenCalledWith("b");
			sock().drop();
			vi.advanceTimersByTime(600);
			connectAndJoin();
			expect(sentOf("follow")).toEqual([]);
		});

		test("a view that did not change is not sent again", () => {
			connectAndJoin();
			client.sendView(rect);
			clock += 60;
			client.sendView({ ...rect, minX: 0.2 });
			clock += 60;
			client.sendView({ ...rect, minX: 40 });
			expect(sentOf("view")).toHaveLength(2);
		});

		test("zoomed far in, a change of a few screen pixels still goes out (R-010, R-093)", () => {
			connectAndJoin();
			// A 1200 x 800 window at 1000%: 0.4 board units are 4 px on the screen.
			const close = { minX: 0, minY: 0, maxX: 120, maxY: 80 };
			client.sendView(close);
			clock += 60;
			client.sendView({ ...close, minX: 0.4, maxX: 119.6 });
			expect(sentOf("view")).toHaveLength(2);
		});

		test("a view with bad numbers is ignored", () => {
			const onView = vi.fn();
			client.setFollowHandlers({ onView });
			connectAndJoin();
			sock().receive({
				t: "view",
				id: "tutor",
				minX: "a",
				minY: 0,
				maxX: 1,
				maxY: 1,
			});
			sock().receive({
				t: "view",
				id: "tutor",
				minX: 5,
				minY: 0,
				maxX: 1,
				maxY: 1,
			});
			expect(onView).not.toHaveBeenCalled();
		});
	});

	describe("the laser pointer", () => {
		const lasersSent = () => sock().sent.filter((m) => m.t === "laser");

		test("points of one frame go out together, the first of a stroke marked as its start", () => {
			connectAndJoin();
			client.laserMove(1, 2, true);
			client.laserMove(3, 4, false);
			client.laserMove(5, 6, false);
			expect(lasersSent()).toHaveLength(0); // not before the frame
			flush();
			expect(lasersSent()).toEqual([
				{
					t: "laser",
					id: "me",
					start: true,
					points: [
						[1, 2],
						[3, 4],
						[5, 6],
					],
				},
			]);
			client.laserMove(7, 8, false);
			flush();
			expect(lasersSent()[1]).toMatchObject({ start: false, points: [[7, 8]] });
		});

		test("a new stroke inside one frame does not run into the previous one", () => {
			connectAndJoin();
			client.laserMove(1, 1, true);
			client.laserMove(9, 9, true);
			flush();
			expect(lasersSent()).toHaveLength(2);
			expect(lasersSent()[1]).toMatchObject({ start: true, points: [[9, 9]] });
		});

		test("nothing is sent while the connection is down", () => {
			client.laserMove(1, 1, true);
			flush();
			expect(lasersSent()).toHaveLength(0);
		});

		test("the laser of another person is passed on, and the board is not repainted for it", () => {
			const onLaser = vi.fn();
			const c = new SyncClient(board, {
				createSocket: () => {
					const s = new FakeSocket();
					sockets.push(s);
					return s;
				},
				onUpdate,
				onLaser,
				self: { authorId: "me", name: "Ola" },
			});
			c.connect();
			sock().open();
			sock().receive({ t: "snapshot", strokes: [] });
			const before = (onUpdate as ReturnType<typeof vi.fn>).mock.calls.length;
			sock().receive({
				t: "laser",
				id: "ann",
				start: true,
				points: [
					[1, 2],
					[3, 4],
				],
			});
			expect(onLaser).toHaveBeenCalledWith(
				"ann",
				[
					[1, 2],
					[3, 4],
				],
				true,
			);
			expect((onUpdate as ReturnType<typeof vi.fn>).mock.calls.length).toBe(
				before,
			);
		});

		test("a broken laser message is ignored", () => {
			const onLaser = vi.fn();
			const c = new SyncClient(board, {
				createSocket: () => {
					const s = new FakeSocket();
					sockets.push(s);
					return s;
				},
				onUpdate,
				onLaser,
			});
			c.connect();
			sock().open();
			sock().receive({ t: "laser", id: "x", points: "no" });
			sock().receive({ t: "laser", points: [[1, 2]] });
			expect(onLaser).not.toHaveBeenCalled();
		});
	});

	test("local operations are sent while connected", () => {
		connectAndJoin();
		const s = stroke("1");
		board.addStroke(s);
		board.eraseStroke("me", "1");
		expect(sock().sent).toEqual([
			{ t: "add", stroke: s },
			{ t: "remove", id: "1" },
		]);
	});

	test("remote operations are applied to the board and reported", () => {
		connectAndJoin();
		sock().receive({ t: "add", stroke: stroke("2", 2, "other") });
		expect(board.strokes.map((s) => s.id)).toEqual(["2"]);
		sock().receive({ t: "remove", id: "2" });
		expect(board.strokes).toEqual([]);
		expect(onUpdate).toHaveBeenCalledTimes(3); // snapshot + add + remove
	});

	test("a snapshot replaces the board content", () => {
		sock().open();
		board.addStroke(stroke("9"));
		sock().receive({ t: "snapshot", strokes: [stroke("1"), stroke("2")] });
		expect(board.strokes.map((s) => s.id)).toEqual(["1", "2", "9"]); // 9 is still pending
	});

	test("the server echo of our own operation is harmless and clears it from the pending set", () => {
		connectAndJoin();
		board.addStroke(stroke("1"));
		sock().receive({ t: "add", stroke: stroke("1") });
		expect(board.strokes).toHaveLength(1);
		sock().drop();
		vi.advanceTimersByTime(10_000);
		sock().open();
		sock().receive({ t: "snapshot", strokes: [stroke("1")] });
		expect(sock().sent).toEqual([]); // nothing re-sent
	});

	test("the echo of an element we already have does not repaint the board", () => {
		connectAndJoin();
		board.addStroke(stroke("1")); // a paste of hundreds: each comes back from the server
		const before = (onUpdate as ReturnType<typeof vi.fn>).mock.calls.length;
		sock().receive({ t: "add", stroke: stroke("1") });
		expect((onUpdate as ReturnType<typeof vi.fn>).mock.calls.length).toBe(
			before,
		);
		sock().receive({ t: "add", stroke: stroke("9", 2, "other") }); // something new does
		expect((onUpdate as ReturnType<typeof vi.fn>).mock.calls.length).toBe(
			before + 1,
		);
	});

	describe("a snapshot in chunks (R-120)", () => {
		const start = (total: number, background = "grid") =>
			sock().receive({ t: "snapshot_start", background, total });
		const chunk = (strokes: Stroke[]) =>
			sock().receive({ t: "snapshot_chunk", strokes });
		const end = () => sock().receive({ t: "snapshot_end" });
		const ids = () => board.strokes.map((s) => s.id);
		// A freehand stroke long enough to be packed into a Float32Array.
		const long = (id: string): Stroke => ({
			...stroke(id),
			points: Array.from({ length: 10 }, (_, i) => [i, i, 0.5]),
		});

		test("puts the whole board on at the end, reporting the background and repainting once", () => {
			const onBackground = vi.fn();
			const c = new SyncClient(board, {
				createSocket: () => {
					const s = new FakeSocket();
					sockets.push(s);
					return s;
				},
				onUpdate,
				onBackground,
				schedule: () => {},
			});
			c.connect();
			sock().open();
			start(3);
			chunk([stroke("1"), stroke("2")]);
			chunk([stroke("3")]);
			expect(ids()).toEqual([]); // nothing half-loaded is shown
			expect(onUpdate).not.toHaveBeenCalled();
			end();
			expect(ids()).toEqual(["1", "2", "3"]);
			expect(onBackground).toHaveBeenCalledWith("grid");
			expect(onUpdate).toHaveBeenCalledTimes(1);
		});

		test("an empty board is a start and an end", () => {
			connectAndJoin([stroke("1")]);
			sock().drop();
			vi.advanceTimersByTime(10_000);
			sock().open();
			start(0);
			end();
			expect(ids()).toEqual([]);
		});

		test("packs the points of each chunk as soon as it arrives", () => {
			sock().open();
			start(2);
			vi.mocked(packStroke).mockClear();
			chunk([long("1")]);
			expect(vi.mocked(packStroke).mock.calls.map(([s]) => s.id)).toEqual([
				"1",
			]);
			chunk([long("2")]);
			end();
			expect(board.strokes.every((s) => packedOf(s))).toBe(true);
			expect(board.get("1")?.points).toEqual(long("1").points);
		});

		test("changes arriving during the snapshot are applied after it", () => {
			connectAndJoin([stroke("0")]);
			const updates = vi.mocked(onUpdate).mock.calls.length;
			start(2);
			chunk([stroke("1"), stroke("2")]);
			sock().receive({ t: "add", stroke: stroke("3", 3, "other") });
			sock().receive({ t: "remove", id: "1" });
			sock().receive({
				t: "update",
				stroke: { ...stroke("2"), color: "#f00" },
			});
			expect(ids()).toEqual(["0"]); // the old board stays until the end
			expect(vi.mocked(onUpdate).mock.calls.length).toBe(updates);
			end();
			expect(ids()).toEqual(["2", "3"]);
			expect(board.get("2")?.color).toBe("#f00");
			expect(vi.mocked(onUpdate).mock.calls.length).toBe(updates + 1);
		});

		test("a connection lost in the middle throws the half-received snapshot away", () => {
			sock().open();
			start(2);
			chunk([stroke("1")]);
			sock().receive({ t: "add", stroke: stroke("7", 7, "other") });
			sock().drop();
			vi.advanceTimersByTime(10_000);
			sock().open();
			start(1);
			chunk([stroke("2")]);
			end();
			expect(ids()).toEqual(["2"]);
		});

		test("a new start begins the snapshot again", () => {
			sock().open();
			start(2);
			chunk([stroke("1")]);
			start(1);
			chunk([stroke("2")]);
			end();
			expect(ids()).toEqual(["2"]);
		});

		test("chunks or an end without a start are ignored", () => {
			connectAndJoin([stroke("1")]);
			chunk([stroke("2")]);
			end();
			expect(ids()).toEqual(["1"]);
		});

		test("operations made offline are sent after the end, not before", () => {
			connectAndJoin();
			sock().drop();
			board.addStroke(stroke("5"));
			vi.advanceTimersByTime(10_000);
			sock().open();
			start(1);
			chunk([stroke("1")]);
			expect(sock().sent).toEqual([]);
			end();
			expect(sock().sent).toEqual([{ t: "add", stroke: stroke("5") }]);
			expect(ids()).toEqual(["1", "5"]);
		});

		test("a recorded lesson sees the snapshot as one message (R-113)", () => {
			const seen: { t: string; strokes?: unknown }[] = [];
			client.setTap((m, outgoing) => {
				if (!outgoing) seen.push(m);
			});
			sock().open();
			start(2);
			chunk([stroke("1")]);
			chunk([stroke("2")]);
			end();
			expect(seen.map((m) => m.t)).toEqual(["snapshot"]);
			expect((seen[0].strokes as Stroke[]).map((s) => s.id)).toEqual([
				"1",
				"2",
			]);
		});
	});

	describe("a full board", () => {
		let onFull: () => void;
		let c: SyncClient;
		beforeEach(() => {
			onFull = vi.fn();
			board = new Board();
			c = new SyncClient(board, {
				createSocket: () => {
					const s = new FakeSocket();
					sockets.push(s);
					return s;
				},
				onUpdate,
				onFull,
				schedule: () => {},
			});
			c.connect();
			connectAndJoin([stroke("1")]);
		});

		test("takes back a refused element, reports it and never sends it again", () => {
			board.addStroke(stroke("2"));
			sock().receive({ t: "full", id: "2" });
			expect(board.strokes.map((s) => s.id)).toEqual(["1"]);
			expect(onFull).toHaveBeenCalledTimes(1);
			sock().drop();
			vi.advanceTimersByTime(10_000);
			sock().open();
			sock().receive({ t: "snapshot", strokes: [stroke("1")] });
			expect(sock().sent).toEqual([]); // nothing re-sent, so no loop
		});

		test("puts back the element as the board has it when an edit is refused", () => {
			const grown = {
				...stroke("1"),
				points: [
					[0, 0, 0.5],
					[9, 9, 0.5],
				],
			};
			board.updateElement("me", grown as Stroke);
			sock().receive({ t: "full", id: "1", stroke: stroke("1") });
			expect(board.get("1")?.points).toEqual([[0, 0, 0.5]]);
			expect(onFull).toHaveBeenCalledTimes(1);
			sock().drop();
			vi.advanceTimersByTime(10_000);
			sock().open();
			sock().receive({ t: "snapshot", strokes: [stroke("1")] });
			expect(sock().sent).toEqual([]);
		});
	});

	test("operations made offline are sent after the next snapshot", () => {
		connectAndJoin();
		sock().drop();
		board.addStroke(stroke("5"));
		expect(sock().sent).toEqual([]);
		vi.advanceTimersByTime(10_000);
		expect(sockets).toHaveLength(2);
		sock().open();
		expect(sock().sent).toEqual([]); // wait for the snapshot first
		sock().receive({ t: "snapshot", strokes: [] });
		expect(sock().sent).toEqual([{ t: "add", stroke: stroke("5") }]);
		expect(board.strokes.map((s) => s.id)).toEqual(["5"]);
	});

	test("unacknowledged operations are re-sent after reconnecting", () => {
		connectAndJoin();
		board.addStroke(stroke("1"));
		sock().drop();
		vi.advanceTimersByTime(10_000);
		sock().open();
		sock().receive({ t: "snapshot", strokes: [] });
		expect(sock().sent).toEqual([{ t: "add", stroke: stroke("1") }]);
	});

	test("reconnect backs off and resets after a successful connection", () => {
		sock().drop();
		vi.advanceTimersByTime(499);
		expect(sockets).toHaveLength(1);
		vi.advanceTimersByTime(1);
		expect(sockets).toHaveLength(2);
		sock().drop();
		vi.advanceTimersByTime(999);
		expect(sockets).toHaveLength(2);
		vi.advanceTimersByTime(1);
		expect(sockets).toHaveLength(3);
		sock().open();
		sock().drop();
		vi.advanceTimersByTime(500);
		expect(sockets).toHaveLength(4);
	});

	test("close() stops reconnecting", () => {
		client.close();
		sock().drop();
		vi.advanceTimersByTime(60_000);
		expect(sockets).toHaveLength(1);
		expect(sock().closed).toBe(true);
	});

	describe("live strokes", () => {
		test("liveUpdate sends only the new points, once per scheduled flush", () => {
			connectAndJoin();
			const s = stroke("7");
			s.points = [[0, 0, 0.5]];
			client.liveUpdate(s);
			s.points.push([1, 1, 0.5]);
			client.liveUpdate(s);
			flush();
			s.points.push([2, 2, 0.5]);
			client.liveUpdate(s);
			flush();
			const live = sock().sent.filter((m) => m.t === "live");
			expect(live).toHaveLength(2);
			expect((live[0].points as unknown[]).length).toBe(2);
			expect((live[1].points as unknown[]).length).toBe(1);
			expect(live[0]).toMatchObject({
				id: "7",
				authorId: "me",
				color: "#111",
				size: 4,
				z: 7,
			});
		});

		test("a live stroke carries its line style and opacity to the others (R-089)", () => {
			connectAndJoin();
			const s = { ...stroke("8"), dash: "natural" as const, opacity: 0.4 };
			client.liveUpdate(s);
			flush();
			const [first] = sock().sent.filter((m) => m.t === "live");
			expect(first).toMatchObject({ dash: "natural", opacity: 0.4 });
			sock().receive({ ...first, id: "r", authorId: "o" });
			const [seen] = client.liveStrokes();
			expect(seen.dash).toBe("natural");
			expect(seen.opacity).toBe(0.4);
		});

		test("style fields go out once, with the first chunk only", () => {
			connectAndJoin();
			const s = { ...stroke("9"), dash: "dashed" as const };
			client.liveUpdate(s);
			flush();
			s.points.push([1, 1, 0.5]);
			client.liveUpdate(s);
			flush();
			const live = sock().sent.filter((m) => m.t === "live");
			expect(live[0].dash).toBe("dashed");
			expect(live[1].dash).toBeUndefined();
		});

		test("remote live chunks accumulate into one stroke", () => {
			connectAndJoin();
			const base = {
				t: "live",
				id: "x",
				authorId: "o",
				color: "#c00",
				size: 5,
				z: 3,
			};
			sock().receive({ ...base, points: [[0, 0, 0.5]] });
			sock().receive({ ...base, points: [[1, 1, 0.5]] });
			const live = client.liveStrokes();
			expect(live).toHaveLength(1);
			expect(live[0].points).toHaveLength(2);
			expect(live[0].color).toBe("#c00");
		});

		test("a finished stroke (add) or live_drop removes the live version", () => {
			connectAndJoin();
			const base = {
				t: "live",
				authorId: "o",
				color: "#c00",
				size: 5,
				z: 3,
				points: [[0, 0, 0.5]],
			};
			sock().receive({ ...base, id: "x" });
			sock().receive({ ...base, id: "y" });
			sock().receive({ t: "add", stroke: stroke("x", 3, "o") });
			expect(client.liveStrokes().map((s) => s.id)).toEqual(["y"]);
			sock().receive({ t: "live_drop", ids: ["y"] });
			expect(client.liveStrokes()).toEqual([]);
		});

		test("live strokes are forgotten when the connection drops", () => {
			connectAndJoin();
			sock().receive({
				t: "live",
				id: "x",
				authorId: "o",
				color: "#c00",
				size: 5,
				z: 3,
				points: [[0, 0, 0.5]],
			});
			sock().drop();
			expect(client.liveStrokes()).toEqual([]);
		});
	});

	describe("live shapes (R-141)", () => {
		const rect = (id: string, x: number): Stroke => ({
			id,
			authorId: "me",
			color: "#111",
			size: 4,
			z: 1,
			kind: "rect",
			fill: "#c00",
			points: [
				[0, 0, 0.5],
				[x, x, 0.5],
			],
		});
		const liveSent = () => sock().sent.filter((m) => m.t === "live");

		test("a shape being dragged goes out whole, at most once per flush and only when it changed", () => {
			connectAndJoin();
			client.liveUpdate(rect("s", 10));
			client.liveUpdate(rect("s", 20));
			flush();
			const last = rect("s", 30);
			client.liveUpdate(last);
			flush();
			client.liveUpdate(last); // the same preview again: nothing new to tell
			flush();
			expect(liveSent()).toEqual([
				{ t: "live", id: "s", stroke: rect("s", 20) },
				{ t: "live", id: "s", stroke: rect("s", 30) },
			]);
		});

		test("a stroke that turns into a shape (R-095) goes on as the shape", () => {
			connectAndJoin();
			const s = stroke("k");
			client.liveUpdate(s);
			flush();
			client.liveUpdate(rect("k", 15));
			flush();
			const live = liveSent();
			expect(live).toHaveLength(2);
			expect(live[0].points).toBeDefined();
			expect(live[1]).toEqual({ t: "live", id: "k", stroke: rect("k", 15) });
		});

		test("a preview let go of without being added is ended for the others", () => {
			connectAndJoin();
			client.liveUpdate(rect("s", 10));
			flush();
			client.liveEnd();
			expect(sock().sent.filter((m) => m.t === "live_end")).toEqual([
				{ t: "live_end", id: "s" },
			]);
			client.liveEnd(); // nothing more to end
			expect(sock().sent.filter((m) => m.t === "live_end")).toHaveLength(1);
		});

		test("a finished element needs no end, and a preview never sent is not ended", () => {
			connectAndJoin();
			const done = rect("s", 10);
			client.liveUpdate(done);
			flush();
			board.addStroke(done);
			client.liveEnd();
			client.liveUpdate(rect("t", 10)); // let go of before the frame came
			client.liveEnd();
			flush();
			expect(sock().sent.map((m) => m.t)).not.toContain("live_end");
			expect(liveSent()).toHaveLength(1);
		});

		test("a remote shape replaces its preview each time and looks like the author's", () => {
			connectAndJoin();
			sock().receive({ t: "live", id: "s", stroke: rect("s", 10) });
			sock().receive({ t: "live", id: "s", stroke: rect("s", 40) });
			expect(client.liveStrokes()).toEqual([rect("s", 40)]);
			sock().receive({ t: "add", stroke: rect("s", 40) });
			expect(client.liveStrokes()).toEqual([]);
			expect(board.get("s")).toBeDefined();
		});

		test("a remote freehand preview becomes the shape it snapped into", () => {
			connectAndJoin();
			sock().receive({
				t: "live",
				id: "k",
				authorId: "o",
				color: "#111",
				size: 4,
				z: 1,
				points: [[0, 0, 0.5]],
			});
			sock().receive({ t: "live", id: "k", stroke: rect("k", 12) });
			expect(client.liveStrokes()).toEqual([rect("k", 12)]);
			// A late chunk of the stroke does not grow the shape.
			sock().receive({ t: "live", id: "k", points: [[5, 5, 0.5]] });
			expect(client.liveStrokes()).toEqual([rect("k", 12)]);
		});

		test("a remote shape for another id or with broken points is left out", () => {
			connectAndJoin();
			sock().receive({ t: "live", id: "a", stroke: rect("b", 10) });
			sock().receive({
				t: "live",
				id: "c",
				stroke: { ...rect("c", 1), points: [["x", 0, 0]] },
			});
			expect(client.liveStrokes()).toEqual([]);
		});

		test("a remote shape repaints only the live layer", () => {
			const onLive = vi.fn();
			client.close();
			client = new SyncClient(board, {
				createSocket: () => {
					const s = new FakeSocket();
					sockets.push(s);
					return s;
				},
				onUpdate,
				onLive,
				schedule: () => {},
			});
			client.connect();
			connectAndJoin();
			vi.mocked(onUpdate).mockClear();
			sock().receive({ t: "live", id: "s", stroke: rect("s", 10) });
			expect(onLive).toHaveBeenCalledTimes(1);
			expect(onUpdate).not.toHaveBeenCalled();
		});
	});

	describe("cursors", () => {
		const cursorsSent = () => sock().sent.filter((m) => m.t === "cursor");

		test("our pointer position goes out with our id and name", () => {
			connectAndJoin();
			client.cursorMove(12.5, 40);
			flush();
			expect(cursorsSent()).toEqual([
				{ t: "cursor", id: "me", name: "Ola", x: 12.5, y: 40 },
			]);
		});

		test("only the latest position is sent per flush, and an unchanged one is not repeated", () => {
			connectAndJoin();
			client.cursorMove(1, 1);
			client.cursorMove(2, 2);
			client.cursorMove(3, 3);
			flush();
			expect(cursorsSent()).toHaveLength(1);
			expect(cursorsSent()[0]).toMatchObject({ x: 3, y: 3 });
			clock += 100;
			client.cursorMove(3, 3);
			flush();
			expect(cursorsSent()).toHaveLength(1);
		});

		test("sending is rate limited to about 30 per second", () => {
			connectAndJoin();
			client.cursorMove(1, 1);
			flush();
			clock += 10;
			client.cursorMove(2, 2);
			flush(); // too soon: held back, rescheduled
			expect(cursorsSent()).toHaveLength(1);
			clock += 40;
			flush();
			expect(cursorsSent()).toHaveLength(2);
			expect(cursorsSent()[1]).toMatchObject({ x: 2, y: 2 });
		});

		test("cursorHide tells the others to hide us, once", () => {
			connectAndJoin();
			client.cursorMove(1, 1);
			flush();
			client.cursorHide();
			client.cursorHide();
			expect(cursorsSent().filter((m) => m.hidden)).toEqual([
				{ t: "cursor", id: "me", hidden: true },
			]);
		});

		/** Time passing with a server that keeps answering, so the connection stays up. */
		const pass = (seconds: number) => {
			for (let i = 0; i < seconds; i++) {
				clock += 1000;
				sock().receive({ t: "pong" });
				vi.advanceTimersByTime(1000);
			}
		};

		test("a cursor at rest is sent again, so the others do not drop it", () => {
			connectAndJoin();
			client.cursorMove(7, 8);
			flush();
			pass(30);
			const sent = cursorsSent();
			expect(sent.length).toBeGreaterThanOrEqual(4); // well within the 15 s limit
			expect(sent.at(-1)).toEqual({
				t: "cursor",
				id: "me",
				name: "Ola",
				x: 7,
				y: 8,
			});
		});

		test("a hidden cursor is not sent again", () => {
			connectAndJoin();
			client.cursorMove(7, 8);
			flush();
			client.cursorHide();
			pass(30);
			expect(cursorsSent()).toHaveLength(2); // the position and the hide
		});

		test("nothing is sent while disconnected", () => {
			client.cursorMove(1, 1);
			flush();
			expect(cursorsSent()).toEqual([]);
		});

		test("other people's cursors are tracked and reported", () => {
			connectAndJoin();
			sock().receive({ t: "cursor", id: "b", name: "Kuba", x: 5, y: 6 });
			expect(client.cursors()).toEqual([{ id: "b", name: "Kuba", x: 5, y: 6 }]);
			expect(onCursors).toHaveBeenCalled();
		});

		test("a cursor message does not repaint the board", () => {
			connectAndJoin();
			const before = (onUpdate as ReturnType<typeof vi.fn>).mock.calls.length;
			sock().receive({ t: "cursor", id: "b", name: "Kuba", x: 5, y: 6 });
			expect((onUpdate as ReturnType<typeof vi.fn>).mock.calls.length).toBe(
				before,
			);
		});

		test("a newer position replaces the older one", () => {
			connectAndJoin();
			sock().receive({ t: "cursor", id: "b", name: "Kuba", x: 5, y: 6 });
			sock().receive({ t: "cursor", id: "b", name: "Kuba", x: 50, y: 60 });
			expect(client.cursors()).toEqual([
				{ id: "b", name: "Kuba", x: 50, y: 60 },
			]);
		});

		test("hidden and cursor_drop remove cursors", () => {
			connectAndJoin();
			sock().receive({ t: "cursor", id: "b", name: "Kuba", x: 1, y: 1 });
			sock().receive({ t: "cursor", id: "c", name: "Ewa", x: 2, y: 2 });
			sock().receive({ t: "cursor", id: "b", hidden: true });
			expect(client.cursors().map((c) => c.id)).toEqual(["c"]);
			sock().receive({ t: "cursor_drop", ids: ["c"] });
			expect(client.cursors()).toEqual([]);
		});

		test("a cursor that stopped updating expires after 15 seconds", () => {
			connectAndJoin();
			sock().receive({ t: "cursor", id: "b", name: "Kuba", x: 1, y: 1 });
			clock += 14_000;
			expect(client.cursors()).toHaveLength(1);
			clock += 2_000;
			expect(client.cursors()).toEqual([]);
		});

		test("cursors are forgotten when the connection drops", () => {
			connectAndJoin();
			sock().receive({ t: "cursor", id: "b", name: "Kuba", x: 1, y: 1 });
			sock().drop();
			expect(client.cursors()).toEqual([]);
		});
	});

	describe("updates", () => {
		const moved = (id: string): Stroke => ({
			...stroke(id),
			points: [[7, 7, 0.5]],
		});

		test("a local update is sent after the add", () => {
			connectAndJoin();
			board.addStroke(stroke("1"));
			board.updateElement("me", moved("1"));
			expect(sock().sent).toEqual([
				{ t: "add", stroke: stroke("1") },
				{ t: "update", stroke: moved("1") },
			]);
		});

		test("a remote update replaces the element and repaints", () => {
			connectAndJoin([stroke("1")]);
			sock().receive({ t: "update", stroke: moved("1") });
			expect(board.strokes[0].points[0]).toEqual([7, 7, 0.5]);
			expect(onUpdate).toHaveBeenCalled();
		});

		test("the echo of our own update clears it, so it is not re-sent", () => {
			connectAndJoin();
			board.addStroke(stroke("1"));
			board.updateElement("me", moved("1"));
			sock().receive({ t: "add", stroke: stroke("1") });
			sock().receive({ t: "update", stroke: moved("1") });
			sock().drop();
			vi.advanceTimersByTime(10_000);
			sock().open();
			sock().receive({ t: "snapshot", strokes: [moved("1")] });
			expect(sock().sent).toEqual([]);
		});

		test("an update the server never confirmed is re-sent after reconnecting", () => {
			connectAndJoin([stroke("1")]);
			board.updateElement("me", moved("1"));
			sock().drop();
			vi.advanceTimersByTime(10_000);
			sock().open();
			sock().receive({ t: "snapshot", strokes: [stroke("1")] });
			expect(sock().sent).toEqual([{ t: "update", stroke: moved("1") }]);
			expect(board.strokes[0].points[0]).toEqual([7, 7, 0.5]);
		});

		test("an element added and edited while offline is re-sent as one add with the latest content", () => {
			connectAndJoin();
			sock().drop();
			board.addStroke(stroke("1"));
			board.updateElement("me", moved("1"));
			vi.advanceTimersByTime(10_000);
			sock().open();
			sock().receive({ t: "snapshot", strokes: [] });
			expect(sock().sent).toEqual([{ t: "add", stroke: moved("1") }]);
		});

		test("the add being confirmed does not forget an update still in flight", () => {
			connectAndJoin();
			board.addStroke(stroke("1"));
			board.updateElement("me", moved("1"));
			sock().receive({ t: "add", stroke: stroke("1") }); // only the add came back so far
			sock().drop();
			vi.advanceTimersByTime(10_000);
			sock().open();
			sock().receive({ t: "snapshot", strokes: [stroke("1")] });
			expect(sock().sent).toEqual([{ t: "update", stroke: moved("1") }]);
		});
	});

	describe("board background", () => {
		test("the snapshot and later changes report the background without repainting twice", () => {
			const onBackground = vi.fn();
			const b = new Board();
			const socket = new FakeSocket();
			const update = vi.fn();
			const c = new SyncClient(b, {
				createSocket: () => socket,
				onUpdate: update,
				onBackground,
			});
			c.connect();
			socket.open();
			socket.receive({ t: "snapshot", strokes: [], background: "grid" });
			expect(onBackground).toHaveBeenLastCalledWith("grid");
			update.mockClear();
			socket.receive({ t: "background", value: "dots" });
			expect(onBackground).toHaveBeenLastCalledWith("dots");
			expect(update).not.toHaveBeenCalled();
			socket.receive({ t: "background", value: "stars" });
			expect(onBackground).toHaveBeenCalledTimes(2);
			c.close();
		});
	});

	describe("who is on the board and its name (R-045, R-046)", () => {
		const connected = (extra: Record<string, unknown> = {}) => {
			const socket = new FakeSocket();
			const update = vi.fn();
			const c = new SyncClient(new Board(), {
				createSocket: () => socket,
				onUpdate: update,
				...extra,
			});
			c.connect();
			socket.open();
			return { socket, update, c };
		};

		test("the list of people is reported as it arrives, without repainting the board", () => {
			const onPeers = vi.fn();
			const { socket, update, c } = connected({ onPeers });
			socket.receive({ t: "snapshot", strokes: [] });
			update.mockClear();
			socket.receive({
				t: "peers",
				peers: [
					{ id: "a1", name: "Ann" },
					{ id: "b1", name: "Bob" },
				],
			});
			expect(onPeers).toHaveBeenLastCalledWith([
				{ id: "a1", name: "Ann" },
				{ id: "b1", name: "Bob" },
			]);
			expect(c.peers()).toEqual([
				{ id: "a1", name: "Ann" },
				{ id: "b1", name: "Bob" },
			]);
			expect(update).not.toHaveBeenCalled();
			c.close();
		});

		test("a person who may not draw is marked", () => {
			const { socket, c } = connected();
			socket.receive({
				t: "peers",
				peers: [
					{ id: "a1", name: "Ann", muted: true },
					{ id: "b1", name: "Bob" },
				],
			});
			expect(c.peers()).toEqual([
				{ id: "a1", name: "Ann", muted: true },
				{ id: "b1", name: "Bob" },
			]);
			c.close();
		});

		test("the owner can take away and give back drawing by sending a perm", () => {
			const { socket, c } = connected();
			socket.open();
			c.setDrawing("a1", false);
			c.setDrawing("a1", true);
			expect(socket.sent.slice(-2)).toEqual([
				{ t: "perm", id: "a1", draw: false },
				{ t: "perm", id: "a1", draw: true },
			]);
			c.close();
		});

		test("entries that are not a person are skipped", () => {
			const onPeers = vi.fn();
			const { socket, c } = connected({ onPeers });
			socket.receive({
				t: "peers",
				peers: [
					{ id: "a1", name: "Ann" },
					{ id: 3 },
					"x",
					null,
					{ name: "no id" },
				],
			});
			expect(onPeers).toHaveBeenLastCalledWith([{ id: "a1", name: "Ann" }]);
			socket.receive({ t: "peers", peers: "nope" });
			expect(onPeers).toHaveBeenCalledTimes(1);
			c.close();
		});

		test("when the connection drops nobody is shown as here until the server says so again", () => {
			const onPeers = vi.fn();
			const { socket, c } = connected({ onPeers });
			socket.receive({ t: "peers", peers: [{ id: "a1", name: "Ann" }] });
			socket.drop();
			expect(onPeers).toHaveBeenLastCalledWith([]);
			expect(c.peers()).toEqual([]);
			c.close();
		});

		test("a new name of the board is reported, only a real text", () => {
			const onName = vi.fn();
			const { socket, update, c } = connected({ onName });
			socket.receive({ t: "name", value: "Lekcja 5" });
			expect(onName).toHaveBeenLastCalledWith("Lekcja 5");
			expect(update).not.toHaveBeenCalled();
			socket.receive({ t: "name", value: 7 });
			socket.receive({ t: "name", value: "" });
			expect(onName).toHaveBeenCalledTimes(1);
			c.close();
		});
	});

	describe("a connection that went silent (heartbeat)", () => {
		const pings = (s: FakeSocket) => s.sent.filter((m) => m.t === "ping");
		const tick = (ms: number) => {
			clock += ms;
			vi.advanceTimersByTime(ms);
		};

		test("a quiet board is asked whether it is alive, and an answer keeps the connection", () => {
			connectAndJoin();
			tick(25_000);
			expect(pings(sock()).length).toBe(1);
			sock().receive({ t: "pong" });
			tick(25_000);
			expect(sockets.length).toBe(1);
			expect(sock().closed).toBe(false);
		});

		test("when nothing comes back the connection is dropped and opened again", () => {
			connectAndJoin();
			const dead = sock();
			tick(60_000);
			expect(dead.closed).toBe(true);
			tick(1_000); // the new connection waits for its retry delay
			expect(sockets.length).toBe(2);
		});

		test("coming back to the page checks at once, and a silent connection is replaced", () => {
			connectAndJoin();
			const dead = sock();
			tick(10_000);
			client.checkAlive();
			expect(pings(dead).length).toBeGreaterThan(0);
			tick(5_000); // no answer
			expect(dead.closed).toBe(true);
		});

		test("an answer to the check keeps the connection", () => {
			connectAndJoin();
			tick(10_000);
			client.checkAlive();
			sock().receive({ t: "pong" });
			tick(5_000);
			expect(sock().closed).toBe(false);
			expect(sockets.length).toBe(1);
		});

		test("messages of the board count as being alive: no ping while they come", () => {
			connectAndJoin();
			for (let i = 0; i < 6; i++) {
				tick(8_000);
				sock().receive({ t: "peers", peers: [] });
			}
			expect(pings(sock()).length).toBe(0);
		});
	});
	describe("what the network sends is checked before the board takes it", () => {
		const bad = (over: object) => ({ ...stroke("7"), ...over });
		const ids = () => board.strokes.map((s) => s.id);

		test("an element with unusable points or id is dropped, add and update", () => {
			connectAndJoin([stroke("1")]);
			sock().receive({
				t: "add",
				stroke: bad({ id: "a", points: [["x", 1, 1]] }),
			});
			sock().receive({
				t: "add",
				stroke: bad({ id: "b", points: [[NaN, 1, 1]] }),
			});
			sock().receive({ t: "add", stroke: bad({ id: "c", points: "no" }) });
			sock().receive({ t: "add", stroke: bad({ id: "d".repeat(500) }) });
			sock().receive({ t: "add", stroke: bad({ id: 5 }) });
			sock().receive({
				t: "update",
				stroke: bad({ id: "1", points: [[null, 0, 1]] }),
			});
			expect(ids()).toEqual(["1"]);
			expect(board.strokes[0].points).toEqual([[0, 0, 0.5]]);
		});

		test("a good add still works", () => {
			connectAndJoin();
			sock().receive({ t: "add", stroke: stroke("9") });
			expect(ids()).toEqual(["9"]);
		});

		test("live points that are not numbers are left out, and a live stroke stops growing at a limit", () => {
			connectAndJoin();
			const base = {
				t: "live",
				id: "x",
				authorId: "o",
				color: "#c00",
				size: 5,
				z: 3,
			};
			sock().receive({
				...base,
				points: [
					[0, 0, 0.5],
					["a", 1, 1],
					[Infinity, 0, 1],
				],
			});
			expect(client.liveStrokes()[0].points).toEqual([[0, 0, 0.5]]);
			const chunk = Array.from({ length: 10_000 }, () => [1, 1, 0.5]);
			for (let i = 0; i < 30; i++) sock().receive({ ...base, points: chunk });
			expect(client.liveStrokes()[0].points.length).toBeLessThanOrEqual(
				100_000,
			);
		});
	});

	describe("how a 3D sheet is looked at (R-132, ADR 0036)", () => {
		const sheet = (yaw: number, extra: Partial<Stroke> = {}): Stroke => ({
			id: "sp",
			authorId: "other",
			kind: "space",
			color: "#111111",
			size: 2,
			z: 5,
			points: [
				[0, 0, 0.5],
				[480, 480, 0.5],
			],
			cam: { yaw, pitch: 20, zoom: 1, pan: [0, 0] },
			...extra,
		});
		const withView = () => {
			const onView = vi.fn();
			const c = new SyncClient(board, {
				createSocket: () => {
					const s = new FakeSocket();
					sockets.push(s);
					return s;
				},
				onUpdate,
				onView,
				self: { authorId: "me", name: "Ola" },
			});
			c.connect();
			connectAndJoin([sheet(10)]);
			return onView;
		};

		test("another person's turn is told as a view, without repainting the board", () => {
			const onView = withView();
			const calls = vi.mocked(onUpdate).mock.calls.length;
			sock().receive({ t: "update", stroke: sheet(40) });
			expect(board.get("sp")?.cam?.yaw).toBe(40);
			expect(onView).toHaveBeenCalledWith(board.get("sp"));
			expect(vi.mocked(onUpdate).mock.calls.length).toBe(calls);
			// Any other change of the sheet repaints as usual.
			sock().receive({ t: "update", stroke: sheet(40, { color: "#d32f2f" }) });
			expect(vi.mocked(onUpdate).mock.calls.length).toBe(calls + 1);
		});

		test("another person's look around a graph is told as a view too (R-126)", () => {
			const onView = withView();
			const graph = (extra: Partial<Stroke> = {}): Stroke => {
				const { cam: _, ...rest } = sheet(0);
				return { ...rest, id: "pl", kind: "plane", ...extra };
			};
			sock().receive({ t: "add", stroke: graph() });
			const calls = vi.mocked(onUpdate).mock.calls.length;
			sock().receive({
				t: "update",
				stroke: graph({ view: [2, 1], cell: 60 }),
			});
			expect(board.get("pl")?.view).toEqual([2, 1]);
			expect(onView).toHaveBeenCalledWith(board.get("pl"));
			expect(vi.mocked(onUpdate).mock.calls.length).toBe(calls);
			// Moving the sheet itself repaints as usual.
			sock().receive({ t: "update", stroke: graph({ rot: 1 }) });
			expect(vi.mocked(onUpdate).mock.calls.length).toBe(calls + 1);
		});

		test("the echo of an older view of ours is skipped: the newer one stays", () => {
			withView();
			board.setView("sp", { yaw: 50, pitch: 20, zoom: 1, pan: [0, 0] });
			board.setView("sp", { yaw: 60, pitch: 20, zoom: 1, pan: [0, 0] });
			sock().receive({ t: "update", stroke: sheet(50) });
			expect(board.get("sp")?.cam?.yaw).toBe(60);
			sock().receive({ t: "update", stroke: sheet(60) });
			expect(board.get("sp")?.cam?.yaw).toBe(60);
		});
	});
});

describe("SyncClient load progress (R-144)", () => {
	test("tells how much of the board has come, when it is on, and when the connection drops", () => {
		vi.useFakeTimers();
		const sockets: FakeSocket[] = [];
		const events: unknown[] = [];
		const c = new SyncClient(new Board(), {
			createSocket: () => {
				const s = new FakeSocket();
				sockets.push(s);
				return s;
			},
			onUpdate: () => {},
			schedule: () => {},
			onLoading: (got, total) => events.push(["loading", got, total]),
			onLoaded: () => events.push("loaded"),
			onDropped: () => events.push("dropped"),
		});
		c.connect();
		const sock = () => sockets[sockets.length - 1];
		sock().open();
		sock().receive({ t: "snapshot_start", background: "plain", total: 3 });
		sock().receive({
			t: "snapshot_chunk",
			strokes: [stroke("1"), stroke("2")],
		});
		sock().drop(); // cut off halfway: the next snapshot starts again
		vi.advanceTimersByTime(1000);
		sock().open();
		sock().receive({ t: "snapshot_start", background: "plain", total: 3 });
		sock().receive({
			t: "snapshot_chunk",
			strokes: [stroke("1"), stroke("2")],
		});
		sock().receive({ t: "snapshot_chunk", strokes: [stroke("3")] });
		sock().receive({ t: "snapshot_end" });
		// An older server sends the board whole, with no progress.
		sock().receive({ t: "snapshot", strokes: [] });
		expect(events).toEqual([
			["loading", 0, 3],
			["loading", 2, 3],
			"dropped",
			["loading", 0, 3],
			["loading", 2, 3],
			["loading", 3, 3],
			"loaded",
			"loaded",
		]);
		c.close();
		vi.useRealTimers();
	});
});
