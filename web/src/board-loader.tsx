/** What the loader of a board shows (R-144). */
export interface LoadState {
	/** Elements of the board that came so far, of `total` (0 until the server says). */
	got: number;
	total: number;
	/** The connection dropped before the board came: it is being opened again. */
	reconnecting: boolean;
	/** The board is on (only its first picture is being drawn): the pen may go through. */
	applied: boolean;
}

/**
 * Covers the board while it loads (R-144): a spinner, the words and the share that came. Until
 * the board is on, it also catches the pen, as a stroke drawn before would be replaced by the
 * board coming from the server; the toolbars stay above it.
 */
export function BoardLoader({ state }: { state: LoadState }) {
	const { got, total, reconnecting, applied } = state;
	return (
		<div class={`board-loader${applied ? " applied" : ""}`}>
			<div class="board-loader-card" role="status" aria-live="polite">
				<span class="board-loader-spinner" aria-hidden="true" />
				<span>
					{reconnecting ? "Łączenie ponownie…" : "Wczytywanie tablicy…"}
				</span>
				{!reconnecting && total > 0 && (
					<span class="board-loader-share">
						{Math.floor((Math.min(got, total) / total) * 100)}%
					</span>
				)}
			</div>
		</div>
	);
}
