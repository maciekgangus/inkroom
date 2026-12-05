# 0036. Bryła 3D rysowana w Canvas 2D, wspólny widok zapisany w obiekcie

- Status: accepted
- Data: 2026-11-29

## Kontekst
R-132: nowy obiekt `space`, czyli bryła w układzie współrzędnych 3D obracana palcem, rysikiem lub myszą. Krawędzie niewidoczne są przerywane i przeliczają się przy każdym obrocie, a obrót u jednej osoby widać na żywo u drugiej. Ograniczenia:
- priorytet 1 (responsywność): obrót płynny lokalnie i bez skoków u drugiej osoby;
- priorytet 2: iPad, rysik i dotyk;
- arkusz trafia do eksportu, podglądów, nagrań i wideo, a wideo renderuje ten sam `CanvasRenderer` w Chromium bez interfejsu (ADR 0029);
- serwer niczego nie liczy (ADR 0020);
- kreski rysuje się nad arkuszem, jak nad układem współrzędnych (R-084).

## Rozważane opcje
### Rysowanie
1. **WebGL (three.js) w osobnym `<canvas>` nad tablicą.** Daje prawdziwe światło i dowolne siatki, ale kosztuje około 150 KB gzip nowej zależności. Nakładka DOM musiałaby iść za przesuwaniem, zoomem i obrotem tablicy oraz za kolejnością warstw (kreski nad arkuszem). iPad ma limit kontekstów WebGL przy kilku arkuszach, a Chromium bez interfejsu ma tylko wolny, programowy WebGL. Do tego three.js nie rysuje przerywanych krawędzi niewidocznych, więc i tak trzeba je liczyć osobno. Odrzucone.
2. **Canvas 2D z własnym rzutowaniem (wybrane).** Wierzchołki (kilkaset punktów) rzutuje macierz kamery. Widoczność krawędzi wynika z kierunku ścian i jest dokładna dla brył wypukłych, a kontury brył obrotowych leżą tam, gdzie bok odwraca się od patrzącego. Nie ma nowej zależności, rysuje ten sam renderer co tablicę (eksport, nagrania, wideo i oba motywy bez dodatkowej pracy), a wygląd przypomina rysunek z podręcznika. Wada: bez prawdziwego oświetlenia i tylko bryły wypukłe i obrotowe, bez dowolnych siatek.
3. **Gotowe obrazki z kilku kątów.** Bez płynnego obrotu. Odrzucone.

### Wspólny widok
1. **Widok tylko lokalny**, każdy obraca u siebie. Najprostsze, ale korepetytor nie pokaże „spójrz z góry”, a uczeń nie pokaże, z której strony patrzy. Odrzucone jako jedyny tryb; osobny widok tylko dla siebie zostaje na później.
2. **Nowa wiadomość ulotna `cam`, jak kursor.** Płynne, ale zmienia protokół i serwer, a nagranie i osoba dołączająca później nie dostaną kąta, jeśli nie zapisze się go też w elemencie. Odrzucone.
3. **Widok jako pole obiektu i zwykła zmiana `update` (wybrane).** W czasie ruchu zmiana idzie najwyżej co 80 ms (około 12 na sekundę), a ostatnia po puszczeniu. Element ma kilkaset bajtów, czyli kilka KB/s, przy budżecie serwera 400 wiadomości na sekundę na połączenie. Serwer i protokół się nie zmieniają, nagranie i osoba dołączająca później dostają kąt same. Odbiorca płynnie dochodzi do nowego kąta (wygładzanie wykładnicze ze stałą około 45 ms), więc 12 zmian na sekundę wygląda jak ciągły obrót.

## Decyzja
**Dane elementu `space`:**
- `points`: dwa narożniki arkusza, jak w `plane`;
- `cam`: `{yaw, pitch, zoom, pan: [x, y], persp}` w stopniach i oczkach;
- `solids`: lista `{id, k, d: [...], color}`, na razie z jedną bryłą. Lista, jak `fns` w ADR 0020, żeby kilka brył później nie zmieniało formatu;
- przełączniki `grid`, `showAxes`, `numbered`, `labels`, `hidden`, `faces`, z nazwami jak w układzie tam, gdzie znaczą to samo.

**Walidacja u odbiorcy** (`sanitizeSpace`, jak `sanitizeFns`): znany rodzaj bryły, wymiary od 0,5 do 8, kąty i przybliżenie przycięte (`pitch` od −90 do 90, `zoom` od 0,4 do 4), kolor `#rrggbb`. Zepsuty wpis jest odrzucany. Serwer bez zmian.

**Kamera jak obrotowy stolik.** Wektory:
- kierunek do kamery `d = (cos φ cos θ, cos φ sin θ, sin φ)`;
- prawo `r = (−sin θ, cos θ, 0)`;
- góra `u = d × r`.

Oś z zostaje pionowa, a widok z góry (φ = 90°) jest dobrze określony, bez osobliwości `lookAt`. Domyślny jest rzut równoległy, żeby rzuty z przodu i z góry pokazywały prawdziwe kształty. W perspektywie kamera stoi 18 oczek od środka bryły.

