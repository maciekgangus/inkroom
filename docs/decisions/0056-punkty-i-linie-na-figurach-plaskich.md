# 0056. Punkty i linie na figurach płaskich: pole `marks` elementu, odwołania do figury

- Status: accepted
- Data: 2026-12-04

## Kontekst
R-158: litery, punkty, odcinki (potem kąty) na zwykłych figurach, jak konstrukcje na bryłach (R-133, ADR 0038). Muszą iść za figurą przy przesuwaniu, skalowaniu, obrocie, kopiowaniu i przesuwaniu wierzchołków (R-047). Serwer widzi element jako nieprzezroczysty JSON.

## Rozważane opcje
1. **Osobne elementy tablicy** (teksty i linie obok figury). Bez nowego formatu, ale rozjeżdżają się z figurą przy każdej zmianie. Odrzucone.
2. **Moduł konstrukcji bryły (`space-cons`)** z figurą jako płaską bryłą. Jest związany z kamerą, ścianami i widocznością krawędzi; dopasowanie byłoby większe niż nowy moduł. Odrzucone.
3. **Lista odwołań w samej figurze (wybrane).**

## Decyzja
- Pole `marks` elementu, najwyżej 64 wpisy: `pt` (punkt z literą) i `seg` (odcinek między dwoma odwołaniami).
- Położenie punktu to odwołanie: wierzchołek `{v}`, ułamek boku lub łuku `{e, t}`, środek `{o}`, wnętrze jako ułamki ramki `{in}`.
- Odcinek wskazuje `"v0"`, `"o"` albo `id` punktu. Litera wierzchołka to punkt `{v}`, więc jej usunięcie nie rusza odcinków.
- Geometria liczy się z figury przy każdym rysowaniu (`board/fig-marks.ts`, czyste funkcje). Odbiorca i schowek odrzucają błędne wpisy.
- Rysowanie na płótnie figury, litery poziome (poza obrotem elementu); ramka elementu z `marks` ma zapas na litery.
- Tryb (`board/fig-mode.ts`) jest lokalny; każda skończona zmiana to zwykła zmiana elementu z krokiem cofania (ADR 0008). Podgląd w trakcie ruchu widzi tylko autor.

## Konsekwencje
- Serwer bez zmian.
- Zmiana rodzaju figury lub liczby wierzchołków może unieważnić odwołania: takie wpisy się nie rysują.
- Punkt we wnętrzu trzyma się ułamków ramki, więc po przesunięciu wierzchołka, które zmienia ramkę, może się przesunąć.
- Etap 2 dodał w tym samym polu wpisy `ang` (kąt na trzech odwołaniach) i kreski na odcinkach (`ticks`), a w odwołaniach miejsca wyliczane: spodek wysokości, koniec dwusiecznej i symetralnej, drugi koniec średnicy, końce stycznej i przecięcie dwóch linii (`board/fig-cons.ts`). Usunięcie wpisu zabiera wszystko, co na nim wisi.
- Miary są lokalne i niezapisywane; jednostką długości jest kratka tła (40 jednostek tablicy).
- Starszy klient odrzuca nieznane wpisy: po jego zmianie na figurze z elementami etapu 2 mogą zniknąć.
