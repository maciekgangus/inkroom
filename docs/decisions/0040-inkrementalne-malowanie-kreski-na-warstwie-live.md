# 0040. Inkrementalne malowanie rysowanej kreski na warstwie `canvas#live`

- Status: accepted
- Data: 2026-12-02

## Kontekst
N-002 wymaga, żeby własna kreska pojawiała się natychmiast i bez widocznych przełamań także na tablecie z rysikiem. Zgłoszenie użytkownika (2026-12-01): na iPadzie rysowanie jest „przerywane” — kreska rysuje się skokami, tym gorzej im dłuższa. Podczas rysowania każda klatka przebudowywała cały kontur kreski — `paintLive()` czyściło całe płótno `live` i liczyło `getStroke` (perfect-freehand) po wszystkich punktach kreski, czyli O(długość kreski) w każdej klatce. Przy 120–240 Hz Apple Pencil i budżecie klatki 8–16 ms na tablecie koszt przekraczał budżet, klatki wypadały i kreska szła skokami.

## Rozważane opcje
1. **Zostawić pełne przemalowanie, ale rzadziej (co 2. klatka).** Nie rozwiązuje problemu: koszt nadal rośnie liniowo z kreską.
2. **Podgląd kreski uproszczonym obrysem (stała szerokość), dokładny kontur dopiero po puszczeniu.** O(Δpunkty) na klatkę, ale podgląd wyraźnie różniłby się od zatwierdzonego wyglądu (R-037: szerokość z nacisku/prędkości, zwężone końce) — „skok” przy podniesieniu rysika.
3. **Inkrementalne malowanie ogona kreski czystym `source-over` (wybrane):** co klatkę malowany jest tylko nowy fragment kreski na warstwie `live`, a już zamalowany atrament zostaje. Geometria ogona (wygładzanie, przerzedzanie, szerokość z nacisku, tapery końców, okrągłe czubki i ostre zakręty) liczona jest tymi samymi wzorami co perfect-freehand, więc podgląd pokrywa się z konturem zatwierdzonym.

## Decyzja
Wybieramy **opcję 3**, w `CanvasRenderer` (`web/src/board/canvas-renderer.ts`):
1. `drawLive(stroke)` rozpoznaje, że to ta sama lokalna kreska odręczna tylko rośnie (ten sam obiekt, bez `kind`, wypełniana) i nie wymaga pełnego przemalowania warstwy `live` (`pending.liveFull`).
2. `paintLiveTail()` dokleja tylko nowy ogon czystym `source-over` (bez `destination-out`, który zostawiałby szwy antyaliasingu, wycinałby inne obiekty na warstwie `live` i gubił końcówki zakrętów):
   - Dopóki kreska jest krótsza niż próg ustabilizowania wygładzania (`!inc.started`) lub dla pióra naturalnego krótsza niż próg nasycenia obu taperów (`inc.run < inc.size * 7`), maluje pełne `paintLive()` (kilka–kilkanaście punktów, <0,05 ms). Po osiągnięciu `inc.ready` szerokości punktów rosną już wyłącznie monotonicznie.
   - Gdy lokalna kreska jest jedynym elementem na warstwie `live` (`isLocalAlone()`) i ma przezroczystość (`opacity`, np. zakreślacz R-131), do bufora trafia nieprzezroczysty tusz (`globalAlpha = 1`), a przezroczystość nakłada `liveCanvas.style.opacity` — nakładki klatek i samoprzecięcia mają idealnie równą przezroczystość bez ciemnienia.
   - Okno ogona zaczyna się przed strefą poprzedniego tapera końcowego (`kept[inc.painted].b - (endTaper + size * 2)`), dzięki czemu paczka złączonych zdarzeń (`getCoalescedEvents`, do 240 Hz) poszerza poprzedni zwężony koniec bez przewężenia w środku i bez dziur.
   - Zakończenia obu końców to pełne półkola 180°, a ostre zakręty (≥ 90°, w tym zawroty o 180°) dostają okrągły przegub bez zapadania się szerokości i bez samoprzecięć.
3. Pełne przemalowanie `live` (oraz wyzerowanie `liveCanvas.style.opacity`) wraca przy wszystkim innym: obecności zdalnych kresek (`remote`), laserów, zaznaczenia, hovera, przeciągania, ramki/lassa, zmianie widoku (pan/zoom), zmianie rozmiaru, zmianie nacisku z jednolitego na zmienny (`simulatePressure`) oraz po zakończeniu kreski (`drawLive(null)`).
4. Po puszczeniu rysika (`drawLive(null)` + `redraw`) zatwierdzona warstwa dostaje dokładny kontur z `getStroke`, jak dotąd — wygląd zapisanej kreski się nie zmienia.

## Konsekwencje
- Koszt klatki podczas rysowania to O(nowe punkty), nie O(długość kreski), także dla domyślnego pióra naturalnego i zakreślacza. Pomiar w Chromium (profil iPad Pro 11 landscape, kreska 2400 punktów domyślnego pióra naturalnego, 300 klatek po 8 punktów):
  - stały nacisk: `Path2D.lineTo` **22 633**, pełnych czyszczeń `canvas#live` **4**, rAF p50 **0,1 ms** / p95 **0,3 ms** / p99 **0,5 ms**, longtaski **0**;
  - zmienny nacisk rysika: `Path2D.lineTo` **22 609**, pełnych czyszczeń `canvas#live` **4**, rAF p50 **0,1 ms** / p95 **0,3 ms** / p99 **0,5 ms**, longtaski **0**.
- Zmiana tylko w kliencie (`web/src/board/canvas-renderer.ts` + testy); protokół, serwer i format tablicy bez zmian.
- Testy jednostkowe (`canvas-renderer-live.test.ts`) oraz e2e iPada (`e2e/live-stroke.spec.ts` w Chromium i WebKit) pilnują ścieżki inkrementalnej (pióro naturalne ze stałym i zmiennym naciskiem, zakreślacz na zakrętach i samoprzecięciach przed i po `pointerup`, współistnienie z `remote`/`lasers`, geometria zakończeń i zawrotów).