**Widoczność:**
- Ściana jest z przodu, gdy jej normalna zewnętrzna patrzy na kamerę, z małym progiem: ściana widziana dokładnie bokiem liczy się jako niewidoczna.
- Krawędź jest widoczna, gdy przylega do ściany z przodu; dla bryły wypukłej to wynik dokładny.
- Bryły obrotowe: punkt okręgu podstawy jest widoczny, gdy widać podstawę albo bok w tym miejscu, a kontury leżą tam, gdzie bok zmienia stronę.
- Osie, siatka i nazwane punkty: test promienia do kamery z płaszczyznami bryły (Cyrus–Beck; kula analitycznie), odcinki dzielone co 0,25 oczka.
- Wierzchołki, które w rzucie wypadają w jednym miejscu, dostają jedną etykietę z niewidocznymi w nawiasie („A (D)”), jak na rysunku rzutów.

**Kolejność rysowania w arkuszu.** Ściany idą na osobną warstwę bez przezroczystości i kładzie się je na arkusz z kryciem 0,86, więc między sąsiednimi ścianami nie ma szwów ani podwójnego krycia. Kolejność:
1. zasłonięte osie i siatka, przygaszone;
2. ściany;
3. krawędzie niewidoczne;
4. widoczne osie i siatka;
5. krawędzie widoczne;
6. groty i numeracja;
7. etykiety.

**Integracja z `CanvasRenderer`.** Scena liczy się raz na wersję elementu, jak `extraPaths`. W czasie obrotu (lokalnego, z rozpędem albo przy dochodzeniu do kąta od innej osoby) arkusz rysuje się na warstwie `live`, nad warstwą zatwierdzoną, która przemalowuje się raz, około 150 ms po zatrzymaniu. Dzięki temu obrót na dużej tablicy nie przemalowuje tysięcy kresek (R-043).

**Historia i równoczesny obrót:**
- Zmiana widoku nie tworzy kroku cofania, jak przesuwanie widoku tablicy; zmiany bryły i przełączników tworzą.
- Gdy obracają dwie osoby naraz, wygrywa ostatnia zmiana, jak przy innych właściwościach.
- U osoby, która właśnie obraca, jej gest ma pierwszeństwo: zdalne zmiany kąta czekają do puszczenia.

**Tryb obracania** jest lokalnym stanem narzędzia Zaznacz, jak edycja tekstu po dwukliku, a nie polem obiektu.

## Pomiary prototypu
Prototyp to jeden plik HTML z tą samą matematyką. Warunki pomiaru: VM z 4 vCPU bez GPU, Chromium bez interfejsu z rasteryzacją programową, arkusz 560 px, ciągły obrót.

| Bryła | DPR 1 | DPR 2 |
|---|---|---|
| sześcian | 1,2 ms | 1,4 do 1,6 ms |
| walec | 1,9 ms | 3,5 do 4,2 ms |

Testy zasłonięcia i rzutowanie zajmują poniżej 2% czasu, resztę rasteryzacja kresek, tekstu i warstwy ścian. iPad rysuje Canvas 2D sprzętowo, ale cel „poniżej 2 ms” trzeba potwierdzić pomiarem na iPadzie. Jeśli walec go przekroczy, można zmniejszyć liczbę pasków boku z 72 do 48.

## Konsekwencje
- Klient:
  - nowy moduł `board/space.ts` (bryły, kamera, widoczność) z czystymi funkcjami i testami vitest: krawędzie widoczne sześcianu w rzutach, kontury walca i stożka, zasłonięcie osi, etykiety „A (D)”, `sanitizeSpace`;
  - rysowanie w `canvas-renderer.ts` obok `drawPlane`;
  - narzędzie, przycisk w pasku i skrót B;
  - pola w menu obiektu;
  - zmiana właściwości bez kroku cofania w `Board`;
  - testy e2e trybu obracania (dotyk, rysik, mysz) w Chromium i WebKit (ADR 0012).
- Serwer, baza i protokół się nie zmieniają.
- Karta otwarta przed wydaniem nie zna typu `space` i nie pokaże go poprawnie, dopóki nie odświeży strony (baner R-099).
- Kreski narysowane na arkuszu nie obracają się z bryłą. Adnotacje związane z bryłą zaczynają się w etapie 2 (odcinki pomocnicze).
- Kilka brył na jednym arkuszu (później) wymaga zasłaniania między bryłami: ten sam test promienia działa na krawędzie innej bryły, a ściany kładzie się od najdalszej bryły.

## Uzupełnienie 2026-12-05: widok wykresu (R-126) tą samą drogą
Przesuwanie i przybliżanie wykresu na układzie współrzędnych też idzie w trakcie gestu jako zwykły `update` (`view`, `cell`) najwyżej co 80 ms, a odbiorca dochodzi do niego na warstwie `live`; protokół i serwer bez zmian. Inaczej niż obrót bryły, cały gest zostaje jednym krokiem cofania (`sendLive` w trakcie, `endLive` na końcu, jak w ADR 0039). Podgląd przez `live` z ADR 0047 odpada: rysuje element na wierzchu, więc zakryłby kreski narysowane na układzie.

