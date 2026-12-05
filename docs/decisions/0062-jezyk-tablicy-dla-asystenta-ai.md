# 0062. Język tablicy dla asystenta AI: obiekty natywne w obie strony

- Status: proposed
- Data: 2026-12-05

## Kontekst
Asystent rysuje na tablicy od R-157 (ADR 0054): w odpowiedzi pisze bloki ```inkroom z typami
`plot`, `figure` i `marks`, a klient zamienia je na elementy tablicy. Od tamtej pory tablica
dostała obiekty, które znają matematykę zadania:
- bryłę 3D (R-132) z konstrukcjami (R-133: punkty na krawędziach i ścianach, odcinki, kąty,
  kąt prostej z płaszczyzną, kąt dwuścienny, wielokąty, przekroje) i własnym kształtem (R-134),
- figurę płaską z konstrukcjami (R-158: punkty i litery, spodek wysokości, dwusieczna,
  symetralna, styczna, przecięcie, odcinki z kreskami równości i podpisem, kąty z łukami),
- układ współrzędnych z dowolnym wzorem i dziedziną (R-155), suwakami współczynników (R-092)
  i punktami przyciąganymi do miejsc zerowych, ekstremów i przecięć (R-162),
- tekst w Markdownie z wzorami LaTeX (R-102, ADR 0050).

Wszystkie te obiekty zapisują konstrukcje jako odwołania do figury, nie jako współrzędne
(ADR 0038, 0056, 0058): punkt „na krawędzi SC w 1/2”, kąt „przy wierzchołku A”, punkt
„maksimum f”. Tablica sama liczy położenie, a konstrukcja zostaje poprawna po obrocie bryły,
zmianie wymiaru albo współczynnika.

Asystent z tego nie korzysta, w żadną stronę:
1. **Zapis.** `figure` z R-157 kompiluje się do luźnych linii, okręgów i tekstów; `plot`
   daje natywny układ z funkcjami, ale jego punkty, proste `x = a` i podpisy to luźne elementy
   nad układem, które rozjeżdżają się z wykresem po przesunięciu widoku (R-126). Bryły asystent
   nie narysuje wcale. Prowadzący dostaje rysunek, którego nie da się dalej edytować tak jak
   narysowanego ręcznie.
2. **Odczyt.** Model widzi tylko obrazek zaznaczenia. Nie zna dokładnego wzoru funkcji ucznia,
   wymiarów jego bryły ani nazw punktów, więc musi je odczytać z pikseli, a zaznaczyć coś na
   obiekcie ucznia może tylko kółkiem we współrzędnych obrazka (`marks`), na oko.

Model dobrze operuje nazwami („środek SC”, „kąt między SC a ABCD”), a źle współrzędnymi.
Format wewnętrzny tablicy jest za to zwięzły i techniczny: indeksy ścian i boków, wagi
barycentryczne, krótkie klucze (`{e: 2, t: 0.5}`, `{f: 3, w: [...]}`, `lp`, `dih`).

Ograniczenia jak w ADR 0054: treść od modelu to niezaufane dane (bez wykonywania kodu,
limity), działa z modelami „Normal” i „Pro” przez API zgodne z OpenAI, strumieniowo,
a stała instrukcja ma trzymać się w pamięci podręcznej dostawcy (R-148).

## Rozważane opcje
**A. Przepisać narzędzia tablicy pod AI** (np. jeden ogólny model geometrii w stylu GeoGebry).
Odrzucone: obiekty tablicy już są zbudowane na odwołaniach, czyli tak, jak trzeba. Problemem
jest tylko ich zapis, a przepisanie zepsułoby gotowe funkcje, synchronizację i nagrania.

**B. Rozszerzyć R-157 o kolejne luźne prymitywy** (więcej rodzajów linii i podpisów).
Odrzucone: dalej nieedytowalne, a bryły i tak się tak nie narysuje.

**C. Warstwa translacji: „język tablicy”**, czyli czytelny dla modelu zapis obiektów
natywnych na nazwach, tłumaczony w obie strony na format tablicy. Wybrane (niżej).

Osobno, sposób przekazywania:

**C1. Bloki ```inkroom w treści odpowiedzi** (jak dziś). Strumieniowo, rysunek może stać
między krokami wyjaśnienia, działa z każdym modelem, nie kosztuje dodatkowych wywołań.
Wada: błąd w bloku wychodzi dopiero u klienta, model go nie poprawi.

