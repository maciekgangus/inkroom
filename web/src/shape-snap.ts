const KEY = "inkroom.snapShapes";

/**
 * Whether holding the pen straightens a stroke into a shape (R-095): what was chosen on this
 * device, else on, for everyone.
 */
export function loadSnapShapes(): boolean {
	try {
		if (localStorage.getItem(KEY) === "0") return false;
	} catch {
		// nothing stored: the default below
	}
	return true;
}

/** Remembers the choice on this device. */
export function saveSnapShapes(on: boolean): void {
	try {
		localStorage.setItem(KEY, on ? "1" : "0");
	} catch {
		// it then lasts until the page is closed
	}
}
