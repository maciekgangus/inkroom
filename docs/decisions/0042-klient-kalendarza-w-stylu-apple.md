# 0042. Właściwy klient kalendarza: moduł `web/src/calendar/`, przeciąganie lewym przyciskiem

- Status: accepted
- Data: 2026-12-02

## Kontekst
Backend kalendarza (R-104 do R-108, ADR 0025) działa, a klientem była tymczasowa strona `web/src/calendar-page.tsx`. ADR 0025 zapowiadał osobny projekt wizualny. PR #171 (inny agent) przyniósł taki klient, ale z numerami zajętymi już na `main` (R-130, R-131, ADR 0036), bez kontroli dostępu z R-135 i z przenoszeniem zajęć prawym przyciskiem myszy, w którym nowy początek liczył się od kursora, a nie od miejsca chwytu (blok złapany w połowie skakał o pół długości). Przegląd: wymaganie R-136, ten ADR, a maile z PR #171 osobno (R-137).

## Rozważane opcje
1. Przepisać `calendar-page.tsx` w miejscu: jeden plik ponad tysiąc linii, widoki zmieszane z formularzami, trudne testy.
2. Moduł `web/src/calendar/`: kontener plus osobne pliki widoków i dialogów, czysta logika dat w `grid.ts`. Każdy plik testowalny osobno.
3. Gotowa biblioteka (np. react-big-calendar): nowa zależność z własnym wyglądem sprzecznym z DESIGN.md i większy pakiet na tabletach, przy kilkudziesięciu zajęciach w miesiącu bez zysku.

Dla przenoszenia zajęć:
- a) prawy przycisk (PR #171): nie do odkrycia, niedostępny na tablecie, a w Windows menu kontekstowe przychodzi po puszczeniu przycisku, więc otwierałoby się po każdym przeniesieniu;
- b) lewy przycisk jak w każdym kalendarzu, z zapamiętanym miejscem chwytu, plus dolna krawędź do zmiany długości. Kliknięcie bez ruchu dalej otwiera szczegóły.

## Decyzja
Opcja 2 i wariant b.
- `calendar-app.tsx`: stan strony, ładowanie zakresu widoku plus 90 dni naprzód; odpowiedź na starsze żądanie jest odrzucana (licznik żądań), więc szybkie przełączanie okresów nie pokazuje starych danych. Menu zajęć, skróty klawiszowe (M, W, D, L, strzałki, T), „Powiel za tydzień” (nowe zajęcia przez `createLesson`, data przesunięta o 7 dni kalendarzowych, więc godzina trzyma się po zmianie czasu).
- `time-grid.tsx`: przeciąganie bloku myszą przenosi (początek = pozycja kursora minus miejsce chwytu, zaokrąglone do 15 min), uchwyt `.cal-block-resize` zmienia koniec; upuszczenie w tym samym miejscu niczego nie wysyła. Palec i rysik: stuknięcie otwiera szczegóły, przytrzymanie 500 ms bez ruchu otwiera menu (iPad nie ma prawego przycisku); siatka przewija się palcem (`touch-action: pan-y`), więc przeciąganie zostaje tylko dla myszy, a na tablecie termin zmienia się w szczegółach.
- `month-view.tsx`: przeciąganie kafla myszą na inny dzień z tą samą godziną, przytrzymanie palcem otwiera menu, „i N więcej” przechodzi do widoku dnia.
- Kolor zajęć według drugiej osoby (`personColor` w `grid.ts`, sześć klas `.cal-c0` do `.cal-c5`): zmienna `--lesson` mieszana przez `color-mix` z `--surface` i `--text`, więc jeden zestaw reguł działa w obu motywach.
- Dostęp jak w R-135: `app.tsx` dalej odsyła konto bez roli nauczyciela, nowy klient siedzi za tym samym wrapperem.
- Serwer, migracje i API bez zmian.

## Konsekwencje
- `web/src/calendar-page.tsx` znika, w `app.tsx` zmienia się jeden import. CLAUDE.md i `web/AGENTS.md` nie mówią już o tymczasowym kliencie bez testów.
- Klient ma testy vitest (`grid.test.ts`, `time-grid.test.tsx`, `calendar-app.test.tsx`) i e2e iPad (`web/e2e/calendar.spec.ts`).
- Zmiana długości i przenoszenie palcem na tablecie nie wchodzą: wymagałyby rezygnacji z przewijania siatki palcem po blokach. Jeśli korepetytor zacznie planować na iPadzie, wrócimy do tego z przytrzymaniem i przeciągnięciem. (Zrobione w ADR 0045: przytrzymanie podnosi zajęcia, potem przeciąganie.)