**C2. Narzędzie modelu `draw`**, sprawdzane na serwerze i zwracające błędy, żeby model
je poprawił. Każde wywołanie narzędzia to kolejne pełne wywołanie modelu z całym kontekstem
(koszt jak w R-154), a serwer w Go musiałby mieć drugą kopię tłumacza, która napisana jest
w TypeScripcie razem z geometrią tablicy.

## Decyzja
Opcja C z przekazem C1. Narzędzia tablicy zostają; dochodzi jeden tłumacz po stronie
klienta, a tablicę uzupełniamy tylko tam, gdzie zadania maturalne wymagają rzeczy, których
nie ma w żadnym obiekcie (R-168).

### Język tablicy (R-167)
Jeden blok to jeden obiekt natywny albo dopisanie do obiektu. Pola są na nazwach,
współrzędne tylko tam, gdzie to dane zadania.

```json
{"type": "solid", "id": "b1", "solid": "pyr4", "dims": [4, 6], "view": "iso",
 "points": [{"name": "M", "on": "SC", "t": 0.5}, {"name": "K", "on": "ABCD", "at": "środek"}],
 "segments": [["A", "M"], ["M", "O", {"dash": true}]],
 "angles": [{"name": "\\alpha", "line": "SC", "plane": "ABCD"},
            {"name": "\\beta", "dihedral": ["SBC", "ABCD"]},
            {"name": "\\gamma", "at": "M", "from": "A", "to": "O"}],
 "sections": [["A", "M", "D"]]}
```

```json
{"type": "figure", "id": "f1", "shape": "polygon",
 "vertices": {"A": [0, 0], "B": [8, 0], "C": [2, 5]},
 "points": [{"name": "H", "foot": "C", "on": "AB"}, {"name": "S", "mid": "AB"}],
 "segments": [{"from": "C", "to": "H", "dash": true, "label": "h"}, {"from": "A", "to": "C", "ticks": 1}],
 "angles": [{"at": "A", "name": "\\alpha"}, {"at": "H", "right": true}]}
```

```json
{"type": "plane", "id": "u1", "x": [-2, 6], "y": [-3, 5],
 "fns": [{"name": "f", "f": "x^2 - 4x + 3"}, {"name": "g", "f": "x - 1", "dom": [0, 5]}],
 "points": [{"name": "x_1", "at": "zero", "of": "f", "n": 1}, {"name": "W", "at": "min", "of": "f"},
            {"name": "P", "at": "cross", "of": ["f", "g"]}]}
```

```json
{"type": "edit", "of": "b1", "add": {"points": [{"name": "N", "on": "SB", "t": 0.5}], "segments": [["M", "N"]]}}
```

- `solid`: rodzaj i wymiary jak w menu bryły (R-132), własny kształt (R-134) przez
  `base`, `apex` i `h`, widok `front`, `side`, `top` albo `iso`. Ściany po nazwach wierzchołków
  (`ABCD`, `SBC`), krawędzie po parze (`SC`), nazwane punkty bryły (`O`, `O_1`, `S`).
  Tłumacz zamienia je na indeksy (odwrotność `faceName`) i na `Con` z R-133.
- `figure`: wierzchołki we współrzędnych zadania (oś y w górę, jak w matematyce); tłumacz
  robi z nich wielokąt z wolnymi wierzchołkami (`verts`, R-047, od 3 do 12) i stawia litery
  (`labelVertices`). Okrąg i elipsa przez środek i promień. Konstrukcje to `MarkOn`
  z R-158: `mid`, `foot`, `bis`, `nor`, `opp`, `tan`, przecięcie `cross`.
- `plane`: funkcje jako `expr` (R-155) z dziedziną, punkty jako `PlanePoint` (R-162), więc
  przyciągnięte dokładnie przez tablicę, a nie wyliczone przez model. Po R-168 także wolne
  punkty, wektory, proste i okręgi z równań oraz zacieniowane obszary.
