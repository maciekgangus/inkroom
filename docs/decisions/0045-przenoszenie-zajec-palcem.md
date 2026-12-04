# 0045. Przenoszenie zajęć palcem: przytrzymanie podnosi, potem przeciąganie

- Status: accepted
- Data: 2026-12-02
- Zmienia: ADR 0042 (punkt o tablecie)

## Kontekst
ADR 0042 zostawił przeciąganie zajęć tylko dla myszy: palec po siatce ją przewija (`touch-action: pan-y`), a przytrzymanie otwiera menu. Termin zmieniało się na iPadzie w szczegółach zajęć. Użytkownik chce przenosić zajęcia palcem i rysikiem jak w Kalendarzu Apple, nie tracąc przewijania. Wymaganie: R-140.

## Rozważane opcje
1. `touch-action: none` na blokach zajęć: przeciąganie od pierwszego ruchu, ale siatki nie da się przewinąć, zaczynając gest na zajęciach. Przy gęstym tygodniu to większość ekranu.
2. Osobny „tryb edycji” włączany przyciskiem: bez konfliktu z przewijaniem, ale dodatkowy krok i stan do pamiętania.
3. **Przytrzymanie podnosi zajęcia (0,5 s bez ruchu), potem przeciąganie**, a puszczenie bez ruchu otwiera menu. Ruch przed upływem czasu to przewijanie, jak dotąd. Tak działa Kalendarz Apple i większość list z przeciąganiem na iOS.

## Decyzja
Opcja 3, w `time-grid.tsx` i `month-view.tsx`.
- Po upływie `LONG_PRESS_MS` zajęcia prowadzącego dostają stan „podniesione” (klasa `is-lifted`, `navigator.vibrate(10)`, gdzie jest). Dalej działa ta sama ścieżka co dla myszy (`press`/`moveRef`, `target()`, `endPress`/`endMove`), z flagą `touch`.
- Przewijanie blokuje nasłuch `touchmove` na kontenerze siatki (miesiąca), zarejestrowany z `passive: false`, który robi `preventDefault()` tylko przy podniesionych zajęciach. Pierwszy `touchmove` po nieruchomym przytrzymaniu jest jeszcze anulowalny, bo przewijanie się nie zaczęło. Działa to w Safari na iOS i w Chrome na Androidzie, bez zmiany `touch-action`.
- Puszczenie podniesionych zajęć bez ruchu otwiera menu (wcześniej menu wychodziło w chwili upływu czasu). Zajęcia, których nie da się przenieść, otwierają menu od razu, jak dotąd.
- `contextmenu`, który Android wysyła przy przytrzymaniu palcem, jest ignorowany, gdy ostatni nacisk był palcem lub rysikiem, więc menu nie otwiera się dwa razy.
- `user-select: none` na zajęciach, żeby przytrzymanie na iPadzie nie zaznaczało tekstu.

## Konsekwencje
- Menu na tablecie pojawia się po puszczeniu palca, a nie w trakcie przytrzymania. To cena za jeden gest na dwie rzeczy, zgodna z iOS (podniesienie, potem upuszczenie albo menu).
- Gdy przeglądarka mimo to przejmie gest (`pointercancel`), przeniesienie jest anulowane i nic się nie zapisuje.
- Testy w jsdom sprawdzają logikę i `preventDefault`. Prawdziwe zachowanie przewijania trzeba sprawdzić na iPadzie (e2e WebKit tylko emuluje dotyk).
