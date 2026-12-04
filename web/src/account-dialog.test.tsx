import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AccountDialog } from "./account-dialog";

describe("AccountDialog (R-085)", () => {
	const root = document.createElement("div");
	let fetchMock: ReturnType<typeof vi.fn>;
	// The credits are asked for on opening (R-148); the other calls are what a test looks at.
	const calls = () =>
		fetchMock.mock.calls.filter(([url]) => url !== "/api/ai/credits") as [
			string,
			RequestInit & { body: string },
		][];
	let onClose: ReturnType<typeof vi.fn<() => void>>;
	let onDeleted: ReturnType<typeof vi.fn<() => void>>;
	const q = <T extends Element>(s: string) => root.querySelector(s) as T | null;
	const byText = (text: string) =>
		[...root.querySelectorAll("button")].find((b) =>
			b.textContent?.includes(text),
		) as HTMLButtonElement | undefined;
	const type = async (selector: string, value: string) => {
		const input = q<HTMLInputElement>(selector) as HTMLInputElement;
		input.value = value;
		await act(async () => {
			input.dispatchEvent(new Event("input", { bubbles: true }));
		});
	};
	const show = async (hasPassword = true) => {
		await act(async () =>
			render(
				<AccountDialog
					account={{ email: "ann@example.com", username: "ann", hasPassword }}
					onClose={onClose}
					onDeleted={onDeleted}
				/>,
				root,
			),
		);
	};

	beforeEach(() => {
		onClose = vi.fn<() => void>();
		onDeleted = vi.fn<() => void>();
		fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
		vi.stubGlobal("fetch", fetchMock);
	});
	afterEach(() => {
		render(null, root);
		vi.unstubAllGlobals();
	});

	test("shows the name, the e-mail and how the account signs in", async () => {
		await show();
		expect(root.textContent).toContain("ann@example.com");
		expect(root.textContent).toContain("ann");
		expect(root.textContent).toContain("hasło");
		render(null, root);
		await show(false);
		expect(root.textContent).toContain("Google");
		expect(q("input[type=password]")).toBeNull();
	});

	test("shows the account's AI credits (R-148)", async () => {
		fetchMock.mockImplementation(async (url: string) =>
			url === "/api/ai/credits"
				? new Response(JSON.stringify({ credits: 1250 }), {
						status: 200,
						headers: { "Content-Type": "application/json" },
					})
				: new Response(null, { status: 204 }),
		);
		await show();
		await act(() => new Promise((r) => setTimeout(r, 0)));
		expect(root.textContent).toContain("Kredyty AI");
		expect(root.textContent).toContain("1250 kredytów");
	});

	test("deleting asks for the username and says it cannot be undone", async () => {
		await show();
		await act(async () => byText("Usuń konto")?.click());
		expect(root.textContent).toContain("nieodwracalne");
		const confirm = byText("Usuń na zawsze") as HTMLButtonElement;
		expect(confirm.disabled).toBe(true);
		await type("input[name=confirm]", "ann");
		expect((byText("Usuń na zawsze") as HTMLButtonElement).disabled).toBe(
			false,
		);
		await act(async () => {
			(byText("Usuń na zawsze") as HTMLButtonElement).click();
			await new Promise((r) => setTimeout(r, 10));
		});
		const [url, init] = calls()[0];
		expect(url).toBe("/api/account/delete");
		expect(JSON.parse(init.body)).toEqual({ confirm: "ann" });
		expect(onDeleted).toHaveBeenCalled();
	});

	test("a wrong name does not enable deleting", async () => {
		await show();
		await act(async () => byText("Usuń konto")?.click());
		await type("input[name=confirm]", "bob");
		expect((byText("Usuń na zawsze") as HTMLButtonElement).disabled).toBe(true);
		expect(calls()).toEqual([]);
	});

	test("changes the password and says so", async () => {
		await show();
		await type("input[name=current]", "password1");
		await type("input[name=new]", "newpassword1");
		await act(async () => {
			q<HTMLFormElement>("form.password-form")?.dispatchEvent(
				new Event("submit", { bubbles: true, cancelable: true }),
			);
			await new Promise((r) => setTimeout(r, 10));
		});
		const [url, init] = calls()[0];
		expect(url).toBe("/api/account/password");
		expect(JSON.parse(init.body)).toEqual({
			current: "password1",
			new: "newpassword1",
		});
		expect(root.textContent).toContain("Hasło zmienione");
	});

	test("shows the server's reason when the password is refused", async () => {
		fetchMock.mockImplementation(
			async () =>
				new Response('{"error":"Obecne hasło jest nieprawidłowe"}', {
					status: 403,
				}),
		);
		await show();
		await type("input[name=current]", "x");
		await type("input[name=new]", "newpassword1");
		await act(async () => {
			q<HTMLFormElement>("form.password-form")?.dispatchEvent(
				new Event("submit", { bubbles: true, cancelable: true }),
			);
			await new Promise((r) => setTimeout(r, 10));
		});
		expect(q("[role=alert]")?.textContent).toContain("nieprawidłowe");
	});

	test("the cross closes and there is no lone Close button", async () => {
		await show();
		expect(byText("Zamknij")).toBeUndefined();
		await act(async () =>
			q<HTMLButtonElement>("button[aria-label=Zamknij]")?.click(),
		);
		expect(onClose).toHaveBeenCalled();
	});

	test("Escape closes the window wherever the focus is", async () => {
		await show();
		await act(async () => {
			document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
		});
		expect(onClose).toHaveBeenCalled();
	});

	test("shows an avatar with the initial and a pill with the sign-in method", async () => {
		await show();
		expect(q(".account-avatar")?.textContent).toBe("A");
		expect(q(".account-method")?.textContent).toContain("Hasło");
		render(null, root);
		await show(false);
		expect(q(".account-method")?.textContent).toContain("Google");
	});

	test("choosing an avatar saves it at once and reports it (R-111)", async () => {
		const onAvatar = vi.fn<(avatar: string) => void>();
		await act(async () =>
			render(
				<AccountDialog
					account={{ email: "ann@example.com", username: "ann" }}
					onClose={onClose}
					onDeleted={onDeleted}
					onAvatar={onAvatar}
				/>,
				root,
			),
		);
		expect(q(".avatar-grid")).toBeNull();
		await act(async () =>
			q<HTMLButtonElement>(
				".account-avatar[aria-label='Wybierz awatar']",
			)?.click(),
		);
		const fox = q<HTMLButtonElement>(".avatar-grid button[aria-label='Lis']");
		expect(fox).not.toBeNull();
		await act(async () => fox?.click());
		const [url, init] = calls()[0];
		expect(url).toBe("/api/account/avatar");
		expect(init.method).toBe("PUT");
		expect(JSON.parse(init.body)).toEqual({ avatar: "fox" });
		expect(onAvatar).toHaveBeenCalledWith("fox");
		// Chosen: the grid folds away (once the save has come back and the dialog has re-rendered).
		await act(async () => {});
		expect(q(".avatar-grid")).toBeNull();
	});

	test("an account with an avatar shows its picture, and it can go back to the letter (R-111)", async () => {
		const onAvatar = vi.fn<(avatar: string) => void>();
		await act(async () =>
			render(
				<AccountDialog
					account={{ email: "ann@example.com", username: "ann", avatar: "owl" }}
					onClose={onClose}
					onDeleted={onDeleted}
					onAvatar={onAvatar}
				/>,
				root,
			),
		);
		expect(q(".account-avatar img")?.getAttribute("src")).toBe(
			"/avatars/owl.svg",
		);
		await act(async () =>
			q<HTMLButtonElement>(
				".account-avatar[aria-label='Zmień awatar']",
			)?.click(),
		);
		await act(async () =>
			q<HTMLButtonElement>(
				".avatar-grid button[aria-label='Bez awatara']",
			)?.click(),
		);
		expect(JSON.parse(calls()[0][1].body)).toEqual({ avatar: "" });
		expect(onAvatar).toHaveBeenCalledWith("");
	});

	test("the password button waits for a valid form and the hint says why", async () => {
		await show();
		const button = () =>
			q<HTMLButtonElement>("form.password-form button[type=submit]");
		expect(button()?.disabled).toBe(true);
		await type("input[name=current]", "old-password");
		await type("input[name=new]", "short");
		expect(button()?.disabled).toBe(true);
		expect(q(".field-hint")?.textContent).toContain("8");
		await type("input[name=new]", "long-enough-1");
		expect(button()?.disabled).toBe(false);
		expect(q(".field-hint")).toBeNull();
	});

	test("the eye shows and hides a password", async () => {
		await show();
		const eye = q<HTMLButtonElement>("input[name=new] + button.eye");
		expect(q<HTMLInputElement>("input[name=new]")?.type).toBe("password");
		await act(async () => eye?.click());
		expect(q<HTMLInputElement>("input[name=new]")?.type).toBe("text");
		await act(async () =>
			q<HTMLButtonElement>("input[name=new] + button.eye")?.click(),
		);
		expect(q<HTMLInputElement>("input[name=new]")?.type).toBe("password");
	});

	test("the danger zone is folded until asked and can be cancelled", async () => {
		await show();
		expect(q("input[name=confirm]")).toBeNull();
		expect(root.textContent).toContain("Strefa zagrożenia");
		await act(async () => byText("Usuń konto")?.click());
		expect(q("input[name=confirm]")).not.toBeNull();
		await act(async () => byText("Anuluj")?.click());
		expect(q("input[name=confirm]")).toBeNull();
	});

	test("the delete button always has a label that differs from its background", async () => {
		await show();
		const open = byText("Usuń konto") as HTMLButtonElement;
		expect(open.textContent?.trim().length).toBeGreaterThan(0);
		expect(open.classList.contains("danger")).toBe(false);
	});

	test("renders as a native dialog element and closes on cancel event", async () => {
		await show();
		const dialog = q<HTMLDialogElement>("dialog.account-dialog");
		expect(dialog).not.toBeNull();
		await act(async () => {
			dialog?.dispatchEvent(new Event("cancel", { cancelable: true }));
		});
		expect(onClose).toHaveBeenCalledOnce();
	});

	test("lesson e-mails can be turned off and on, saved at once (R-137)", async () => {
		await show();
		const box = q<HTMLInputElement>(
			'input[name="lesson-mails"]',
		) as HTMLInputElement;
		expect(box).not.toBeNull();
		expect(box.checked).toBe(true); // on unless the account turned them off
		await act(async () => {
			// The test root is not in the document, so jsdom fires no change on click.
			box.checked = false;
			box.dispatchEvent(new Event("change", { bubbles: true }));
			await new Promise((r) => setTimeout(r, 0));
		});
		const [url, init] = calls().at(-1) as [string, RequestInit];
		expect(url).toBe("/api/account/lesson-mails");
		expect(init.method).toBe("PUT");
		expect(JSON.parse(String(init.body))).toEqual({ on: false });
		expect(box.checked).toBe(false);
		expect(root.textContent).toContain("E-maile o zajęciach wyłączone");
	});

	test("an account that turned the lesson e-mails off sees the box unchecked (R-137)", async () => {
		await act(async () =>
			render(
				<AccountDialog
					account={{
						email: "ann@example.com",
						username: "ann",
						lessonMails: false,
					}}
					onClose={onClose}
					onDeleted={onDeleted}
				/>,
				root,
			),
		);
		expect(q<HTMLInputElement>('input[name="lesson-mails"]')?.checked).toBe(
			false,
		);
	});
	describe("phone calendar subscription (R-138)", () => {
		const press = async (label: string) =>
			act(async () => {
				byText(label)?.click();
				await new Promise((r) => setTimeout(r, 0));
			});
		const showTeacher = async (calendarFeed = "", onFeed = vi.fn()) => {
			await act(async () =>
				render(
					<AccountDialog
						account={{
							email: "ann@example.com",
							username: "ann",
							teacher: true,
							calendarFeed,
						}}
						onClose={onClose}
						onDeleted={onDeleted}
						onFeed={onFeed}
					/>,
					root,
				),
			);
			return onFeed;
		};

		test("is not offered to an account without the teacher role", async () => {
			await show();
			expect(root.textContent).not.toContain("Kalendarz w telefonie");
		});

		test("turning it on shows the link with webcal and https forms", async () => {
			fetchMock.mockImplementation(
				async () =>
					new Response(JSON.stringify({ calendarFeed: "/cal/abc.ics" }), {
						status: 200,
						headers: { "Content-Type": "application/json" },
					}),
			);
			const onFeed = await showTeacher();
			expect(root.textContent).toContain("Kalendarz w telefonie");
			await press("Włącz subskrypcję");
			const [url, init] = calls().at(-1) as [string, RequestInit];
			expect(url).toBe("/api/account/calendar-feed");
			expect(init.method).toBe("POST");
			expect(onFeed).toHaveBeenCalledWith("/cal/abc.ics");
			const link = q<HTMLInputElement>('input[name="calendar-feed"]');
			expect(link?.value).toBe(`${location.origin}/cal/abc.ics`);
			const add = q<HTMLAnchorElement>("a.feed-add");
			expect(add?.getAttribute("href")).toBe(
				`webcal://${location.host}/cal/abc.ics`,
			);
		});

		test("a new link replaces the old one and off removes it", async () => {
			fetchMock.mockImplementation(async (_url: string, init: RequestInit) =>
				init.method === "DELETE"
					? new Response(null, { status: 204 })
					: new Response(JSON.stringify({ calendarFeed: "/cal/new.ics" }), {
							status: 200,
							headers: { "Content-Type": "application/json" },
						}),
			);
			const onFeed = await showTeacher("/cal/old.ics");
			expect(
				q<HTMLInputElement>('input[name="calendar-feed"]')?.value,
			).toContain("/cal/old.ics");
			await press("Nowy link");
			expect(
				q<HTMLInputElement>('input[name="calendar-feed"]')?.value,
			).toContain("/cal/new.ics");
			await press("Wyłącz");
			const [, init] = calls().at(-1) as [string, RequestInit];
			expect(init.method).toBe("DELETE");
			expect(onFeed).toHaveBeenLastCalledWith("");
			expect(q('input[name="calendar-feed"]')).toBeNull();
			expect(byText("Włącz subskrypcję")).toBeDefined();
		});

		test("copy puts the https link on the clipboard", async () => {
			const writeText = vi.fn(async () => {});
			Object.defineProperty(navigator, "clipboard", {
				value: { writeText },
				configurable: true,
			});
			await showTeacher("/cal/abc.ics");
			await press("Kopiuj link");
			expect(writeText).toHaveBeenCalledWith(`${location.origin}/cal/abc.ics`);
			expect(root.textContent).toContain("Link skopiowany");
		});
	});
});
