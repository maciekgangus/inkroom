/** A count with its Polish noun form: plural(5, "tablica", "tablice", "tablic") is "5 tablic". */
export function plural(
	n: number,
	one: string,
	few: string,
	many: string,
): string {
	const isFew = n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14);
	return `${n} ${n === 1 ? one : isFew ? few : many}`;
}
