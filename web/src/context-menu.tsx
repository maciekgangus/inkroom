import { useEffect, useRef } from "preact/hooks";
import { closeOnDismiss } from "./dismiss";
import { Icon } from "./icon";

export interface MenuItem {
	label: string;
	icon: Parameters<typeof Icon>[0]["name"];
	onSelect: () => void;
	disabled?: boolean;
}

interface Props {
	/** Where it opened, in client pixels. */
	x: number;
	y: number;
	items: MenuItem[];
	onClose: () => void;
	/** Selector of the button that toggles the menu: a press on it is left to that button. */
	trigger?: string;
}

const WIDTH = 220;
const ROW = 40;

/** The right-click menu: a list of actions that closes after one, on Escape or outside click. */
export function ContextMenu({ x, y, items, onClose, trigger }: Props) {
	const menuRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const before = document.activeElement as HTMLElement | null;
		menuRef.current
			?.querySelector<HTMLButtonElement>(
				'button[role="menuitem"]:not(:disabled)',
			)
			?.focus();
		const stop = closeOnDismiss(
			trigger ? `.context-menu, ${trigger}` : ".context-menu",
			onClose,
		);
		addEventListener("wheel", onClose, { passive: true });
		return () => {
			stop();
			removeEventListener("wheel", onClose);
			before?.focus?.();
		};
	}, [onClose, trigger]);

	// Keep it on screen when opened near the right or bottom edge.
	const left = Math.max(8, Math.min(x, innerWidth - WIDTH - 8));
	const top = Math.max(8, Math.min(y, innerHeight - items.length * ROW - 20));

	const onKeyDown = (e: KeyboardEvent) => {
		const buttons = [
			...(e.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>(
				'button[role="menuitem"]:not(:disabled)',
			),
		];
		if (buttons.length === 0) return;
		const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
		let next = -1;
		if (e.key === "ArrowDown") next = i < 0 ? 0 : (i + 1) % buttons.length;
		else if (e.key === "ArrowUp")
			next =
				i < 0 ? buttons.length - 1 : (i - 1 + buttons.length) % buttons.length;
		else if (e.key === "Home") next = 0;
		else if (e.key === "End") next = buttons.length - 1;
		if (next >= 0) {
			e.preventDefault();
			buttons[next].focus();
		}
	};

	return (
		<div
			ref={menuRef}
			class="context-menu"
			role="menu"
			style={{ left: `${left}px`, top: `${top}px` }}
			onKeyDown={onKeyDown}
		>
			{items.map((item) => (
				<button
					type="button"
					role="menuitem"
					key={item.label}
					disabled={item.disabled}
					onClick={() => {
						item.onSelect();
						onClose();
					}}
				>
					<Icon name={item.icon} />
					{item.label}
				</button>
			))}
		</div>
	);
}
