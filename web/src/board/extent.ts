/**
 * Smallest and largest of a list of numbers. `Math.min(...list)` passes every item as an argument
 * and throws a RangeError past about 65 000 of them, which a big board or a pasted shape reaches.
 */
export function minOf(list: readonly number[]): number {
	let m = Infinity;
	for (const v of list) if (v < m) m = v;
	return m;
}

export function maxOf(list: readonly number[]): number {
	let m = -Infinity;
	for (const v of list) if (v > m) m = v;
	return m;
}
