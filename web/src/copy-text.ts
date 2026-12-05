/**
 * Puts text on the clipboard. Browsers hide the clipboard API outside HTTPS (a test server on
 * the LAN), so there the older copy command over a hidden text area does the job.
 */
export async function copyText(text: string): Promise<void> {
	if (navigator.clipboard?.writeText)
		return navigator.clipboard.writeText(text);
	const area = document.createElement("textarea");
	area.value = text;
	area.setAttribute("readonly", "");
	area.style.position = "fixed";
	area.style.opacity = "0";
	document.body.append(area);
	area.focus();
	area.select();
	const ok = document.execCommand("copy");
	area.remove();
	if (!ok) throw new Error("copy refused");
}
