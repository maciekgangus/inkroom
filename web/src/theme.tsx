import { useEffect, useState } from "preact/hooks";
import { closeOnDismiss } from "./dismiss";
import { Icon } from "./icon";

export type Theme = "light" | "dark";
/** What the user can pick: black is the dark theme on true black, for OLED screens (R-160). */
export type Look = Theme | "black";

const KEY = "inkroom.theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";
const listeners = new Set<() => void>();

function stored(): Look | null {
	try {
		const v = localStorage.getItem(KEY);
		return v === "light" || v === "dark" || v === "black" ? v : null;
	} catch {
		return null; // storage can be unavailable (private mode)
	}
}

/** The look in use: the user's choice on this device, otherwise the system setting (ADR 0010). */
export function currentLook(): Look {
	const system = globalThis.matchMedia?.(DARK_QUERY).matches ? "dark" : "light";
	return stored() ?? system;
}

/** Light or dark: what ink, logos and sheets go by. Black counts as dark. */
export function currentTheme(): Theme {
	return currentLook() === "light" ? "light" : "dark";
}

const THEME_COLORS: Record<Look, string> = {
	light: "#f7f7f9",
	dark: "#0e0f13",
	black: "#000000",
};

function syncThemeColorMeta(look: Look): void {
	const metas = [...document.querySelectorAll('meta[name="theme-color"]')];
	let primary = metas[0] as HTMLMetaElement | undefined;
	if (!primary) {
		primary = document.createElement("meta");
		primary.name = "theme-color";
		document.head?.append(primary);
	}
	for (const extra of metas.slice(1)) extra.remove();
	primary.removeAttribute("media");
	primary.setAttribute("content", THEME_COLORS[look]);
}

function apply(): void {
	const look = currentLook();
	const root = document.documentElement;
	root.dataset.theme = currentTheme();
	if (look === "black") root.dataset.black = "";
	else delete root.dataset.black;
	syncThemeColorMeta(look);
	for (const fn of listeners) fn();
}

/** Applies the theme at startup and follows later changes of the system setting. */
export function initTheme(): void {
	apply();
	globalThis.matchMedia?.(DARK_QUERY).addEventListener("change", apply);
}

/** Switches the theme and remembers the choice on this device. */
export function setTheme(look: Look): void {
	try {
		localStorage.setItem(KEY, look);
	} catch {
		// Not remembering is fine.
	}
	apply();
}

/** The current theme; the component re-renders when it changes. */
export function useTheme(): Theme {
	useLook();
	return currentTheme();
}

/** Like `useTheme`, telling black apart from dark. */
export function useLook(): Look {
	const [, rerender] = useState(0);
	useEffect(() => {
		const fn = () => rerender((n) => n + 1);
		listeners.add(fn);
		return () => {
			listeners.delete(fn);
		};
	}, []);
	return currentLook();
}

export const BLACK = "#111111";
const WHITE = "#ffffff";
/** The light violet of the logo: seen on the dark board and on white pages and images alike. */
const DARK_INK = "#8f8fff";

/**
 * The colour to paint a stored ink colour with. In dark mode the default black is shown
 * as light violet (white would vanish on a white page or image) and white as black, so one
 * board reads well in both themes (R-026).
 */
export function displayColor(color: string, theme: Theme): string {
	if (theme !== "dark") return color;
	const c = color.toLowerCase();
	if (c === BLACK) return DARK_INK;
	if (c === WHITE) return BLACK;
	return color;
}

type WithTransition = Document & {
	startViewTransition?: (update: () => void) => unknown;
};

/**
 * Switches the theme with a short cross-fade where the browser can (View Transitions), and at
 * once where it cannot, the user asked for less motion, or the board page is shown: there the
 * transition would snapshot the two full-screen canvases, which is the lag felt on a tablet,
 * and the canvas is repainted in the new colours at once anyway. The update must not wait for
 * animation frames: rendering is paused while it runs, so they never come and the browser
 * aborts the transition only after its 4 s timeout, with the page frozen until then.
 */
function switchTheme(look: Look): void {
	const doc = document as WithTransition;
	const calm = globalThis.matchMedia?.(
		"(prefers-reduced-motion: reduce)",
	).matches;
	const board = !!document.querySelector("canvas#board");
	if (!doc.startViewTransition || calm || board) {
		setTheme(look);
		return;
	}
	doc.startViewTransition(() => setTheme(look));
}

const LOOKS: [Look, string][] = [
	["light", "Jasny"],
	["dark", "Ciemny"],
	["black", "Czarny (OLED)"],
];

/** A button that offers the light, the dark and the black theme. */
export function ThemeToggle() {
	const look = useLook();
	const [open, setOpen] = useState(false);
	useEffect(() => {
		if (open) return closeOnDismiss(".theme-choice", () => setOpen(false));
	}, [open]);
	return (
		<span class="theme-choice">
			<button
				type="button"
				aria-label="toggle theme"
				aria-haspopup="menu"
				aria-expanded={open}
				title="Motyw"
				onClick={() => setOpen(!open)}
			>
				<Icon name={look === "light" ? "moon" : "sun"} />
			</button>
			{open && (
				<div class="theme-menu" role="menu" aria-label="Motyw">
					{LOOKS.map(([id, name]) => (
						<button
							key={id}
							type="button"
							role="menuitemradio"
							aria-checked={look === id}
							onClick={() => {
								setOpen(false);
								if (id !== look) switchTheme(id);
							}}
						>
							{name}
						</button>
					))}
				</div>
			)}
		</span>
	);
}
