import { useEffect, useRef, useState } from "preact/hooks";
import type { Account } from "./api";
import * as api from "./api";
import { AVATARS, avatarUrl } from "./avatars";
import { creditsLabel } from "./chat/model";
import { Icon } from "./icon";
import { GoogleMark } from "./logo";

/** A password field with an eye that shows or hides what was typed. */
function PasswordField({
	name,
	label,
	autoComplete,
	value,
	onInput,
}: {
	name: string;
	label: string;
	autoComplete: string;
	value: string;
	onInput: (value: string) => void;
}) {
	const [shown, setShown] = useState(false);
	return (
		<div class="account-field">
			<input
				// Preact types "password" and "text" as separate input shapes; both are plain inputs here.
				type={(shown ? "text" : "password") as "text"}
				name={name}
				placeholder={label}
				aria-label={label}
				autoComplete={autoComplete}
				value={value}
				onInput={(e) => onInput(e.currentTarget.value)}
			/>
			<button
				type="button"
				class="eye icon"
				aria-label={shown ? "Ukryj hasło" : "Pokaż hasło"}
				aria-pressed={shown}
				title={shown ? "Ukryj hasło" : "Pokaż hasło"}
				onClick={() => setShown(!shown)}
			>
				<Icon name="eye" />
			</button>
		</div>
	);
}

/**
 * The account window (R-085): who is logged in, how they sign in, a new password (for accounts
 * that have one) and deleting the account, which asks for the username and cannot be undone.
 * Escape and the cross close it, Tab stays inside it.
 */
