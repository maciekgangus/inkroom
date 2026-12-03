import { currentTheme, useTheme } from "./theme";

/**
 * The Inkroom logo (the nib and the name, brand/ has the originals): the version for light
 * backgrounds on the light theme and the one for dark backgrounds on the dark one.
 */
export function Logo({ height = 32 }: { height?: number }) {
	useTheme(); // the picture follows a switch of the theme
	const src =
		currentTheme() === "dark"
			? "/brand/logo-dark.svg"
			: "/brand/logo-light.svg";
	return <img class="brand-logo" src={src} alt="Inkroom" height={height} />;
}

/** The Google "G", on the sign-in pages and in the account dialog. */
export function GoogleMark({ size }: { size: number }) {
	return (
		<svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
			<title>Google</title>
			<path
				fill="#4285F4"
				d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z"
			/>
			<path
				fill="#34A853"
				d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3c-1.1.7-2.5 1.2-4 1.2-3.1 0-5.7-2.1-6.7-4.9H1.3v3.1A12 12 0 0 0 12 24z"
			/>
			<path
				fill="#FBBC05"
				d="M5.3 14.4a7.2 7.2 0 0 1 0-4.8V6.5H1.3a12 12 0 0 0 0 10.9l4-3z"
			/>
			<path
				fill="#EA4335"
				d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.5l4 3.1C6.3 6.9 8.9 4.8 12 4.8z"
			/>
		</svg>
	);
}
