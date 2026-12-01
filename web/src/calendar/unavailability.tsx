import { useState } from "preact/hooks";
import type { Unavailable } from "../api";
import * as api from "../api";
import type { Act } from "./common";
import "./dialogs.css";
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
					<li key={u.id} class="dlg-unavail-row">
						<span class="dlg-unavail-when">
							{formatLessonRange(u)}
							{u.note && <span class="dlg-unavail-note"> — {u.note}</span>}
						</span>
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
				class="dlg-unavail-form"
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
				<div class="dlg-field">
					<label class="dlg-label" htmlFor="unavail-from">
						Od
					</label>
					<input
						id="unavail-from"
						name="from"
						type="datetime-local"
						lang="pl"
						value={start}
						required
						onInput={(e) => setStart(e.currentTarget.value)}
					/>
				</div>
				<div class="dlg-field">
					<label class="dlg-label" htmlFor="unavail-to">
						Do
					</label>
					<input
						id="unavail-to"
						name="to"
						type="datetime-local"
						lang="pl"
						value={end}
						required
						onInput={(e) => setEnd(e.currentTarget.value)}
					/>
				</div>
				<div class="dlg-field dlg-unavail-note-field">
					<label class="dlg-label" htmlFor="unavail-note">
						Notatka
					</label>
					<input
						id="unavail-note"
						name="note"
						autoComplete="off"
						placeholder="np. urlop…"
						value={note}
						onInput={(e) => setNote(e.currentTarget.value)}
					/>
				</div>
				<button type="submit" class="primary dlg-unavail-add">
					Dodaj
				</button>
			</form>
		</section>
	);
}
