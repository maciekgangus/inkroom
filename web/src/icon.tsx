/** Icon outlines on a 24 by 24 grid, drawn as one stroked path each. */
const ICONS = {
	plain:
		"M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z",
	dots: "M7 7h.01M12 7h.01M17 7h.01M7 12h.01M12 12h.01M17 12h.01M7 17h.01M12 17h.01M17 17h.01",
	grid: "M4 9h16M4 15h16M9 4v16M15 4v16",
	lines: "M4 7h16M4 12h16M4 17h16",
	sun: "M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8ZM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
	moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z",
	pen: "M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z",
	line: "M5 19 19 5",
	plane: "M4 4h16v16H4ZM12 4v16M4 12h16M8 9.5v5M16 9.5v5M9.5 8h5M9.5 16h5",
	rect: "M6 5h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z",
	circle: "M12 6c5 0 9 2.7 9 6s-4 6-9 6s-9-2.7-9-6s4-6 9-6Z",
	text: "M5 7V4h14v3M12 4v16M9 20h6",
	eraser:
		"m7 21-4.3-4.3a1 1 0 0 1 0-1.4l10-10a1 1 0 0 1 1.4 0l5.6 5.6a1 1 0 0 1 0 1.4L13 21M22 21H7M5 11l9 9",
	select: "M5 3l14 8-6.2 1.9L10 19Z",
	laser:
		"M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1",
	pan: "M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15",
	undo: "M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
	redo: "m15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13",
	plus: "M12 5v14M5 12h14",
	eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
	map: "M9 4 3 6.5v13L9 17l6 3 6-2.5v-13L15 7ZM9 4v13M15 7v13",
	fit: "M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4",
	"no-fill":
		"M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM4.5 19.5l15-15",
	bucket:
		"M5 12 12 5l7 7-6.5 6.5a2 2 0 0 1-2.8 0ZM12 5 9 2M5 12h14M20.5 16s1.5 1.7 1.5 2.7a1.5 1.5 0 0 1-3 0c0-1 1.5-2.7 1.5-2.7Z",
	opacity:
		"M12 3s6.5 6.6 6.5 11.2a6.5 6.5 0 0 1-13 0C5.5 9.6 12 3 12 3ZM12 8v12",
	width: "M4 6h16M4 11h16M4 17.5h16",
	wave: "M3 15c3-7 5-7 8-2.5s5 4.5 10-3",
	"style-solid": "M4 12h16",
	"style-dashed": "M3 12h4M10 12h4M17 12h4",
	"style-dotted": "M4 12h.01M8 12h.01M12 12h.01M16 12h.01M20 12h.01",
	sliders:
		"M3 7h6M13 7h8M11 4.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5ZM3 17h10M17 17h4M15 14.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5Z",
	list: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
	trapezoid: "M8 6h8l4 12H4Z",
	rhombus: "M12 3l8 9-8 9-8-9Z",
	parallelogram: "M8 6h12l-4 12H4Z",
	link: "M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1",
	share:
		"M12 3v12M8 7l4-4 4 4M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1",
	search: "M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14ZM20 20l-4.2-4.2",
	close: "M6 6l12 12M18 6 6 18",
	refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
	/** The two axes of a coordinate system, each with an arrow head. */
	axes: "M4 12h16M17 9l3 3-3 3M12 20V4M9 7l3-3 3 3",
	/** An empty square drawn with a dashed outline: nothing there. */
	"empty-square":
		"M5 4h3M11 4h2M16 4h3M20 5v3M20 11v2M20 16v3M19 20h-3M13 20h-2M8 20H5M4 19v-3M4 13v-2M4 8V5",
	check: "M5 12.5l4.5 4.5L19 7.5",
	lock: "M6 11h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1ZM8 11V8a4 4 0 0 1 8 0v3",
	alert: "M12 20a8 8 0 1 0 0-16a8 8 0 0 0 0 16ZM12 8.5v4M12 15.5h.01",
	tiles:
		"M5 4h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM14 4h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM5 13h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1ZM14 13h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1Z",
	file: "M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM14 3v5h5M9 13h6M9 17h6",
	download: "M12 4v11M7 11l5 5 5-5M5 20h14",
	record:
		"M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8ZM12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18Z",
	play: "M8 5v14l11-7Z",
	pause: "M8 5v14M16 5v14",
	film: "M4 5h16v14H4ZM8 5v14M16 5v14M4 9h4M4 15h4M16 9h4M16 15h4",
	image:
		"M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM8.5 10a1.5 1.5 0 1 0 0-3a1.5 1.5 0 0 0 0 3ZM20 15l-5-5L5 20",
	paste:
		"M9 4h6v3H9ZM15 5.5h2a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1h2",
	trash:
		"M4 7h16M10 11v6M14 11v6M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12M9 7V4h6v3",
	copy: "M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1ZM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1",
	duplicate: "M8 8h12v12H8ZM4 16V4h12",
	front: "M9 3h11v11H9ZM4 9v11h11",
	back: "M4 3h11v11H4ZM9 9h11v11H9Z",
	folder:
		"M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z",
	tag: "M12 3H5a2 2 0 0 0-2 2v7l8.6 8.6a2 2 0 0 0 2.8 0l5.2-5.2a2 2 0 0 0 0-2.8ZM7.5 7.5h.01",
	pin: "M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.78l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1a1.5 1.5 0 0 0 0-3H8a1.5 1.5 0 0 0 0 3a1 1 0 0 1 1 1Z",
	sparkle:
		"M11 3l1.6 4.9L17.5 9.5l-4.9 1.6L11 16l-1.6-4.9L4.5 9.5l4.9-1.6ZM18 14.5l.7 2.1 2.1.7-2.1.7-.7 2.1-.7-2.1-2.1-.7 2.1-.7Z",
	"arrows-ud": "M8 6v12M5 9l3-3 3 3M16 18V6M13 15l3 3 3-3",
	"arrow-up": "M12 19V5M6 11l6-6 6 6",
	"arrow-down": "M12 5v14M6 13l6 6 6-6",
	"arrow-left": "M19 12H5M11 6l-6 6 6 6",
	"arrow-right": "M5 12h14M13 6l6 6-6 6",
	more: "M5.5 11.15a.85.85 0 1 0 0 1.7a.85.85 0 1 0 0-1.7ZM12 11.15a.85.85 0 1 0 0 1.7a.85.85 0 1 0 0-1.7ZM18.5 11.15a.85.85 0 1 0 0 1.7a.85.85 0 1 0 0-1.7Z",
	menu: "M4 7h16M4 12h16M4 17h16",
	checklist:
		"M9 11l3 3 8-8M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9",
	"chevron-down": "M6 9l6 6 6-6",
	"chevron-right": "M9 6l6 6-6 6",
	"chevron-left": "M15 6l-6 6 6 6",
	clock: "M12 21a9 9 0 1 0 0-18a9 9 0 0 0 0 18ZM12 7v5l3 2",
	calendar:
		"M5 6h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM15.5 3.5v4M8.5 3.5v4M3 11h18",
	logout: "M9 20H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h3M16 16l4-4-4-4M20 12H9",
	users:
		"M15.5 20v-1.5a3.5 3.5 0 0 0-3.5-3.5H6.5A3.5 3.5 0 0 0 3 18.5V20M9.25 11a3.25 3.25 0 1 0 0-6.5a3.25 3.25 0 0 0 0 6.5ZM21 20v-1.5a3.5 3.5 0 0 0-2.5-3.35M15.5 4.7a3.25 3.25 0 0 1 0 6.1",
	user: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8a4 4 0 0 0 0 8Z",
	"user-plus":
		"M15.5 20v-1.5a3.5 3.5 0 0 0-3.5-3.5H6.5A3.5 3.5 0 0 0 3 18.5V20M9.25 11a3.25 3.25 0 1 0 0-6.5a3.25 3.25 0 0 0 0 6.5ZM18.5 8.5v5M21 11h-5",
	"user-check":
		"M15.5 20v-1.5a3.5 3.5 0 0 0-3.5-3.5H6.5A3.5 3.5 0 0 0 3 18.5V20M9.25 11a3.25 3.25 0 1 0 0-6.5a3.25 3.25 0 0 0 0 6.5ZM16 11.5l1.75 1.75 3.25-3.5",
	"user-minus":
		"M15.5 20v-1.5a3.5 3.5 0 0 0-3.5-3.5H6.5A3.5 3.5 0 0 0 3 18.5V20M9.25 11a3.25 3.25 0 1 0 0-6.5a3.25 3.25 0 0 0 0 6.5ZM21 11h-5",
	transfer: "M17 3l4 4-4 4M3 7h18M7 21l-4-4 4-4M21 17H3",
};

/** A line icon that takes the colour of the surrounding text. */
export type IconName = keyof typeof ICONS;

export function Icon({ name }: { name: IconName }) {
	return (
		<svg
			width="20"
			height="20"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="1.75"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<path d={ICONS[name]} />
		</svg>
	);
}
