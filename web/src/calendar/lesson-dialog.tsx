import { useState } from "preact/hooks";
import type { ContactSuggestion } from "../api";
import * as api from "../api";
import { DialogShell } from "../board-organize-dialog";
import type { Act } from "./common";
import { toLocalInput } from "./grid";

/** A pre-filled time range for the create dialog (from a click or a drag on the grid). */
export interface LessonDraft {
	start: Date;
	end: Date;
}

/**
 * The "new lesson" dialog (R-104, R-130): student with friend suggestions (R-123), title,
 * date, time, duration and an optional weekly series (R-105).
 */
export function LessonDialog({
	draft,
	contacts,
	onClose,
	act,
}: {
	draft: LessonDraft;
	contacts: ContactSuggestion[];
	onClose: () => void;
	act: Act;
}) {
	const [student, setStudent] = useState("");
	const [title, setTitle] = useState("");
	const [date, setDate] = useState(toLocalInput(draft.start).slice(0, 10));
	const [time, setTime] = useState(toLocalInput(draft.start).slice(11, 16));
	const [minutes, setMinutes] = useState(
		Math.max(
			15,
			Math.round((draft.end.getTime() - draft.start.getTime()) / 60000),
		),
	);
	const [weekly, setWeekly] = useState(false);
	const [count, setCount] = useState(10);
	const [busy, setBusy] = useState(false);

	const submit = async (e: Event) => {
		e.preventDefault();
		setBusy(true);
		const start = new Date(`${date}T${time}`);
		const ok = await act(async () => {
			if (weekly) {
				await api.createSeries({
					title,
					student,
					start: date,
					intervalWeeks: 1,
					slots: [{ day: (start.getDay() + 6) % 7, time, minutes }],
					count,
					zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
				});
			} else {
				await api.createLesson({
					title,
					student,
					start: start.toISOString(),
					end: new Date(start.getTime() + minutes * 60000).toISOString(),
				});
			}
		});
		setBusy(false);
		if (ok) onClose();
	};

	return (
		<DialogShell title="Nowe zajęcie" onClose={onClose}>
			<form class="cal-form" onSubmit={submit}>
				<label>
					Uczeń
					<input
						list="cal-contacts"
						value={student}
						required
						placeholder="Nazwa użytkownika lub e-mail"
						onInput={(e) => setStudent(e.currentTarget.value)}
					/>
					<datalist id="cal-contacts">
						{contacts.map((c) => (
							<option key={c.id} value={c.username} />
						))}
					</datalist>
				</label>
				<label>
					Tytuł
					<input
						value={title}
						placeholder="np. Matematyka"
						onInput={(e) => setTitle(e.currentTarget.value)}
					/>
				</label>
				<div class="row">
					<label>
						Data
						<input
							type="date"
							value={date}
							required
							onInput={(e) => setDate(e.currentTarget.value)}
						/>
					</label>
					<label>
						Godzina
						<input
							type="time"
							value={time}
							required
							onInput={(e) => setTime(e.currentTarget.value)}
						/>
					</label>
					<label>
						Czas trwania (min)
						<input
							type="number"
							min={15}
							max={720}
							step={15}
							value={minutes}
							onInput={(e) => setMinutes(Number(e.currentTarget.value))}
						/>
					</label>
				</div>
				<label class="cal-check">
					<input
						type="checkbox"
						checked={weekly}
						onChange={(e) => setWeekly(e.currentTarget.checked)}
					/>{" "}
					Powtarzaj co tydzień (seria)
				</label>
				{weekly && (
					<label>
						Liczba zajęć w serii
						<input
							type="number"
							min={1}
							max={200}
							value={count}
							onInput={(e) => setCount(Number(e.currentTarget.value))}
						/>
					</label>
				)}
				<p class="row">
					<button type="submit" class="primary" disabled={busy}>
						Dodaj zajęcie
					</button>
				</p>
			</form>
		</DialogShell>
	);
}
