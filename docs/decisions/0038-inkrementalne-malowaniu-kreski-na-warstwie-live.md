# 0038. Inkrementalne malowanie rysowanej kreski na warstwie `canvas#live`

- Status: accepted
- Data: 2026-12-01

## Kontekst
N-002 wymaga, żeby własna kreska pojawiała się natychmiast i bez widocznych przełamań także na tablecie z rysikiem. Zgłoszenie użytkownika (2026-12-01): na iPadzie rysowanie jest „przerywane” — kreska rysuje się skokami, tym gorzej im dłuższa. Pomiar w Chromium (profil iPad, 2400 punktów pióra): każda klatka podczas rysowania przebudowywała cały kontur kreski — `paintLive()` czyściło całe płótno `live` i liczyło `getStroke` (perfect-freehand) po wszystkich punktach kreski, czyli O(długość kreski) w każdej klatce. Przy 120–240 Hz Apple Pencil i budżecie klatki 8–16 ms na tablecie koszt przekraczał budżet, klatki wypadały i kreska szła skokami. Na PC było dość szybko, żeby tego nie było widać.

## Rozważane opcje
1. **Zostawić pełne przemalowanie, ale rzadziej (co 2. klatka).** Nie rozwiązuje problemu: koszt nadal rośnie liniowo z kreską.
2. **Podgląd kreski uproszczonym obrysem (stała szerokość), dokładny kontur dopiero po puszczeniu.** O(Δpunkty) na klatkę, ale podgląd wyraźnie różniłby się od zatwierdzonego wyglądu (R-037: szerokość z nacisku/prędkości, zwężone końce) — „skok” przy podniesieniu rysika.
3. **Inkrementalne malowanie ogona kreski (wybrane):** co klatkę malowany jest tylko nowy fragment kreski na warstwie `live`, a już zamalowany atrament zostaje. Geometria ogona (wygładzanie, przerzedzanie, szerokość z nacisku, tapery końców) liczona jest tymi samymi wzorami co perfect-freehand, więc podgląd pokrywa się z konturem zatwierdzonym.

## Decyzja
Wybieramy **opcję 3**, w `CanvasRenderer` (`web/src/board/canvas-renderer.ts`):
1. `drawLive(stroke)` rozpoznaje, że to ta sama kreska odręczna tylko rośnie (ten sam obiekt, bez `kind`, wypełniana) i nie wymaga pełnego przemalowania warstwy `live` (`pending.liveFull`).
2. `paintLiveTail()` dokleja tylko nowy ogon: konsumuje nowe surowe punkty (wygładzanie `0.15 + (1 - streamline) * 0.85` w stronę ostatniego punktu, jak perfect-freehand), buduje jeden wielokąt (lewa strona, czubek, prawa strona, zakończenia), kasuje dokładnie ten wielokąt (`destination-out`) i maluje go raz (`source-over`) — dzięki temu półprzezroczysty zakreślacz (R-131) nie ciemnieje na zakładkach klatek.
3. Okno ogona zaczyna się nie dalej niż ostatni zamalowany punkt (`inc.painted`) — paczka złączonych zdarzeń (`getCoalescedEvents`, do 240 Hz) może między klatkami dodać więcej punktów niż szerokość okna; bez tego środek takiej paczki zostałby niezamalowany.
4. Pełne przemalowanie `live` zostaje przy wszystkim innym: nowa kreska, kształt, zmiana zaznaczenia/hover/marquee, zdalne kreski, zmiana widoku (pan/zoom), zmiana rozmiaru — wtedy stan inkrementalny jest przebudowywany od zera (`resetInc`).
5. Po puszczeniu rysika (`drawLive(null)` + `redraw`) zatwierdzona warstwa dostaje dokładny kontur z `getStroke`, jak dotąd — wygląd zapisanej kreski się nie zmienia.

## Konsekwencje
- Koszt klatki podczas rysowania to O(nowe punkty), nie O(długość kreski): pomiar w Chromium (2400 punktów) — wywołania `Path2D.lineTo` 751 628 → 16 754 na całą kreskę, czas callbacka rAF p99 3,6 ms → 0,3 ms, pełne czyszczenia płótna `live` 317 → 4. Kreska idzie płynnie także przy długich pociągnięciach na słabszym CPU tabletu.
- Zmiana tylko w kliencie (`web/src/board/canvas-renderer.ts` + testy); protokół, serwer i format tablicy bez zmian.
- Testy jednostkowe `canvas-renderer-live.test.ts` pilnują, że rosnąca kreska nie wymusza pełnego przemalowania co klatkę, że kształt w trakcie gestu dalej jest przemalowywany w całości, a po zmianie czegokolwiek na warstwie `live` następna klatka znów jest pełna.
