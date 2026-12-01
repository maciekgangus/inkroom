import { useState } from "preact/hooks";
import type { Lesson } from "../api";
import * as api from "../api";
import { DialogShell } from "../board-organize-dialog";
import { Icon } from "../icon";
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
 * teacher), status, the linked board as a button, a move request, and delete — edit and delete
 * only for the teacher (the role comes from the API field `role`). Sections follow the DESIGN.md
 * dialog spec: hairline rules with small muted labels between Termin, Status, Tablica, the move
 * request and the danger row. The lesson journal (note/homework, R-108) stays in the API but is
 * not shown in the calendar view (user request 2026-12-01).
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
					<span class={`cal-role-pill${teacher ? "" : " cal-role-student"}`}>
						{teacher ? "prowadzący" : "uczeń"}
					</span>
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
						<button
							type="button"
							class="cal-board-btn"
							onClick={() => navigate(`/b/${l.boardId}`)}
						>
							<Icon name="link" /> Tablica zajęcia
						</button>
					) : (
						teacher && (
							<div class="dlg-actions-row">
								<button
									type="button"
									class="cal-board-btn"
									onClick={() => void act(() => api.linkLessonBoard(l.id))}
								>
									<Icon name="plus" /> Utwórz tablicę
								</button>
							</div>
						)
					)}
					{!l.boardId && !teacher && (
						<p class="muted dlg-range">Nie połączono jeszcze z tablicą.</p>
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
