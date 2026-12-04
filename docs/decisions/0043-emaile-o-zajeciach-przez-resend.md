# 0043. E-maile o zajęciach: Resend, wysyłka w tle, przypomnienia z pętli w procesie

- Status: accepted
- Data: 2026-12-02

## Kontekst
Uczeń (często bez roli nauczyciela, więc bez kalendarza, R-135) musi się dowiedzieć o nowych zajęciach, zmianie terminu i odwołaniu. PR #171 przyniósł wysyłkę przez Resend, ale pod zajętym numerem R-131 i z błędami: oznaczenie zajęć jako odbytych wysyłało „Zmieniono termin”, seria nie wysyłała nic, usunięcie odwołanych zajęć wysyłało drugie „odwołane”, nadawca domyślnie był `example.com`, a nie było ani limitu, ani wypisania się. Wymaganie: R-137.

## Rozważane opcje
1. SMTP z biblioteki standardowej (`net/smtp`) do skrzynki operatora: zależny od dostawcy poczty, gorsza dostarczalność, brak SPF/DKIM bez dodatkowej pracy.
2. API Resend (`POST /emails`) zwykłym `net/http`: bez nowej zależności Go, domena z SPF i DKIM w Cloudflare, darmowy próg wystarcza na skalę korepetycji.
3. Kolejka wysyłek w bazie z ponawianiem: odporna na restart i chwilowe błędy, ale to tabela, worker i stany na zapas przy kilku e-mailach dziennie.

Dla przypomnień:
- a) osobny cron lub zadanie poza aplikacją;
- b) pętla w procesie co 5 minut, a w bazie przy zajęciach termin, dla którego przypomnienie wyszło (`reminded_start`).

## Decyzja
Opcja 2 i wariant b.
- `server/internal/mail`: `Message` (rodzaj, odbiorca, zajęcia, linki) i `Mailer.Send`. `Compose` pisze polski temat, HTML (wszystko z danych użytkownika escapowane) i plik iCalendar (`METHOD:PUBLISH`, UID `lesson-<id>@inkroom`, `SEQUENCE` z czasu wysyłki, więc późniejszy plik przesuwa albo odwołuje wydarzenie dodane wcześniej; linie zawijane co 75 bajtów bez dzielenia znaków UTF-8). `Noop` bez klucza; klucz bez `RESEND_FROM` to błąd startu, bo Resend odrzuciłby każdy e-mail.
- `cmd/server/lessonmail.go`: `notify` wysyła w gorutynie: pomija konto z wyłączonymi e-mailami, sprawdza limit 30 na godzinę na osobę wywołującą (istniejący `rateLimiter`), błąd tylko loguje. Handlery zajęć decydują, co jest zdarzeniem: odwołanie, przywrócenie, zmiana terminu zaplanowanych zajęć; notatka, praca domowa, tytuł i „odbyte” nie.
- Przypomnienia: `DueReminders` zwraca zaplanowane zajęcia w ciągu doby, których `reminded_start` różni się od `start_at`; po wysyłce `MarkReminded` zapisuje termin. Przeniesienie zajęć samo uzbraja przypomnienie od nowa. E-mail o zajęciach ustawionych albo przeniesionych na mniej niż dobę naprzód od razu je oznacza, żeby uczeń nie dostał dwóch e-maili pod rząd.
- Wypisanie: kolumna `users.no_lesson_mails` (zero znaczy „włączone”, więc istniejące konta dostają e-maile), `PUT /api/account/lesson-mails`, pole `lessonMails` w `/api/me`, przełącznik w oknie „Konto”; link `/?konto` z e-maila otwiera to okno.

## Konsekwencje
- Restart serwera w chwili wysyłki gubi ten jeden e-mail (wysyłka jest w pamięci). Przypomnienie się nie gubi, bo termin zapisuje się przed wysyłką; za to błąd Resend przy przypomnieniu nie jest ponawiany. Przy tej skali to akceptowalne; gdyby nie było, wracamy do opcji 3.
- Resend jest podmiotem przetwarzającym: wpis w polityce prywatności i sekcja 14 w `deploy/README.md`.
- Migracje: dwie kolumny na końcu listy (`users.no_lesson_mails`, `lessons.reminded_start`).
