# 0036. Właściwy klient kalendarza: nowy moduł `web/src/calendar/`, widoki Apple-style, bez zmian serwera

- Status: accepted
- Data: 2026-11-30

## Kontekst
Backend kalendarza (R-104 do R-108, ADR 0025) jest zmergowany i działa: zajęcia, serie, niedostępność, prośby o zmianę terminu, dziennik z tablicą. Klient to tymczasowa, goła strona `web/src/calendar-page.tsx` na `/calendar`. ADR 0025 zapowiada: „Projekt wizualny kalendarza jest osobnym zadaniem; pierwszy klient jest prosty.” Użytkownik chce teraz ten projekt: kalendarz w stylu Apple (propozycja R-130) — widoki miesiąc / tydzień / dzień / lista, dodawanie zajęć kliknięciem lub przeciągnięciem na siatce oraz przyciskiem „+”, pełny zakres R-104–R-108 w nowym interfejsie, testy od początku (bo klient przestaje być „tymczasowy”, web/AGENTS.md).

## Rozważane opcje
1. Przepisać `calendar-page.tsx` w miejscu. Wady: jeden plik rośnie do ponad tysiąca linii i miesza widoki z formularzami; testy jednostkowe trudne do wyodrębnienia.
2. Nowy moduł `web/src/calendar/`: kontener plus osobne pliki na widoki i dialogi; `app.tsx` importuje tylko kontener; stary plik znika. Zalety: chirurgiczne, każdy plik testowalny osobno, zgodne z zasadą „najmniej kodu, bez abstrakcji na zapas”.
3. Gotowa biblioteka kalendarza z npm (np. react-big-calendar). Wady: nowa zależność i jej własny wygląd kolidujący z DESIGN.md, większy pakiet na tabletach; przy skali kilkudziesięciu zajęć miesięcznie własne widoki są prostsze i lżejsze.

## Decyzja
Opcja 2. Struktura klienta (wszystko w `web/src/calendar/`, kod i komentarze po angielsku):
- `calendar-app.tsx` — kontener strony `/calendar`: stan (wybrany widok, zakres ładowanych danych, wybrane zajęcie), leniwe ładowanie `getCalendar(from, to)` przy zmianie miesiąca/tygodnia, akcje przez istniejące funkcje z `web/src/api.ts` (R-104–R-108), komunikaty błędów serwera (w tym konflikt terminu 409).
- `month-view.tsx`, `time-grid.tsx` (wspólna siatka tygodnia/dnia), `day-view.tsx` (wariant siatki dla jednego dnia), `list-view.tsx`, `lesson-dialog.tsx` (tworzenie/edycja: uczeń z podpowiedziami R-123, tytuł, termin, czas trwania, seria R-105), `lesson-details.tsx` (status, dziennik R-108, tablica R-108, prośba o zmianę R-107), `unavailability.tsx` (R-106), `requests-bar.tsx` (R-107).
- `grid.ts` — czysta logika bez DOM: komórki miesiąca, pozycjonowanie bloków czasowych, wykrywanie nakładań, formatowanie dat po polsku; tu przede wszystkim idą testy jednostkowe vitest.
- Style: sekcja kalendarza w `web/src/style.css` (lub osobny `calendar.css`), tylko zmienne motywu (`--surface`, `--hairline`, `--accent`, `--danger`…), więc dark mode, rozmiary dotykowe 40/44 px i motyw „The Quiet Desk” z DESIGN.md działają od razu. Signal-red tylko dla dnia dzisiejszego i akcji niszczących; zajęcia i stan aktywny w nib-indigo / soft.
- Interakcje: przełącznik widoków Miesiąc / Tydzień / Dzień / Lista; klik w dzień = szybkie zajęcie na najbliższą pełną godzinę, przeciągnięcie na siatce czasowej = własny zakres; klik w blok zajęcia = szczegóły; przycisk „+” = pełny formularz. Na ekranie poniżej 768 px domyślnie miesiąc, lista z przełącznika; gesty dotykowe równoważne kliknięciom (Pointer Events, jak na tablicy).
- Testy: vitest dla `grid.ts` i logiki kontenera (mock `api` jak w pozostałych testach `web/src`), e2e iPad w `web/e2e/` (dodanie zajęcia kliknięciem i przeciągnięciem, edycja, seria, niedostępność, prośba o zmianę terminu).
- Bez zmian w `server/`, migracjach i API — `getCalendar(from, to)` i pozostałe endpointy wystarczają.

## Konsekwencje
- `web/src/calendar-page.tsx` znika po wdrożeniu nowego klienta; w `app.tsx` zmienia się jeden import.
- R-104–R-108 zostają `proposed` (backend działa), R-130 opisuje interfejs; kod klienta powstaje dopiero po akceptacji wiersza R-130 w SPEC.md (zasada 5 z CLAUDE.md).
- Przed PR-em: `npx biome check . && npx tsc --noEmit && npm test` oraz `npm run test:e2e` (Chromium i WebKit), przejście funkcji w Playwright, zrzuty 375/768/1440 px do `docs/screenshots/t3-apple-style-lesson-calendar/`, wyniki testów w opisie PR-a.
- Jeśli w worktree jest graf (`graphify-out/`), po zmianach kodu `graphify update .`.
