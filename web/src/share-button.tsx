import { useEffect, useState } from "preact/hooks";
import { Icon } from "./icon";
import { hasFinePointer } from "./pointer";

/** How long "Skopiowano link" stays. */
const SAID_MS = 2000;

/**
 * Shares the link of the board (R-083): copies it and says so for a moment; where the browser
 * has the system share sheet and the main pointer is a finger (an iPad), opens that instead.
 */
export function ShareButton({
	boardId,
	title,
}: {
	boardId: string;
	title?: string;
}) {
	const [status, setStatus] = useState<"copied" | "failed" | null>(null);
	useEffect(() => {
		if (!status) return;
		const t = setTimeout(() => setStatus(null), SAID_MS);
		return () => clearTimeout(t);
	}, [status]);

	const share = async () => {
		const url = `${location.origin}/b/${boardId}`;
		if (typeof navigator.share === "function" && !hasFinePointer()) {
			try {
				await navigator.share({ title, url });
			} catch {
				// closed without sharing: nothing to say
			}
			return;
		}
		try {
			if (!navigator.clipboard?.writeText) throw new Error("unavailable");
			await navigator.clipboard.writeText(url);
			setStatus("copied");
		} catch {
			// the clipboard is refused (no HTTPS, no permission): announce so feedback isn't silent
			setStatus("failed");
		}
	};

	return (
		<div class="share-wrap">
			<button
				type="button"
				class="board-menu"
				aria-label="share"
				title="Udostępnij"
				onClick={share}
			>
				<Icon name="share" />
			</button>
			{status && (
				<span class="share-said" role="status">
					{status === "copied"
						? "Skopiowano link"
						: "Nie udało się skopiować linku"}
				</span>
			)}
		</div>
	);
}
