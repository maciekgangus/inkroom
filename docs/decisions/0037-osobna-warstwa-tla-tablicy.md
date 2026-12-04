# 0037. Osobna warstwa płótna dla tła tablicy (`canvas#bg`)

- Status: accepted
- Data: 2026-12-01

## Kontekst
W R-032 siatka tła (kratka, kropki, linie) została przeniesiona z CSS na główny `<canvas id="board">`, żeby nie dryfowała względem elementów podczas przesuwania i skalowania. Następnie w ramach optymalizacji wydajności i ochrony pamięci tabletów:
- R-074 i R-043 wprowadziły przesuwanie i skalowanie gotowej bitmapy `#board` za pomocą CSS `transform` w `CanvasRenderer.moveView()`, z pełnym przemalowaniem dopiero po ustaniu ruchu (albo po zużyciu połowy zapasu, nie częściej niż co `100 ms`),
- R-077 ograniczył maksymalny rozmiar bufora `#board` (10 mln px, a na mniejszych urządzeniach dotykowych z `< 8 GB` pamięci 6 mln px i 4096 px na bok), przez co zapas rysowania maleje na gęstych ekranach nawet do zera.

Skutkiem ubocznym jest to, że przy szybkim przesuwaniu tablicy lub oddalaniu widoku (zwłaszcza na ekranach HiDPI i tabletach) widać krawędź bitmapy `#board`: kratka „urywa się” na pustym tle, a przy przybliżaniu rozmazuje się razem z bitmapą elementów, dopóki warstwa nie zostanie odmalowana na ostro. Warstwa elementów (`#board`) ma prawo domalować się z drobnym opóźnieniem, ale tło tablicy powinno wypełniać cały ekran płynnie i bez przerw (prośba użytkownika, 2026-12-01).

## Rozważane opcje
1. **Powrót do tła CSS (`linear-gradient` / `radial-gradient` z `background-size` i `background-position`) na `.board-bg` (jak przed R-032).**
   - Zalety: brak dodatkowego bufora `<canvas>`.
   - Wady: przeglądarka kafelkuje rozmiar w CSS `px` z ułamkami, co przy wielu powtórzeniach na szerokości ekranu kumuluje błąd zaokrąglenia i powoduje dryf siatki względem współrzędnych elementów oraz skokowe zanikanie poziomów przy zoomie (dokładny powód odejścia od CSS w R-032).
2. **Warstwa SVG (`<pattern>` albo dynamiczne `<path>`) pod `#board`.**
   - Zalety: wektorowe skalowanie.
   - Wady: `<pattern>` ma w Chromium i WebKit identyczne problemy z zaokrąglaniem kafelków i rozmywaniem linii podpixelowych przy skalowaniu; dynamiczne `<path>` nadal wymagają rasteryzacji przez kompozytor do pełnoekranowej tekstury, a przy tysiącach kropek (`dots`) kosztują wielokrotnie więcej czasu DOM/kompozytora niż 2D Canvas.
3. **Osobny `<canvas id="bg">` z zapasem jednego okresu wzoru (`≤ 100 px`), umieszczony bezpośrednio pod `<canvas id="board">` (wybrane).**
   - Zalety: wykorzystuje dokładnie tę samą funkcję `drawBackground` z zaokrąglaniem linii do `0.5 px` urządzenia — **zero dryfu** względem `#board`, ostra linia 1 px w każdym zoomie i płynne przejście poziomów z R-032. Podczas przesuwania widoku (stała skala) wzór jest okresowy, więc `#bg` nie przemalowuje się ani razu — przesuwa go sam kompozytor przez modularny `translate(tx, ty)` w `[-okresPx, 0]` przyklejony do pikseli urządzenia, z zerowym narzutem JS i GPU uploadu. Przy zoomie przemalowuje się synchronicznie w tej samej klatce. Jednocześnie `#board` maluje wyłącznie elementy tablicy (bez tła), zachowując zapas z R-074.
   - Wady: dodatkowy bufor GPU wielkości okna + maks. 100 px dla tła innego niż `plain`, przemalowywany przy zmianie skali.

## Decyzja
Wybieramy **opcję 3 — osobny `<canvas id="bg">` z zapasem jednego okresu wzoru i modularnym przesuwem CSS**, zarządzany przez `CanvasRenderer` (zarówno w `BoardView`, jak i w odtwarzaczu nagrań `ReplayView` z R-114):
1. **Stos warstw:** `.board-bg` → `<canvas id="bg">` (`pointer-events: none`) → `<canvas id="board">` → `<canvas id="live">`. Elementy nieprzezroczyste (np. arkusz układu współrzędnych `plane`, R-084; zdjęcia, R-015) leżą na `#board`, więc nadal zakrywają tło.
2. **Synchronizacja w jednej klatce i zero przemalowań w panie:** `CanvasRenderer.moveView()` wywołuje `paintBg()` synchronicznie w tej samej ramce animacji co ustawienie `transform` na `#board` i `#live`. Gdy zmienia się tylko pozycja (`viewport.x`, `viewport.y`), `paintBg()` oblicza modularny przesuw w granicach jednego okresu (`backgroundPanOffset`, wyrównany do pikseli urządzenia) i ustawia wyłącznie `transform: translate(tx, ty)` (nigdy `scale`), bez czyszczenia ani przemalowania płótna. Pełne odmalowanie `#bg` zachodzi wyłącznie przy zmianie skali, rozmiaru okna, `dpr`, rodzaju tła lub kolorów motywu.
3. **Oszczędność pamięci (R-077, R-100):**
   - dla gładkiego tła (`background === "plain"`) `#bg` ma `width = 0`, `height = 0` i `display: none` (zero alokowanego bufora GPU),
   - na małych urządzeniach dotykowych (`(pointer: coarse)` i `deviceMemory < 8`) gęstość pikseli `#bg` jest ograniczona do `dpr ≤ 2` i maksymalnego boku `4096 px` (`bgPixelRatio` w `overdraw.ts`), co ogranicza bufor nawet na telefonach `dpr = 3` do najwyżej kilku megabajtów przy zachowaniu ostrej siatki.
4. **Szybkość rysowania kropek (`dots`):** przy dużej liczbie kropek (> 256 na ekranie) `drawBackground` rysuje pojedynczy wiersz kropek na małym buforze pomocniczym o wysokości jednego wiersza i powiela go przez `drawImage` dla kolejnych `ys` (`O(W + H)` wywołań zamiast `O(W × H)`).
5. **Kompatybilność:** eksport PNG/PDF (`export.ts`) i renderowanie wideo (`replay/paint.ts`) nadal rysują tło bezpośrednio na swoim pojedynczym płótnie; w `CanvasRenderer` przekazanie `bgCanvas` jest opcjonalne (brak `bgCanvas` zachowuje dotychczasowe rysowanie na `#board`).

## Konsekwencje
- Podczas szybkiego przesuwania, przesuwania na urządzeniach z małym lub zerowym zapasem oraz ciągłego zoomowania tło pozostaje ciągłe na całym ekranie i ostre w każdej klatce, nawet gdy ciężka warstwa elementów `#board` potrzebuje kilkudziesięciu milisekund na domalowanie.
- Zmiana dotyczy wyłącznie klienta (`web/`): protokół WebSocket, serwer i baza pozostają bez zmian.
- Istniejące testy sprawdzające dokładną liczbę elementów `<canvas>` tablicy (`app.test.tsx`) oraz testy odtwarzacza (`replay-view.test.tsx`) i testy E2E otrzymują aktualizację pod trzecie płótno `#bg`.
