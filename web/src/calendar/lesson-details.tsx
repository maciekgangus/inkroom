import { useState } from "preact/hooks";
import type { Lesson } from "../api";
import * as api from "../api";
import { DialogShell } from "../board-organize-dialog";
import { type Act, STATUS_LABEL } from "./common";
import "./dialogs.css";
import { formatLessonRange, toLocalInput } from "./grid";

interface Props {
	lesson: Lesson;
	/** Whether the other person of the lesson is already in the saved contacts (R-123). */
	otherSaved: boolean;
	/** The page-level mutation error, shown inside the dialog (e.g. a 409 conflict). */
	error: string;
	onAddFriend: (username: string) => Promise<void>;
	onClose: () => void;
	act: Act;
	navigate: (to: string) => void;
}

/**
 * The lesson details panel (R-104, R-108, R-107, R-130): title and time (editable by the
 * teacher), status, lesson journal with homework and the linked board, a move request, and
 * delete — edit and delete only for the teacher. Sections follow the DESIGN.md dialog spec:
 * hairline rules with small muted labels between Termin, Status, Tablica, Dziennik, the move
 * request and the danger row.
 */
export function LessonDetails({
	lesson: l,
	otherSaved,
	error,
	onAddFriend,
	onClose,
	act,
	navigate,
}: Props) {
	const teacher = l.role === "teacher";
	const other = teacher ? l.student : l.teacher;
	const [title, setTitle] = useState(l.title);
	const [start, setStart] = useState(toLocalInput(new Date(l.start)));
	const [end, setEnd] = useState(toLocalInput(new Date(l.end)));
	const [note, setNote] = useState(l.note);
	const [homework, setHomework] = useState(l.homework);
	const [move, setMove] = useState("");
	const [moveNote, setMoveNote] = useState("");
	const minutes =
		(new Date(l.end).getTime() - new Date(l.start).getTime()) / 60000;

	return (
		<DialogShell title={l.title || "Zajęcia"} onClose={onClose}>
			{error && (
				<p class="error" role="alert">
					{error}
				</p>
			)}
			<div class="dlg-body">
				<p class="cal-details-who">
					{teacher ? `Uczeń: ${l.student}` : `Prowadzi: ${l.teacher}`}
					{other && !otherSaved && (
						<>
							{" "}
							<button
								type="button"
								class="org-owner-save"
								onClick={() => void onAddFriend(other)}
							>
								+ Do znajomych
							</button>
						</>
					)}
					{l.seriesId != null && " · zajęcia z serii"}
				</p>

				<section class="dlg-section">
					<span class="dlg-label">Termin</span>
					{teacher ? (
						<>
							<div class="dlg-field">
								<label class="dlg-label" htmlFor="ld-title">
									Tytuł
								</label>
								<input
									id="ld-title"
									value={title}
									onInput={(e) => setTitle(e.currentTarget.value)}
								/>
							</div>
							<div class="dlg-grid-2">
								<div class="dlg-field">
									<label class="dlg-label" htmlFor="ld-start">
										Początek
									</label>
									<input
										id="ld-start"
										name="start"
										type="datetime-local"
										lang="pl"
										value={start}
										onInput={(e) => setStart(e.currentTarget.value)}
									/>
								</div>
								<div class="dlg-field">
									<label class="dlg-label" htmlFor="ld-end">
										Koniec
									</label>
									<input
										id="ld-end"
										name="end"
										type="datetime-local"
										lang="pl"
										value={end}
										onInput={(e) => setEnd(e.currentTarget.value)}
									/>
								</div>
							</div>
							<div class="dlg-actions-row">
								<button
									type="button"
									onClick={() =>
										void act(() =>
											api.updateLesson(l.id, {
												title,
												start: new Date(start).toISOString(),
												end: new Date(end).toISOString(),
											}),
										)
									}
								>
									Zapisz
								</button>
							</div>
						</>
					) : (
						<p class="muted dlg-range">{formatLessonRange(l)}</p>
					)}
				</section>

				<section class="dlg-section">
					<span class="dlg-label">Status</span>
					<div class="dlg-pill-row">
						{(Object.keys(STATUS_LABEL) as Lesson["status"][]).map((s) => (
							<button
								type="button"
								key={s}
								class={`dlg-pill${l.status === s ? " dlg-pill-on" : ""}`}
								aria-pressed={l.status === s}
								disabled={!teacher}
								onClick={() =>
									void act(() => api.updateLesson(l.id, { status: s }))
								}
							>
								{STATUS_LABEL[s]}
							</button>
						))}
					</div>
				</section>

				<section class="dlg-section">
					<span class="dlg-label">Tablica</span>
					{l.boardId ? (
						<p class="dlg-board-link">
							<a
								href={`/b/${l.boardId}`}
								onClick={(e) => {
									e.preventDefault();
									navigate(`/b/${l.boardId}`);
								}}
							>
								Otwórz tablicę zajęcia
							</a>
						</p>
					) : (
						teacher && (
							<div class="dlg-actions-row">
								<button
									type="button"
									onClick={() => void act(() => api.linkLessonBoard(l.id))}
								>
									Utwórz tablicę
								</button>
							</div>
						)
					)}
					{!l.boardId && !teacher && (
						<p class="muted dlg-range">Nie połączono jeszcze z tablicą.</p>
					)}
				</section>

				<section class="dlg-section">
					<span class="dlg-label">Dziennik</span>
					<div class="dlg-field">
						<label class="dlg-label" htmlFor="ld-note">
							Notatka z lekcji
						</label>
						<textarea
							id="ld-note"
							class="dlg-area"
							value={note}
							disabled={!teacher}
							onInput={(e) => setNote(e.currentTarget.value)}
						/>
					</div>
					<div class="dlg-field">
						<label class="dlg-label" htmlFor="ld-homework">
							Praca domowa
						</label>
						<textarea
							id="ld-homework"
							class="dlg-area"
							value={homework}
							disabled={!teacher}
							onInput={(e) => setHomework(e.currentTarget.value)}
						/>
					</div>
					{teacher && (
						<div class="dlg-actions-row">
							<button
								type="button"
								onClick={() =>
									void act(() => api.updateLesson(l.id, { note, homework }))
								}
							>
								Zapisz notatki
							</button>
						</div>
					)}
				</section>

				{l.status === "scheduled" && (
					<fieldset class="dlg-section">
						<legend class="dlg-label">Prośba o zmianę terminu</legend>
						<div class="dlg-grid-2">
							<div class="dlg-field">
								<label class="dlg-label" htmlFor="ld-move">
									Nowy termin
								</label>
								<input
									id="ld-move"
									name="move"
									type="datetime-local"
									lang="pl"
									value={move}
									onInput={(e) => setMove(e.currentTarget.value)}
								/>
							</div>
							<div class="dlg-field">
								<label class="dlg-label" htmlFor="ld-move-note">
									Notatka
								</label>
								<input
									id="ld-move-note"
									name="move-note"
									autoComplete="off"
									placeholder="opcjonalnie…"
									value={moveNote}
									onInput={(e) => setMoveNote(e.currentTarget.value)}
								/>
							</div>
						</div>
						<div class="dlg-actions-row">
							<button
								type="button"
								disabled={!move}
								onClick={() => {
									const s = new Date(move);
									void act(() =>
										api.requestMove(l.id, {
											start: s.toISOString(),
											end: new Date(
												s.getTime() + minutes * 60000,
											).toISOString(),
											note: moveNote,
										}),
									);
									setMove("");
									setMoveNote("");
								}}
							>
								Zaproponuj termin
							</button>
						</div>
					</fieldset>
				)}

				{teacher && (
					<section class="dlg-section">
						<div class="row">
							<button
								type="button"
								class="danger-outline"
								onClick={() =>
									confirm("Usunąć zajęcia?") &&
									void act(() => api.deleteLesson(l.id))
								}
							>
								Usuń zajęcia
							</button>
						</div>
					</section>
				)}
			</div>
		</DialogShell>
	);
}