export function AccountDialog({
	account,
	onClose,
	onDeleted,
	onAvatar,
	onFeed,
}: {
	account: Account;
	onClose: () => void;
	/** Called once the account is gone; the caller goes back to the logged-out screen. */
	onDeleted: () => void;
	/** Called with the picture once it is saved ("" for none, R-111). */
	onAvatar?: (avatar: string) => void;
	/** Called with the subscribed calendar's new path ("" when turned off, R-138). */
	onFeed?: (path: string) => void;
}) {
	const hasPassword = account.hasPassword !== false;
	const [current, setCurrent] = useState("");
	const [next, setNext] = useState("");
	const [note, setNote] = useState("");
	const [error, setError] = useState("");
	const [deleting, setDeleting] = useState(false);
	const [picking, setPicking] = useState(false);
	const picture = avatarUrl(account.avatar);
	const [confirm, setConfirm] = useState("");
	const [lessonMails, setLessonMails] = useState(account.lessonMails !== false);
	const [feed, setFeed] = useState(account.calendarFeed ?? "");
	const [credits, setCredits] = useState<number | null>(null);
	const dialog = useRef<HTMLDialogElement>(null);

	// The AI credits the admin gave the account, less what its questions cost (R-148).
	useEffect(() => {
		api.aiCredits().then(
			(r) => {
				if (typeof r?.credits === "number") setCredits(r.credits);
			},
			() => {},
		);
	}, []);

	// Open natively in the top layer so focus stays trapped, and return focus when unmounted.
	useEffect(() => {
		const before = document.activeElement as HTMLElement | null;
		const el = dialog.current;
		if (el) {
			if (typeof el.showModal === "function") {
				if (!el.open) el.showModal();
			} else {
				el.setAttribute("open", "");
			}
			el.focus();
		}
		return () => {
			if (el?.open && typeof el.close === "function") el.close();
			before?.focus?.();
		};
	}, []);

	// Escape works wherever focus is (fallback when dispatched on document or unmounted triggers).
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape" && !e.defaultPrevented) {
				e.preventDefault();
				onClose();
			}
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [onClose]);

	// Opening the danger zone puts the cursor in the name field, so typing starts at once.
	useEffect(() => {
		if (deleting)
			dialog.current
				?.querySelector<HTMLInputElement>("input[name=confirm]")
				?.focus();
	}, [deleting]);

	const changePassword = async () => {
		setNote("");
		setError("");
		try {
			await api.changePassword(current, next);
			setCurrent("");
			setNext("");
			setNote("Hasło zmienione");
		} catch (e) {
			setError(api.errorMessage(e));
		}
	};
	const chooseAvatar = async (avatar: string) => {
		setNote("");
		setError("");
		try {
			await api.setAvatar(avatar);
			onAvatar?.(avatar);
			setPicking(false);
		} catch (e) {
			setError(api.errorMessage(e));
		}
	};
	const toggleLessonMails = async (on: boolean) => {
		setNote("");
		setError("");
		setLessonMails(on);
		try {
			await api.setLessonMails(on);
			setNote(
				on ? "E-maile o zajęciach włączone" : "E-maile o zajęciach wyłączone",
			);
		} catch (e) {
			setLessonMails(!on);
			setError(api.errorMessage(e));
		}
	};
	const changeFeed = async (on: boolean) => {
		setNote("");
		setError("");
		try {
			const path = on ? (await api.newCalendarFeed()).calendarFeed : "";
			if (!on) await api.deleteCalendarFeed();
			setFeed(path);
			onFeed?.(path);
			if (!on) setNote("Subskrypcja wyłączona");
		} catch (e) {
			setError(api.errorMessage(e));
		}
	};
	const copyFeed = async () => {
		setNote("");
		setError("");
		try {
			await navigator.clipboard.writeText(location.origin + feed);
			setNote("Link skopiowany");
		} catch {
			setError("Nie udało się skopiować, zaznacz link i skopiuj go ręcznie");
		}
	};
	const remove = async () => {
		setError("");
		try {
			await api.deleteAccount(confirm.trim());
			onDeleted();
		} catch (e) {
			setError(api.errorMessage(e));
		}
	};
	const matches =
		confirm.trim().toLowerCase() === account.username.toLowerCase();
	const tooShort = next.length > 0 && next.length < 8;

	return (
		<dialog
			ref={dialog}
			class="shortcuts-dialog account-dialog"
			aria-label="Konto"
			tabIndex={-1}
			onCancel={(e) => {
				e.preventDefault();
				onClose();
			}}
			onMouseDown={(e) => {
				if (e.target !== e.currentTarget) return;
				const r = e.currentTarget.getBoundingClientRect();
				const outside =
					(r.width === 0 && r.height === 0) ||
					e.clientX < r.left ||
					e.clientX > r.right ||
					e.clientY < r.top ||
					e.clientY > r.bottom;
				if (outside) onClose();
			}}
		>
			<div class="account-head">
				<span class="account-title">Konto</span>
				<button
					type="button"
					class="account-close icon"
					aria-label="Zamknij"
					title="Zamknij"
					onClick={onClose}
				>
					<Icon name="close" />
				</button>
			</div>

			<div class="account-who">
				<button
					type="button"
					class="account-avatar"
					aria-label={picture ? "Zmień awatar" : "Wybierz awatar"}
					title={picture ? "Zmień awatar" : "Wybierz awatar"}
					aria-expanded={picking}
					onClick={() => setPicking(!picking)}
				>
					{picture ? (
						<img src={picture} alt="" />
					) : (
						account.username.charAt(0).toUpperCase()
					)}
					<span class="account-avatar-edit" aria-hidden="true">
						<Icon name="pen" />
					</span>
				</button>
				<div class="account-id">
					<strong>{account.username}</strong>
					{account.email && <span class="muted">{account.email}</span>}
				</div>
				<span class="account-method">
					{hasPassword ? <Icon name="lock" /> : <GoogleMark size={14} />}
					{hasPassword ? "Hasło" : "Konto Google"}
				</span>
			</div>

			{picking && (
				<div class="avatar-grid">
					<button
						type="button"
						aria-label="Bez awatara"
						title="Bez awatara (pierwsza litera)"
						aria-pressed={!picture}
						onClick={() => chooseAvatar("")}
					>
						<span class="avatar-letter" aria-hidden="true">
							{account.username.charAt(0).toUpperCase()}
						</span>
					</button>
					{AVATARS.map((a) => (
						<button
							key={a.id}
							type="button"
							aria-label={a.label}
							title={a.label}
							aria-pressed={account.avatar === a.id}
							onClick={() => chooseAvatar(a.id)}
						>
							<img src={`/avatars/${a.id}.svg`} alt="" loading="lazy" />
						</button>
					))}
				</div>
			)}

			{hasPassword && (
				<form
					class="password-form account-section"
					onSubmit={(e) => {
						e.preventDefault();
						changePassword();
					}}
				>
					<h3 class="account-label">Zmiana hasła</h3>
					<PasswordField
						name="current"
						label="Obecne hasło"
						autoComplete="current-password"
						value={current}
						onInput={setCurrent}
					/>
					<PasswordField
						name="new"
						label="Nowe hasło"
						autoComplete="new-password"
						value={next}
						onInput={setNext}
					/>
					{tooShort && (
						<p class="field-hint">Nowe hasło ma mieć co najmniej 8 znaków</p>
					)}
					<button
						type="submit"
						class="primary"
						disabled={!current || next.length < 8}
					>
						Zmień hasło
					</button>
				</form>
			)}
			<div class="account-section">
				<h3 class="account-label">Powiadomienia</h3>
				<label class="account-check">
					<input
						type="checkbox"
						name="lesson-mails"
						checked={lessonMails}
						onChange={(e) => void toggleLessonMails(e.currentTarget.checked)}
					/>
					<span>
						E-maile o zajęciach
						<small>
							Nowe zajęcia, zmiany terminu, odwołania i przypomnienie dzień
							wcześniej
						</small>
					</span>
				</label>
			</div>
			{credits !== null && (
				<div class="account-section">
					<h3 class="account-label">Kredyty AI</h3>
					<p class="feed-hint">
						Masz {creditsLabel(credits)}. Płacisz nimi za pytania do czatu AI na
						tablicy; przydziela je administrator.
					</p>
				</div>
			)}
			{account.teacher && (
				<div class="account-section">
					<h3 class="account-label">Kalendarz w telefonie</h3>
					<p class="feed-hint">
						Zajęcia same pojawią się w kalendarzu telefonu lub komputera
						(iPhone, Android, Google, Outlook) i będą się odświeżać.
					</p>
					{feed ? (
						<>
							<input
								class="feed-link"
								name="calendar-feed"
								aria-label="Link do subskrypcji kalendarza"
								readOnly
								value={location.origin + feed}
								onFocus={(e) => e.currentTarget.select()}
							/>
							<div class="feed-actions">
								<a
									class="primary feed-add"
									href={`webcal://${location.host}${feed}`}
								>
									<Icon name="calendar" />
									Dodaj do kalendarza
								</a>
								<button type="button" onClick={() => void copyFeed()}>
									Kopiuj link
								</button>
								<button type="button" onClick={() => void changeFeed(true)}>
									Nowy link
								</button>
								<button type="button" onClick={() => void changeFeed(false)}>
									Wyłącz
								</button>
							</div>
							<p class="feed-hint">
								Link jest tajny: kto go ma, widzi Twoje zajęcia. „Nowy link”
								unieważnia poprzedni. W Kalendarzu Google wklej go w „Inne
								kalendarze”, „Z adresu URL”.
							</p>
						</>
					) : (
						<button
							type="button"
							class="feed-on"
							onClick={() => void changeFeed(true)}
						>
							Włącz subskrypcję
						</button>
					)}
				</div>
			)}
			{note && (
				<p class="account-note">
					<Icon name="check" />
					{note}
				</p>
			)}
			{error && (
				<p class="shortcut-error" role="alert">
					{error}
				</p>
			)}

			<div class="account-section account-zone">
				<h3 class="account-label">Strefa zagrożenia</h3>
				{deleting ? (
					<div class="delete-confirm">
						<p class="account-warning">
							<Icon name="alert" />
							<span>
								Skasuje to konto, wszystkie Twoje tablice i sesje. To jest
								nieodwracalne. Wpisz nazwę konta ({account.username}), żeby
								potwierdzić.
							</span>
						</p>
						<input
							name="confirm"
							placeholder={account.username}
							aria-label="Nazwa konta do potwierdzenia"
							autoComplete="off"
							value={confirm}
							onInput={(e) => setConfirm(e.currentTarget.value)}
						/>
						<div class="account-actions">
							<button
								type="button"
								onClick={() => {
									setDeleting(false);
									setConfirm("");
								}}
							>
								Anuluj
							</button>
							<button
								type="button"
								class="danger"
								disabled={!matches}
								onClick={remove}
							>
								Usuń na zawsze
							</button>
						</div>
					</div>
				) : (
					<button
						type="button"
						class="danger-outline"
						onClick={() => setDeleting(true)}
					>
						<Icon name="trash" />
						Usuń konto…
					</button>
				)}
			</div>
		</dialog>
	);
}
