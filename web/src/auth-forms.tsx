import { useEffect, useId, useState } from "preact/hooks";
import * as api from "./api";
import { Captcha } from "./captcha";
import { GoogleMark, Logo } from "./logo";

/** What the server answered after a visit to Google: `?google=denied` or `?google=error` (R-063). */
const GOOGLE_NOTICES: Record<string, string> = {
	denied: "Logowanie przez Google zostało anulowane.",
	error: "Nie udało się zalogować przez Google. Spróbuj jeszcze raz.",
};

/** The link that starts signing in with Google; shown only when the server has it (R-063). */
function GoogleLink({ enabled }: { enabled: boolean }) {
	if (!enabled) return null;
	return (
		<a class="google-link" href="/api/auth/google/start">
			<GoogleMark size={18} />
			Kontynuuj z Google
		</a>
	);
}

/** Asks the server whether Google sign-in is on; a failed answer means off. */
function useGoogle(): boolean {
	const [on, setOn] = useState(false);
	useEffect(() => {
		api.config().then(
			(c) => setOn(c.google === true),
			() => setOn(false),
		);
	}, []);
	return on;
}

interface LoginProps {
	onAuth: (account: api.Account) => void;
	navigate: (to: string) => void;
	/** The query string of the page, for the notice after a visit to Google. */
	search?: string;
}

/** Small links to the legal pages under the login and registration forms (R-096). */
function LegalLinks({ consent = false }: { consent?: boolean }) {
	return (
		<p class="legal">
			{consent ? (
				<>
					Rejestrując się, akceptujesz <a href="/terms">Regulamin</a> i{" "}
					<a href="/privacy">Politykę prywatności</a>.
				</>
			) : (
				<>
					<a href="/privacy">Polityka prywatności</a> ·{" "}
					<a href="/terms">Regulamin</a>
				</>
			)}
		</p>
	);
}

/** The login page: an e-mail or a username and a password (R-055). */
export function AuthForms({ onAuth, navigate, search = "" }: LoginProps) {
	const notice =
		GOOGLE_NOTICES[new URLSearchParams(search).get("google") ?? ""];
	const [error, setError] = useState(notice ?? "");
	const [busy, setBusy] = useState(false);
	const google = useGoogle();
	const loginId = useId();
	const passwordId = useId();

	const run = async (form: HTMLFormElement) => {
		const data = new FormData(form);
		setBusy(true);
		setError("");
		try {
			onAuth(
				await api.login(
					String(data.get("login") ?? ""),
					String(data.get("password") ?? ""),
				),
			);
		} catch (e) {
			setError(api.errorMessage(e));
			setBusy(false);
		}
	};

	return (
		<main class="center">
			<h1 class="brand">
				<Logo height={44} />
			</h1>
			<form
				class="stack"
				onSubmit={(e) => {
					e.preventDefault();
					run(e.currentTarget as HTMLFormElement);
				}}
			>
				<div class="auth-field">
					<label htmlFor={loginId}>E-mail lub nazwa użytkownika</label>
					<input
						id={loginId}
						name="login"
						type="text"
						placeholder="np. anna@example.com"
						autoComplete="username"
						autoCapitalize="none"
						autoCorrect="off"
						spellcheck={false}
						required
					/>
				</div>
				<div class="auth-field">
					<label htmlFor={passwordId}>Hasło</label>
					<input
						id={passwordId}
						name="password"
						type="password"
						autoComplete="current-password"
						required
					/>
				</div>
				{error && (
					<p class="error" role="alert">
						{error}
					</p>
				)}
				<div class="row">
					<button type="submit" class="primary" disabled={busy}>
						Zaloguj
					</button>
					<button type="button" onClick={() => navigate("/register")}>
						Załóż konto
					</button>
				</div>
				<GoogleLink enabled={google} />
			</form>
			<LegalLinks />
		</main>
	);
}

interface RegisterProps {
	navigate: (to: string) => void;
}

/** The registration page (/register): e-mail, username, password and the captcha (R-054). */
export function RegisterPage({ navigate }: RegisterProps) {
	// undefined: asking the server; "": no captcha configured, so registration is closed.
	const [siteKey, setSiteKey] = useState<string | undefined>(undefined);
	const [token, setToken] = useState("");
	const [attempt, setAttempt] = useState(0);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [google, setGoogle] = useState(false);
	const emailId = useId();
	const usernameId = useId();
	const passwordId = useId();

	useEffect(() => {
		api.config().then(
			(c) => {
				setSiteKey(c.turnstileSiteKey);
				setGoogle(c.google === true);
			},
			() => setSiteKey(""),
		);
	}, []);

	const submit = async (form: HTMLFormElement) => {
		if (!token) return;
		const data = new FormData(form);
		setBusy(true);
		setError("");
		try {
			await api.register({
				email: String(data.get("email") ?? ""),
				username: String(data.get("username") ?? ""),
				password: String(data.get("password") ?? ""),
				captcha: token,
			});
			navigate("/"); // the server has logged the new account in
		} catch (e) {
			setError(api.errorMessage(e));
			setToken(""); // a token works once: the widget starts over
			setAttempt((a) => a + 1);
			setBusy(false);
		}
	};

	if (siteKey === undefined) return null;
	if (siteKey === "") {
		return (
			<main class="center">
				<h1 class="brand">
					<Logo height={44} />
				</h1>
				<p class="muted">
					{google
						? "Rejestracja e-mailem jest chwilowo niedostępna."
						: "Rejestracja jest chwilowo niedostępna."}
				</p>
				<GoogleLink enabled={google} />
				<button type="button" onClick={() => navigate("/")}>
					Mam już konto
				</button>
				<LegalLinks consent={google} />
			</main>
		);
	}
	return (
		<main class="center">
			<h1 class="brand">
				<Logo height={44} />
			</h1>
			<form
				class="stack"
				onSubmit={(e) => {
					e.preventDefault();
					submit(e.currentTarget as HTMLFormElement);
				}}
			>
				<div class="auth-field">
					<label htmlFor={emailId}>E-mail</label>
					<input
						id={emailId}
						name="email"
						type="email"
						placeholder="np. anna@example.com"
						autoComplete="email"
						autoCapitalize="none"
						autoCorrect="off"
						spellcheck={false}
						required
					/>
				</div>
				<div class="auth-field">
					<label htmlFor={usernameId}>Nazwa użytkownika</label>
					<input
						id={usernameId}
						name="username"
						type="text"
						placeholder="3–24 znaki: a-z, 0-9, . _ -"
						autoComplete="username"
						autoCapitalize="none"
						autoCorrect="off"
						spellcheck={false}
						minLength={3}
						maxLength={24}
						pattern="[A-Za-z0-9._-]+"
						required
					/>
				</div>
				<div class="auth-field">
					<label htmlFor={passwordId}>Hasło</label>
					<input
						id={passwordId}
						name="password"
						type="password"
						placeholder="Minimum 8 znaków"
						autoComplete="new-password"
						minLength={8}
						required
					/>
				</div>
				<Captcha siteKey={siteKey} onToken={setToken} attempt={attempt} />
				{error && (
					<p class="error" role="alert">
						{error}
					</p>
				)}
				<div class="row">
					<button type="submit" class="primary" disabled={busy || !token}>
						Załóż konto
					</button>
					<button type="button" onClick={() => navigate("/")}>
						Mam już konto
					</button>
				</div>
				<GoogleLink enabled={google} />
			</form>
			<LegalLinks consent />
		</main>
	);
}
