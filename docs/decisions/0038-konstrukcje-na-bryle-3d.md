# 0038. Konstrukcje pomocnicze na bryle 3D: zapis względem bryły i rysowanie z przyciąganiem

- Status: accepted
- Data: 2026-11-30 (przyjęta 2026-12-01)

## Kontekst
R-133 (etap 2 R-132): punkty, odcinki, kąty i przekroje na bryle, żeby odtworzyć rysunek z zadania maturalnego. Konstrukcja ma:
- obracać się z bryłą;
- być dokładna, bo uczeń liczy z niej długości i kąty;
- sama robić się przerywana tam, gdzie zasłania ją bryła.

Ograniczenia z ADR 0036 zostają: Canvas 2D, serwer niczego nie liczy, element to dla serwera nieprzezroczysty JSON, priorytet ma iPad z rysikiem.

## Rozważane opcje
### Jak zapisać położenie
1. **Współrzędne 3D punktów.** To najprostsze, ale po zmianie wymiaru bryły środek krawędzi przestaje być środkiem, a punkty „na ścianie” odstają od niej. Odrzucone.
2. **Kreski 2D na arkuszu**, jak dziś. Nie obracają się z bryłą i nie są dokładne. Odrzucone jako konstrukcje, ale zostają jako zwykłe notatki.
3. **Odwołania do bryły (wybrane).** Punkt zapisuje się jako:
   - wierzchołek;
   - krawędź (dwa wierzchołki) z ułamkiem `t`;
   - ściana ze współrzędnymi barycentrycznymi;
   - punkt nazwany bryły (O, O₁, S, spodek wysokości);
   - punkt pochodny, czyli środek dwóch innych albo rzut punktu na ścianę.

   Położenie 3D liczy się przy każdym rysowaniu z aktualnej bryły, tak samo jak `fns` układu (ADR 0020) liczy się z formuły.

### Jak rysować
1. **Tylko klikanie poleceń** (wybierz narzędzie Odcinek, wskaż dwa punkty). Jest dokładne, ale obce dla rysika. Zostaje jako droga dla myszy.
2. **Kreska rysikiem z rozpoznaniem końców (wybrane).** To ten sam pomysł co idealne kształty (R-095): kreska od jednego miejsca do drugiego staje się dokładnym odcinkiem 3D. Końce przyciągają się do najbliższego miejsca w promieniu około 20 px na ekranie. Pierwszeństwo mają wierzchołki, potem punkty użytkownika, potem środki krawędzi i ścian. W trakcie kreski podświetla się miejsce, do którego koniec się przyciągnie. Rysik konstruuje, a palec obraca, więc oba gesty nie wchodzą sobie w drogę. Myszą przeciągnięcie od miejsca konstruuje, a od pustego tła obraca.

## Decyzja
**Dane:** pole `cons` elementu `space`, lista (najwyżej 64) wpisów z `id`, `color` i rodzajem:
- `pt` (punkt): `on` (odwołanie, jak wyżej) i `name`;
- `seg` (odcinek): dwa odwołania do punktów, opcjonalnie `label` („a”, „4√2”);
- `ang` (kąt): trzy punkty (wierzchołek w środku) i `name` („α”);
- `lp` (kąt odcinka z płaszczyzną): odcinek i ściana; rzut, spodek i kąt prosty liczą się same;
- `dih` (kąt dwuścienny): dwie ściany o wspólnej krawędzi; odcinki prostopadłe do krawędzi liczą się same;
- `poly` (trójkąt lub wielokąt z wypełnieniem): lista punktów;
- `cut` (przekrój): trzy punkty wyznaczające płaszczyznę.

Odwołania do punktów to nazwy wierzchołków i punktów nazwanych albo `id` punktów użytkownika. `sanitizeCons` u odbiorcy odrzuca nieznane rodzaje, złe odwołania i cykle punktów pochodnych, jak `sanitizeFns`.

**Liczenie:**
- Przekrój to obcięcie wielościanu wypukłego płaszczyzną: przecięcia krawędzi, uporządkowane po kącie wokół środka.
- Kąt nachylenia liczy się z rzutu prostopadłego na płaszczyznę ściany.
- Kąt dwuścienny liczy się z prostopadłych do wspólnej krawędzi w obu ścianach.
- Kąt prosty (iloczyn skalarny bliski 0) dostaje znak sam.
- Bryły obrotowe dostają zamiast ścian płaszczyzny podstaw i płaszczyznę osiową. Przekrój osiowy i tworząca to gotowe konstrukcje.

**Widoczność:** odcinek dzieli się na kawałki jak osie w ADR 0036 i każdy przechodzi test promienia do kamery. Punkt leżący na ścianie dostaje mały margines w stronę kamery, żeby ściana nie zasłaniała go sama. Odcinek na ścianie z przodu jest więc ciągły, a wewnątrz bryły albo na ścianie z tyłu przerywany. Łuk kąta i znak kąta prostego to krzywe w płaszczyźnie kąta, rzutowane jak reszta sceny.

**Rysowanie i kolejność:** konstrukcje są w tej samej scenie (`sceneOf`) i tym samym rysunku co bryła:
1. wypełnienia wielokątów i przekrojów;
2. niewidoczne części konstrukcji;
3. krawędzie bryły;
4. widoczne części konstrukcji;
5. łuki, litery i nazwy.

Obrót kosztuje tyle co dziś plus kilkadziesiąt testów promienia na odcinek.

**Tryb „Konstrukcje”** to lokalny stan trybu obracania (ADR 0036), z paskiem narzędzi: Punkt, Odcinek, Kąt, Nachylenie, Dwuścienny, Wielokąt, Przekrój, Gumka. Domyślne jest „rysuj odcinek”, czyli kreska z przyciąganiem. Kreska konstrukcji jest podglądem tylko lokalnie, jak przeciągany kształt. Na tablicę trafia jako jedna zmiana elementu (`update`) z krokiem cofania (ADR 0008). Do pozostałych osób idzie jak każda zmiana obiektu.

**Wartości:** długości i kąty liczy klient z wymiarów, a tryb podglądu wartości jest lokalny (pokazuje się tylko temu, kto go włączył). Postać dokładna z pierwiastkiem (4√3) dla brył o wymiarach całkowitych to osobny krok. Na początek wartość przybliżona z dwoma miejscami.

## Konsekwencje
- Nowy moduł `board/space-cons.ts` z czystymi funkcjami: rozwiązywanie odwołań, przekrój, kąty, widoczność, `sanitizeCons`. Testy vitest: środek krawędzi po zmianie wymiaru, przekrój sześcianu przez trzy punkty (trójkąt, prostokąt, sześciokąt), kąt nachylenia przekątnej sześcianu (arctg(√2/2) ≈ 35,26°), kąt dwuścienny ostrosłupa, przerywane części odcinka w środku bryły.
- Przyciąganie kreski to czysta funkcja na rzucie: kandydaci, promień, pierwszeństwo. Testowane osobno, tak jak rozpoznawanie kształtów.
- Testy e2e na iPadzie: rysik rysuje odcinek z przyciąganiem, palec w tym czasie obraca, cofanie usuwa odcinek.
- Zmiana rodzaju bryły może unieważnić odwołania. Takie konstrukcje są usuwane w tym samym kroku cofania, a menu o tym uprzedza.
- Element rośnie o kilka KB przy 64 konstrukcjach, daleko poniżej limitu 256 KB.
- Kilka brył na arkuszu (później) potrzebuje odwołań z `id` bryły. Format to przewiduje, bo `on` może dostać pole `solid`.
