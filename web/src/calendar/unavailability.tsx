import { useState } from "preact/hooks";
import type { Unavailable } from "../api";
import * as api from "../api";
import type { Act } from "./common";
import { formatLessonRange } from "./grid";

/** The unavailability section (R-106, R-130): the list of periods and the add form. */
export function UnavailabilitySection({
	unavailable,
	act,
}: {
	unavailable: Unavailable[];
	act: Act;
}) {
	const [start, setStart] = useState("");
	const [end, setEnd] = useState("");
	const [note, setNote] = useState("");
	return (
		<section class="cal-unavail">
			<h2>Niedostępność</h2>
			{unavailable.length === 0 && (
				<p class="muted">Nie oznaczono żadnego okresu niedostępności.</p>
			)}
			<ul>
				{unavailable.map((u) => (
					<li key={u.id}>
						{formatLessonRange(u)}
						{u.note && ` — ${u.note}`}{" "}
						<button
							type="button"
							onClick={() => void act(() => api.deleteUnavailable(u.id))}
						>
							Usuń
						</button>
					</li>
				))}
			</ul>
			<form
				class="row"
				onSubmit={(e) => {
					e.preventDefault();
					void act(async () => {
						await api.addUnavailable({
							start: new Date(start).toISOString(),
							end: new Date(end).toISOString(),
							note,
						});
						setStart("");
						setEnd("");
						setNote("");
					});
				}}
			>
				<input
					type="datetime-local"
					value={start}
					required
					aria-label="Od"
					onInput={(e) => setStart(e.currentTarget.value)}
				/>
				<input
					type="datetime-local"
					value={end}
					required
					aria-label="Do"
					onInput={(e) => setEnd(e.currentTarget.value)}
				/>
				<input
					placeholder="Notatka"
					value={note}
					onInput={(e) => setNote(e.currentTarget.value)}
				/>
				<button type="submit">Dodaj</button>
			</form>
		</section>
	);
}
