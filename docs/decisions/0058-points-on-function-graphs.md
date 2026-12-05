# 0058. Punkty na wykresie funkcji z przyciąganiem

- Status: accepted
- Data: 2026-12-05

## Kontekst
R-161: na wykresach układu współrzędnych (R-092) mają dać się stawiać punkty, które przyczepiają się do miejsc zerowych, ekstremów i przecięć, jak konstrukcje na bryle (R-133). Priorytety: responsywność, iPad z rysikiem i palcem, serwer bez zmian.

## Rozważane opcje
1. **Punkty jako osobne obiekty tablicy**: rozjeżdżają się z układem i nie idą za wzorem. Odrzucone.
2. **Same współrzędne (x, y) w układzie**: po zmianie współczynnika punkt zostaje obok wykresu. Odrzucone.
3. **Punkt zapisany względem wykresu** (wybrane): układ dostaje `fnPoints`, listę `{id, name, f, g?, kind, x, n?, hide?}`, a położenie liczy się przy rysowaniu z aktualnych wzorów.

## Decyzja
- `kind` mówi, czym jest miejsce (`zero`, `max`, `min`, `y`, `start`, `cross`, `x` dla zwykłego punktu). `n` to numer tego miejsca: kolejność wzdłuż osi dla funkcji o skończonej liczbie miejsc (pierwiastek podwójny liczy się dwa razy, więc numery nie przeskakują przy Δ = 0), numer okresu dla trygonometrycznych. Zwykły punkt i przecięcie trzymają się zapisanego `x` (przecięcie: najbliższe w odległości 50 jednostek).
- Miejsca zerowe i ekstrema są liczone ze wzorów (sześcienna: bisekcja między punktami zwrotnymi), przecięcia numerycznie w oknie arkusza (zmiana znaku i styczność), z odrzuceniem skoku przez asymptotę.
- Stawianie i przesuwanie należy do trybu wykresu (R-126), bez osobnego narzędzia: stuknięcie stawia, przeciągnięcie przesuwa wykres, a rozpoczęte na punkcie przesuwa punkt. Rysik poza trybem dalej pisze po arkuszu.
- Kółka i dymek są tylko lokalne, na warstwie `live` (`Renderer.setOverlay`). Punkty rysuje ten sam renderer co układ, więc są w eksporcie, podglądach i nagraniach.
- Serwer bez zmian; obce dane sprawdza `sanitizePlanePoints` (schowek i zmiana właściwości).

## Konsekwencje
- Kod w `web/src/board/plane-points.ts` (liczenie) i `graph-aids.ts` (podpowiedzi na ekranie).
- Starsza wersja klienta nie pokazuje punktów, ale ich nie kasuje (pole elementu przechodzi przez nią bez zmian).
- Gdy liczba pierwiastków sześciennej spada z trzech do jednego, punkty o numerach 2 i 3 chowają się, a numer 1 przechodzi na pozostały pierwiastek.
- Nowe rodzaje funkcji (np. wzór wpisany tekstem) będą potrzebowały numerycznego szukania zer i ekstremów.
