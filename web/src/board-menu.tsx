import type { MenuItem } from "./context-menu";
import { Icon } from "./icon";

/** Where the menu should open (client pixels), taken from the button that was pressed. */
export interface MenuAt {
	x: number;
	y: number;
}

/**
 * The entries of the board menu: for the owner, the invitation to their view (R-093), a copy of
 * the board (R-020) and its owners.
 */
export function boardMenuItems(
	onCopy?: () => void,
	onShortcuts?: () => void,
	onOwners?: () => void,
	onShowMyView?: () => void,
): MenuItem[] {
	return [
		...(onShowMyView
			? [
					{
						label: "Pokaż mój widok",
						icon: "eye" as const,
						onSelect: onShowMyView,
					},
				]
			: []),
		...(onCopy
			? [{ label: "Utwórz kopię", icon: "copy" as const, onSelect: onCopy }]
			: []),
		...(onOwners
			? [
					{
						label: "Właściciele tablicy…",
						icon: "users" as const,
						onSelect: onOwners,
					},
				]
			: []),
		...(onShortcuts
			? [
					{
						label: "Skróty klawiszowe",
						icon: "sliders" as const,
						onSelect: onShortcuts,
					},
				]
			: []),
	];
}

/**
 * The button at the end of the top bar. The menu itself is drawn by the board view, outside the
 * bar: the bar is transformed, which would make `position: fixed` relative to it.
 */
export function BoardMenuButton({ onOpen }: { onOpen: (at: MenuAt) => void }) {
	return (
		<button
			type="button"
			class="board-menu"
			aria-label="board menu"
			title="Menu tablicy"
			onClick={(e) => {
				const r = e.currentTarget.getBoundingClientRect();
				// In the column of a tablet held across (R-110) the menu opens beside the button.
				onOpen(
					e.currentTarget.closest(".l-column")
						? { x: r.right + 8, y: r.top }
						: { x: r.right - 220, y: r.bottom + 8 },
				);
			}}
		>
			<Icon name="more" />
		</button>
	);
}
