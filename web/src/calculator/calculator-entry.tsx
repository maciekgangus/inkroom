import type { FunctionComponent } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { CalculatorProps } from "./calculator";

/**
 * The calculator of a board (R-159), fetched the first time it is opened, so a board loads no
 * slower for it; once there it only hides, and keeps what was typed.
 */
export function CalculatorEntry(props: CalculatorProps) {
	const [Calc, setCalc] = useState<FunctionComponent<CalculatorProps> | null>(
		null,
	);
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		if (!props.open || Calc) return;
		setFailed(false);
		import("./calculator")
			.then((m) => setCalc(() => m.Calculator))
			.catch(() => setFailed(true));
	}, [props.open, Calc]);
	if (Calc) return <Calc {...props} />;
	if (!props.open || !failed) return null;
	return (
		<div class="toast" role="alert">
			Nie udało się wczytać kalkulatora. Spróbuj ponownie.
		</div>
	);
}
