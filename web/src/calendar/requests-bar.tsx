import type { MoveRequest } from "../api";
import * as api from "../api";
import type { Act } from "./common";
import "./dialogs.css";
import { formatLessonRange } from "./grid";

/** Pending requests to move a lesson (R-107), above the calendar grid (R-130). */
export function RequestsBar({
	requests,
	act,
}: {
	requests: MoveRequest[];
	act: Act;
}) {
	if (requests.length === 0) return null;
	return (
		<section class="cal-requests">
			<h2>Prośby o zmianę terminu</h2>
			<ul>
				{requests.map((r) => (
					<li key={r.id} class="dlg-req">
						<div class="dlg-req-main">
							<span class="dlg-req-title">
								{r.mine ? "Twoja prośba" : `Prośba od ${r.from}`} — „
								{r.lessonTitle}”
							</span>
							<span class="dlg-req-range">
								{formatLessonRange({ start: r.start, end: r.end })}
							</span>
							{r.note && <span class="dlg-req-note">{r.note}</span>}
						</div>
						<div class="dlg-req-actions">
							{r.mine ? (
								<button
									type="button"
									onClick={() =>
										void act(() => api.answerRequest(r.id, "cancel"))
									}
								>
									Wycofaj
								</button>
							) : (
								<>
									<button
										type="button"
										class="primary"
										onClick={() =>
											void act(() => api.answerRequest(r.id, "accept"))
										}
									>
										Zaakceptuj
									</button>
									<button
										type="button"
										onClick={() =>
											void act(() => api.answerRequest(r.id, "reject"))
										}
									>
										Odrzuć
									</button>
								</>
							)}
						</div>
					</li>
				))}
			</ul>
		</section>
	);
}
