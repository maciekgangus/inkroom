import { useState } from "preact/hooks";
import type { ContactSuggestion } from "../api";
import * as api from "../api";
import { DialogShell } from "../board-organize-dialog";
import type { Act } from "./common";
import "./dialogs.css";
import { toLocalInput } from "./grid";

/** A pre-filled time range for the create dialog (from a click or a drag on the grid). */
export interface LessonDraft {
	start: Date;
	end: Date;
}

/**
 * The "new lesson" dialog (R-104, R-130): student with friend suggestions (R-123), title,
 * date, time, duration and an optional weekly series (R-105). Sections follow the DESIGN.md
 * dialog spec: hairline rules, small muted labels, 44px inputs, full-width ink primary.
 */
export function LessonDialog({
	draft,
	contacts,
	error,
	onClose,
	act,
}: {
	draft: LessonDraft;
	contacts: ContactSuggestion[];
	/** The page-level mutation error, shown inside the dialog (a 409 stays visible here). */
	error: string;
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
			{error && (
				<p class="error" role="alert">
					{error}
				</p>
			)}
			<form class="cal-form dlg-form" onSubmit={submit}>
				<div class="dlg-section">
					<div class="dlg-field">
						<label class="dlg-label" htmlFor="cal-student">
							Uczeń
						</label>
						<input
							id="cal-student"
							name="student"
							list="cal-contacts"
							value={student}
							required
							autoComplete="off"
							spellcheck={false}
							placeholder="Nazwa użytkownika lub e-mail…"
							onInput={(e) => setStudent(e.currentTarget.value)}
						/>
						<datalist id="cal-contacts">
							{contacts.map((c) => (
								<option key={c.id} value={c.username} />
							))}
						</datalist>
					</div>
					<div class="dlg-field">
						<label class="dlg-label" htmlFor="cal-title">
							Tytuł
						</label>
						<input
							id="cal-title"
							name="title"
							value={title}
							autoComplete="off"
							placeholder="np. Matematyka…"
							onInput={(e) => setTitle(e.currentTarget.value)}
						/>
					</div>
					<div class="dlg-grid-3">
						<div class="dlg-field">
							<label class="dlg-label" htmlFor="cal-date">
								Data
							</label>
							<input
								id="cal-date"
								name="date"
								type="date"
								lang="pl"
								value={date}
								required
								onInput={(e) => setDate(e.currentTarget.value)}
							/>
						</div>
						<div class="dlg-field">
							<label class="dlg-label" htmlFor="cal-time">
								Godzina
							</label>
							<input
								id="cal-time"
								name="time"
								type="time"
								lang="pl"
								value={time}
								required
								onInput={(e) => setTime(e.currentTarget.value)}
							/>
						</div>
						<div class="dlg-field">
							<label class="dlg-label" htmlFor="cal-minutes">
								Czas trwania
							</label>
							<input
								id="cal-minutes"
								name="minutes"
								type="number"
								min={15}
								max={720}
								step={15}
								placeholder="min…"
								value={minutes}
								onInput={(e) => setMinutes(Number(e.currentTarget.value))}
							/>
						</div>
					</div>
				</div>
				<div class="dlg-section">
					<label class="dlg-check">
						<input
							type="checkbox"
							checked={weekly}
							onChange={(e) => setWeekly(e.currentTarget.checked)}
						/>
						Powtarzaj co tydzień (seria)
					</label>
					{weekly && (
						<div class="dlg-field dlg-count">
							<label class="dlg-label" htmlFor="cal-count">
								Liczba zajęć w serii
							</label>
							<input
								id="cal-count"
								name="count"
								type="number"
								min={1}
								max={200}
								value={count}
								onInput={(e) => setCount(Number(e.currentTarget.value))}
							/>
						</div>
					)}
				</div>
				<div class="dlg-section">
					<button type="submit" class="primary dlg-submit" disabled={busy}>
						{busy ? "Dodawanie…" : "Dodaj zajęcie"}
					</button>
				</div>
			</form>
		</DialogShell>
	);
}