- `edit`: dopisuje konstrukcje do obiektu z tej samej odpowiedzi (wyjaśnianie krok po kroku:
  krok 1 rysuje bryłę, krok 2 dorysowuje przekrój) albo do obiektu ucznia z opisu zaznaczenia
  (R-166). Na obiekcie ucznia „Na tablicę” dopisuje konstrukcje w kolorze asystenta jako jeden
  krok cofania. To zastępuje `marks` „na oko” wszędzie tam, gdzie zaznaczenie dotyczy obiektu
  natywnego; `marks` na obrazku zostają dla pisma odręcznego.
- Tekst odpowiedzi zostaje Markdownem z LaTeX-em i trafia na tablicę jako pola tekstowe, jak
  w R-157.
- Bloki `plot` i `figure` z R-157 dalej się czytają: tłumacz zamienia je na `plane`
  i `figure`, więc stare wątki działają.

### Odczyt (R-166)
Zaznaczone obiekty natywne idą do modelu obok obrazka, opisane tym samym językiem, z krótkimi
identyfikatorami (`z1`, `z2`), które klient mapuje na elementy. Opis zapisuje się przy wątku
razem z miejscem (`place`, R-157), więc dopytania go mają. Pismo odręczne i zdjęcia dalej idą
tylko jako obrazek.

### Jeden tłumacz, test w obie strony
Moduł `web/src/chat/board-lang/` z dwiema funkcjami: `describe(element) → obiekt języka`
i `compile(obiekt języka) → element`. Główny test to obieg: dla każdego rodzaju bryły,
figury i układu z konstrukcjami `compile(describe(el))` daje ten sam element. Dzięki temu
język obejmuje całą tablicę, a nowa funkcja tablicy bez wpisu w tłumaczu oblewa test, zamiast
po cichu zniknąć asystentowi.

Tłumacz sprawdza każde odwołanie (nieznany wierzchołek, `AC` jako krawędź sześcianu, kąt
z dwóch tych samych punktów) i odrzuca tylko błędną część; karta w czacie mówi, co pominięto
i dlaczego („nieznany punkt X”). Limity jak dziś (liczba części, długość nazw, zakres liczb),
plus limity samych obiektów (`MAX_MARKS`, `MAX_PLANE_POINTS`, `MAX_FNS`, `DIM_MAX`).

### Instrukcja modelu
`prompts/scene.md` dostaje opis języka z jednym przykładem na typ i nazewnictwem brył (jakie
litery ma który rodzaj). Rośnie do około 1,5 tys. tokenów, ale jest częścią stałej instrukcji
w pamięci podręcznej (R-148), więc kosztuje raz na serwer, nie na pytanie. Obliczenia (długości,
współrzędne wierzchołków z danych zadania) model robi dalej narzędziem `calc` (R-154).

## Konsekwencje
- To, co narysuje asystent, jest zwykłą bryłą, figurą albo układem: obraca się, przyciąga,
  ma suwaki i konstrukcje, nagrywa się i synchronizuje jak narysowane ręcznie.
- Model nie zgaduje współrzędnych tam, gdzie tablica umie policzyć sama (spodek wysokości,
  ekstremum, przecięcie, punkt na krawędzi), a zaznaczenia na obiektach ucznia są dokładne.
- Przybywa jeden moduł klienta i rozdział instrukcji; nic na serwerze poza zapisem opisu przy
  wątku (nowa kolumna na końcu migracji). Narzędzie `draw` (C2) wraca do rozważenia, jeśli
  pomiar z ADR 0054, rozszerzony o bryły i figury, pokaże więcej niż 1 na 10 bloków
  z odrzuconymi częściami.
- Braki tablicy, które tłumacz musiałby obchodzić luźnymi kreskami, idą jako osobne wymaganie
  (R-168), przydatne też bez AI: na układzie wolne punkty, odcinki i wektory, proste i okręgi
  z równań, proste `x = a`, obszary (nierówności, pole pod wykresem) i podpisy przypięte do
  układu; podpis długości na krawędzi bryły.
- Nadal poza zakresem: kilka brył na jednym arkuszu (kula wpisana w sześcian), krzywe
  parametryczne i uwikłane poza okręgiem, rysunki z fizyki i chemii.
- Kolejność: R-167 dla obiektów, które już są (największy zysk, bez zmian tablicy), potem
  R-166 (odczyt i `edit` na obiektach ucznia), potem R-168.
