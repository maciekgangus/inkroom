# 0044. Subskrypcja kalendarza zajęć: tajny link `.ics` bez logowania

- Status: accepted
- Data: 2026-12-02

## Kontekst
Nauczyciel chce widzieć zajęcia w kalendarzu telefonu bez otwierania Inkroom. Załączniki `.ics` z e-maili (R-137, ADR 0043) dodają pojedyncze zajęcia, ale tylko u odbiorcy e-maila i trzeba je otwierać ręcznie. Kalendarze w telefonach (Apple, Google, Outlook) umieją subskrybować adres `.ics` i same go odświeżają, ale nie wysyłają ciasteczka sesji ani nie przechodzą przez logowanie. Wymaganie: R-138.

## Rozważane opcje
1. **Tajny link z tokenem w ścieżce** (`/cal/<token>.ics`), token trzymany jawnie przy koncie: działa w każdym kliencie, link da się pokazać ponownie; wyciek bazy ujawnia linki (tylko do odczytu zajęć), tak jak dziś ujawnia linki tablic.
2. Tajny link, w bazie tylko skrót tokenu (jak sesje): bezpieczniejszy przy wycieku bazy, ale link widać tylko raz, a dodanie go na drugim urządzeniu wymaga nowego linku i psuje pierwszą subskrypcję.
3. Synchronizacja przez API Google Calendar lub CalDAV: pełna dwustronność, ale OAuth z zakresem kalendarza, weryfikacja aplikacji przez Google i serwer CalDAV, czyli dużo kodu na zapas.

## Decyzja
Opcja 1.
- Kolumna `users.calendar_feed` (pusta: wyłączone) z unikalnym indeksem częściowym. Token to 256 losowych bitów z `crypto/rand`, więc zgadywanie nie wchodzi w grę i nie potrzeba limitu prób.
- `POST /api/account/calendar-feed` tworzy nowy link (stary od razu przestaje działać), `DELETE` go wyłącza; obie trasy tylko dla nauczyciela (R-135). `/api/me` zwraca `calendarFeed` (ścieżkę), a klient składa z niej adres `https://` i `webcal://` z `location`, więc nie zależy to od `PUBLIC_URL`.
- `GET /cal/{file}` jest publiczne: nieznany token, wyłączony link albo konto bez roli nauczyciela daje 404 (bez rozróżniania przypadków). Plik: zajęcia z ostatnich 30 dni i najbliższego roku bez odwołanych, `REFRESH-INTERVAL` i `X-PUBLISHED-TTL` co godzinę, `Cache-Control: private, no-store` (żeby Cloudflare ani nic po drodze go nie trzymało).
- Pisanie iCalendar wydzielone do `server/internal/ical` (wspólne z e-mailami: zawijanie linii, escapowanie, UID `lesson-<id>@inkroom`).
- Logi żądań zapisują wzorzec trasy (`/cal/{file}`), więc token nie trafia do Loki.

## Konsekwencje
- Kto dostanie link, widzi zajęcia (tytuły, nazwy uczniów, terminy) aż do „Nowy link” albo „Wyłącz”; ostrzega o tym podpowiedź w oknie „Konto”.
- Zmiana w Inkroom pojawia się w telefonie z opóźnieniem zależnym od klienta (Apple: zwykle do godziny, Google: nawet kilka godzin); szybkie zmiany dalej idą e-mailem (R-137).
- Uczeń bez roli nauczyciela na razie nie ma subskrypcji; gdy kalendarz otworzy się dla wszystkich (zdjęcie R-135), wystarczy zdjąć `teachersOnly` z dwóch tras i warunek roli w `FeedPath` i w `getCalendarFeed`.
- Migracje: kolumna i indeks na końcu listy.
