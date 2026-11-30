import { useState } from "preact/hooks";
import type { Lesson } from "../api";
import * as api from "../api";
import { DialogShell } from "../board-organize-dialog";
import { type Act, STATUS_LABEL } from "./common";
import { formatLessonRange, toLocalInput } from "./grid";

interface Props {
	lesson: Lesson;
	/** Whether the other person of the lesson is already in the saved contacts (R-123). */
	otherSaved: boolean;
	onAddFriend: (username: string) => Promise<void>;
	onClose: () => void;
	act: Act;
	navigate: (to: string) => void;
}

/**
 * The lesson details panel (R-104, R-108, R-107, R-130): title and time (editable by the
 * teacher), status, lesson journal with homework and the linked board, a move request, and
 * delete — edit and delete only for the teacher.
 */
export function LessonDetails({
	lesson: l,
	otherSaved,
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
			<div class="cal-form">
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

				{teacher ? (
					<>
						<label>
							Tytuł
							<input
								value={title}
								onInput={(e) => setTitle(e.currentTarget.value)}
							/>
						</label>
						<div class="row">
							<label>
								Początek
								<input
									type="datetime-local"
									value={start}
									onInput={(e) => setStart(e.currentTarget.value)}
								/>
							</label>
							<label>
								Koniec
								<input
									type="datetime-local"
									value={end}
									onInput={(e) => setEnd(e.currentTarget.value)}
								/>
							</label>
						</div>
						<p class="row">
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
						</p>
					</>
				) : (
					<p class="muted">{formatLessonRange(l)}</p>
				)}

				<div class="row cal-status-row">
					{(Object.keys(STATUS_LABEL) as Lesson["status"][]).map((s) => (
						<button
							type="button"
							key={s}
							class={l.status === s ? "cal-status-on" : ""}
							disabled={!teacher}
							onClick={() =>
								void act(() => api.updateLesson(l.id, { status: s }))
							}
						>
							{STATUS_LABEL[s]}
						</button>
					))}
				</div>

				{l.boardId ? (
					<p>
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
						<p>
							<button
								type="button"
								onClick={() => void act(() => api.linkLessonBoard(l.id))}
							>
								Utwórz tablicę
							</button>
						</p>
					)
				)}

				<label>
					Notatka z lekcji
					<textarea
						value={note}
						disabled={!teacher}
						onInput={(e) => setNote(e.currentTarget.value)}
					/>
				</label>
				<label>
					Praca domowa
					<textarea
						value={homework}
						disabled={!teacher}
						onInput={(e) => setHomework(e.currentTarget.value)}
					/>
				</label>
				{teacher && (
					<p class="row">
						<button
							type="button"
							onClick={() =>
								void act(() => api.updateLesson(l.id, { note, homework }))
							}
						>
							Zapisz notatki
						</button>
					</p>
				)}

				{l.status === "scheduled" && (
					<fieldset class="cal-move">
						<legend>Prośba o zmianę terminu</legend>
						<div class="row">
							<input
								type="datetime-local"
								value={move}
								aria-label="Nowy termin"
								onInput={(e) => setMove(e.currentTarget.value)}
							/>
							<input
								placeholder="Notatka"
								value={moveNote}
								onInput={(e) => setMoveNote(e.currentTarget.value)}
							/>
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
					<p class="row">
						<button
							type="button"
							class="danger"
							onClick={() =>
								confirm("Usunąć zajęcia?") &&
								void act(() => api.deleteLesson(l.id))
							}
						>
							Usuń zajęcia
						</button>
					</p>
				)}
			</div>
		</DialogShell>
	);
}
