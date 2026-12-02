# 0039. Edycja kształtu bryły 3D: kształt zapisany obok wymiarów, ściany zawsze płaskie

- Status: accepted
- Data: 2026-12-01

## Kontekst
R-134: korepetytor chce odtworzyć bryłę z zadania, która nie jest prawidłowa: ostrosłup pochyły, podstawę prostokątną, trapez albo trójkąt prostokątny. Bryła z R-132 to rodzaj plus wymiary (`k`, `d`), a wierzchołki liczą się z tych liczb. Konstrukcje z R-133 (ADR 0038) zapisują położenie względem bryły: nazwę wierzchołka, krawędź z ułamkiem, ścianę z wagami.

Warunki brzegowe:
- konstrukcje mają przetrwać zmianę kształtu;
- ściany mają zostać płaskie, bo przekroje, kąty dwuścienne i to, co bryła zasłania, liczą się z płaszczyzn ścian;
- zostają ograniczenia z ADR 0036: Canvas 2D, serwer niczego nie liczy, a element jest dla niego nieprzezroczystym JSON-em.

## Rozważane opcje
1. **Dowolne wierzchołki w 3D.** Ściana czworokątna z jednym wierzchołkiem wyciągniętym w bok przestaje być płaska. Takiej bryły nie ma, a przecięcia z płaszczyznami tracą sens. Odrzucone.
2. **Nowe rodzaje brył** (np. `pyr4oblique`, `prism3free`). Każdy wymagałby własnych wymiarów, etykiet, gotowych zadań i ikon, a lista brył by się rozrosła. Odrzucone.
3. **Opcjonalny kształt obok wymiarów (wybrane).** Bryła dostaje pole `shape`:
   - `base`: punkty podstawy w płaszczyźnie xy;
   - `apex`: położenie wierzchołka nad podstawą (x, y);
   - `h`: wysokość.

   Rodzaj zostaje ten sam, więc zostają też wierzchołki, krawędzie, ściany i ich nazwy. Zmienia się tylko położenie wierzchołków.

## Decyzja
**Dane:** `SpaceSolid.shape?: { base?: [x, y][]; apex?: [x, y]; h: number }`.
- Pole jest opcjonalne. Bryła bez niego to dotychczasowa bryła prawidłowa, więc stare tablice i schowek działają bez zmian.
- `d` zostaje nietknięte, dlatego „Przywróć prawidłową” wraca do ostatnich wymiarów: wystarczy usunąć `shape`.
- `base` mają graniastosłupy (sześcian, prostopadłościan, trójkątny, sześciokątny) i ostrosłupy (czworokątny, sześciokątny, czworościan). Liczba punktów musi się zgadzać z rodzajem.
- `apex` mają ostrosłupy i stożek.
- Odbiorca sprawdza kształt (ADR 0020) i odrzuca go, gdy:
  - liczba punktów się nie zgadza;
  - współrzędne wychodzą poza ±8;
  - podstawa nie jest wypukłym wielokątem obiegniętym przeciwnie do wskazówek zegara, z bokami nie krótszymi niż 0,25.

  Odrzucony kształt znaczy bryłę prawidłową, a nie zepsutą.

**Płaskie ściany z samej konstrukcji:**
- dolna podstawa leży w xy;
- górna podstawa graniastosłupa to dolna przesunięta pionowo o `h` (graniastosłup prosty), więc ściany boczne są prostokątami;
- ściany boczne ostrosłupa są trójkątami, więc zawsze są płaskie;
- stożek pochyły to okrąg podstawy i wierzchołek `(apex, h)`. Normalna boku w punkcie okręgu to iloczyn wektorowy stycznej do okręgu i tworzącej. Ten sam wzór daje dotychczasowy walec i stożek prosty, więc rysowanie, ściany i zasłanianie mają jedną ścieżkę z położeniem górnego środka jako parametrem.

**Konstrukcje:** odwołania z ADR 0038 się nie zmieniają. Położenia liczą się z nowych wierzchołków przy każdym rysowaniu. Spodek wysokości bryły pochyłej dostaje nazwany punkt H (kropka w trybie Konstrukcje), gdy nie wypada w O ani w wierzchołku.

**Interakcja:** tryb „Kształt” jest osobnym sterownikiem obok konstrukcji (`SpaceReshape`), z tym samym gospodarzem (warstwa na żywo, podgląd, przerysowanie). Przyciski trybów wykluczają się nawzajem. Matematyka uchwytów jest czystymi funkcjami w `space-shape.ts`:
- uchwyty wymiarów przesuwają się po pionowej prostej (wysokość) albo w płaszczyźnie podstawy (krawędź, promień);
- wierzchołek i wierzchołki podstawy przesuwają się w płaszczyźnie poziomej, znalezionej przez przecięcie promienia oka z płaszczyzną;
- przyciąganie liczy się w jednostkach siatki, z promieniem przeliczonym z pikseli ekranu.

**Na żywo u innych:** w trakcie przeciągania kolejne wersje idą do innych najwyżej co 80 ms przez `Board.sendLive`. To ta sama operacja `update` co zawsze, ale bez zmiany u siebie i bez kroku cofania. U siebie bryłę rysuje podgląd na warstwie na żywo. Puszczenie zapisuje jedną zmianę przez `updateElement`, czyli jeden krok cofania z prawdziwym stanem „przed”. Przerwanie gestu odsyła stan sprzed przeciągania.

## Konsekwencje
- Bryły obrotowe poza stożkiem, ostrosłup ścięty i ośmiościan mają tylko uchwyty wymiarów. Rozszerzenie na nie wymaga osobnej decyzji: górna podstawa ostrosłupa ściętego musiałaby być podobna do dolnej.
- Graniastosłup pochyły (górna podstawa przesunięta) i dodawanie wierzchołków do podstawy zostają na później. Format na to pozwala: można dodać `top` z przesunięciem albo podstawę o innej liczbie punktów, z nowym rodzajem.
- Starszy klient, który nie zna `shape`, pokaże bryłę prawidłową. Klient i serwer wydaje się razem, więc dotyczy to tylko otwartych kart sprzed wydania.
