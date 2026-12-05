# 0054. Asystent AI rysuje na tablicy: scena w odpowiedzi, wstawiana jako zadanie

- Status: accepted
- Data: 2026-12-04

## Kontekst
Czat AI (R-145, ADR 0049) odpowiada tekstem w Markdownie z LaTeX-em, a „Na tablicę” wstawia go
jako jedno pole tekstowe. Na korepetycjach z matematyki to za mało: odpowiedź potrzebuje wykresu
funkcji z zaznaczonymi miejscami zerowymi, rysunku geometrycznego z opisem boków i kątów, strzałek,
podkreśleń i zakreśleń, a przy „Sprawdź rozwiązanie” najlepiej kółka wokół pierwszego błędu
w piśmie ucznia. Takie rzeczy mają powstawać jako zwykłe obiekty tablicy, które prowadzący
przesunie, zmieni i cofnie jak własne (R-157).

Tablica ma już zadania (R-150, ADR 0051): pole `task` na elementach, numer zadania, zaznaczanie,
przesuwanie i skalowanie całości, tło-kartę (R-152, ADR 0052). Wklejenie przez `pasteSource`
stawia elementy wokół podanego punktu i nadaje każdemu wklejonemu zadaniu nowy identyfikator
(`retask`). Przypięcie wątku do zadania (R-153) nie jest jeszcze gotowe, więc to, o które zadanie
pytano, wynika z zaznaczenia w chwili pytania (niżej).

Ograniczenia:
- ADR 0049: treść obrazka i wiadomości to dane, nie polecenia. Jedyne narzędzie modelu to
  obliczenia w zamkniętym kontenerze Pythona (R-154, ADR 0053): niczego nie zmienia na tablicy. Z czatu korzysta każdy z prawem rysowania, a pytanie kosztuje kredyty (R-148).
- Model nie umie układać rzeczy we współrzędnych tablicy: nie wie, co już na niej jest, ani jak
  duży wyjdzie złożony wzór.
- Działać ma z obydwoma modelami („Normal” i „Pro”, R-147), przez API zgodne z OpenAI, ze
  strumieniowaniem odpowiedzi do wszystkich na tablicy.
- Wstawienie ma być natychmiastowe u wszystkich (priorytet 1) i nie może obciążać tablicy, gdy nikt
  nie używa czatu.

## Rozważane opcje
1. **Narzędzia modelu (function calling), np. `add_plot`, `add_arrow`, wykonywane od razu.**
   Wady: narzędzie zmieniałoby tablicę bez człowieka (polecenie wstrzyknięte z obrazka rysuje
   samo), każda tura narzędzi to kolejne wywołanie i rachunek (już teraz płacimy za tury obliczeń), obsługa narzędzi ze
   strumieniowaniem różni się między modelami za OpenRouterem, a model i tak musiałby podawać
   współrzędne tablicy.
2. **SVG w odpowiedzi, zamieniane na obiekty.** Modele dobrze piszą SVG, ale format jest ogromny do
   bezpiecznego przycięcia, nie ma wzorów LaTeX-a, a wykres przychodzi jako martwe kreski zamiast
   edytowalnego układu z funkcjami (R-092).
3. **TikZ albo polecenia GeoGebry.** Modele je znają, ale parser i semantyka to miesiące pracy.
4. **Własny, mały opis sceny w JSON, wstawiany przez model w odpowiedź jako blok ` ```inkroom `,
   kompilowany w kliencie do elementów jednego zadania i wstawiany po kliknięciu człowieka.**
   Model opisuje *co* narysować we własnym, lokalnym układzie zadania; klient mierzy wzory,
   układa bloki, a zadanie jako całość stawia na tablicy.

## Decyzja
Opcja 4. Odpowiedź modelu to Markdown z wplecionymi blokami ` ```inkroom ` (JSON). Tekst między
blokami zostaje tekstem (z wzorami jak w R-103), bloki są rysunkami. Nic nie powstaje bez
kliknięcia „Na tablicę”.

### Odpowiedź to zadanie: lokalny układ i jedno miejsce na tablicy
Wszystko, co wstawia jedno „Na tablicę”, to **jedno nowe zadanie** (R-150): elementy dostają ten sam
tymczasowy `task`, a `pasteSource` nadaje mu prawdziwy identyfikator. Daje to modelowi i klientowi
punkt odniesienia:
- **Układ zadania** ma początek w lewym górnym rogu, a jednostki to jednostki tablicy. Klient
  układa w nim bloki odpowiedzi (`text`, `plot`, `figure`) jeden pod drugim w kolejności
  odpowiedzi, w kolumnie stałej szerokości (480). Model nie podaje położenia bloków.
- **Wewnątrz bloku** model rysuje we własnych jednostkach: `plot` w jednostkach matematycznych (oś y
  w górę), `figure` w umownym polu `w × h` z osią y w dół, jak w SVG. Klient skaluje blok do
  szerokości kolumny.
- **Gdzie na tablicy:** całe zadanie staje obok zadania, o które pytano (po prawej od jego ramki;
  gdy tam coś leży, przesuwa się dalej w prawo, najwyżej kilka prób przez indeks przestrzenny),
  a bez zadania na środku wolnej części widoku, jak dziś. Po wstawieniu jest zaznaczone jako całe
  zadanie, więc prowadzący od razu przesuwa je lub skaluje za jednym razem, także później przez
  numer zadania.
- **Tło:** blok może poprosić o kartę z palety R-152 (`"card": "white.grid"`), domyślnie bez tła.
  Pismo na karcie dołącza do zadania jak przy każdym zadaniu z tłem, więc uczeń dopisuje swoje
  obliczenia wprost do odpowiedzi AI.
- **Jeden blok osobno:** „Na tablicę” przy miniaturze rysunku wstawia sam ten rysunek, też jako
  nowe zadanie.

### Zaznaczenia na pracy ucznia dołączają do jego zadania
Znaki z bloku `marks` (`"on": "task"`) nie tworzą nowego zadania, tylko **dołączają do zadania, o które
pytano** (to samo `task`), więc przesuwają się i skalują razem z pismem ucznia, a „Wyjmij z zadania”
czy usunięcie działają jak na każdym elemencie. Współrzędne 0–1000 odnoszą się do obrazka
wysłanego z wątkiem, niezależnie od tego, jak dostawca go przeskalował. Klient zapamiętuje przy
założeniu wątku prostokąt tego obrazka na tablicy, zadanie, jeśli wszystkie pokazane elementy
z zadaniem należą do jednego, i położenie jednego elementu jako kotwicy; przy wstawianiu przesuwa znaki o tyle, o ile od tego czasu przesunęła się
kotwica. Pytanie o wycięty fragment bez zadania: znaki stają na prostokącie wycięcia jako elementy
niezgrupowane.

Wstawienie znaków to `addMany` bez przesuwania i bez `retask` (nowa metoda kontrolera obok
`pasteSource`), jeden krok cofania.

### Słownik sceny (wersja 1)
Każdy element kompiluje się do rodzajów, które tablica już ma (`text`, `line`, `rect`, `ellipse`,
`circle`, wielokąty z `verts` z R-047, `stroke`, `plane` z `fns`), więc zapis, synchronizacja,
nagrania, eksport, cofanie i zadania działają bez zmian.

| Blok / znak | Pola | Wynik na tablicy |
| --- | --- | --- |
| `plot` | `x`, `y` (zakresy), `pi`, `fns[]` (`f` wzór, `dom`, `color`, `label`), `points[]` (`at`, `label`), `lines[]` (`x=` lub `y=`, przerywane), `labels[]` | `plane` z `view`, `cell` i `fns` (R-092, wzór dowolny z R-155) oraz kropki, linie i podpisy policzone przez `planeFrame` |
| `figure` | `w`, `h`, `items[]`: `poly` (z `labels` wierzchołków), `seg`, `arrow` (`both`: grot na obu końcach), `circle`, `ellipse`, `rect`, `angle` (`at`, `from`, `to`, `label`, `right`), `dim` (odcinek z wymiarem), `label` | wielokąt z `verts`, `line` (z grotem, R-156), `ellipse`, `circle`, `rect`, krótkie łuki jako `stroke`, `text` z LaTeX-em |
| `marks` | `on`: `task` (zadanie, o które pytano) lub id bloku tej odpowiedzi; `items[]`: `circle` (prostokąt do objęcia), `underline`, `highlight`, `strike`, `check`, `cross`, `arrow`, `note` (podpis ze strzałką) | `ellipse` / `line` w stylu `natural` (odręcznym), półprzezroczysty `rect` jak zakreślacz, `text` |

Kolory to nazwy z palety tablicy (`ink`, `red`, `blue`, `green`, `orange`, `purple`, a `yellow`
tylko dla `highlight`), nigdy dowolny CSS; `ink` zmienia się w trybie ciemnym jak czarny atrament.
Domyślnie treść jest w `ink`, a znaki w `red`.

Zaznaczenia **wewnątrz wzoru** (podkreśl wyraz, obwiedź wynik, skreśl skracane czynniki, klamra
z podpisem, kolor) robi sam LaTeX, bez współrzędnych: `\underline`, `\boxed`, `\underbrace{}_{}`,
`\color`, `\cancel`, `\enclose{circle}`. Wymaga to dopisania w MathJax pakietów `color`, `cancel`
i `enclose` (ADR 0050); żaden nie definiuje makr ani niczego nie wczytuje. Działa to też we
wzorach pisanych ręcznie na tablicy.

Przykład (odpowiedź na „Rozwiąż”, wstawiana jako jedno zadanie z tekstem i wykresem):

````markdown
Miejsca zerowe to $x_1 = 1$ i $x_2 = 3$, a wierzchołek $W(2, -1)$.

```inkroom
{"type": "plot", "x": [-1, 5], "y": [-2, 4], "card": "white.grid",
 "fns": [{"f": "x^2 - 4x + 3", "label": "f"}],
 "points": [{"at": [1, 0], "label": "x_1"}, {"at": [3, 0], "label": "x_2"},
            {"at": [2, -1], "label": "W"}],
 "lines": [{"x": 2}]}
```
````

i znaki przy „Sprawdź rozwiązanie”, dołączane do zadania ucznia:

```json
{"type": "marks", "on": "task", "items": [
  {"check": [880, 120]},
  {"circle": [412, 220, 530, 265], "note": "zgubiony minus"}]}
```

### Przepływ w kliencie
1. W trakcie strumieniowania otwarty blok ` ```inkroom ` pokazuje się jako „Rysuję…”, nie jako JSON.
2. Po domknięciu bloku klient go czyta (`web/src/chat/scene.ts`: walidacja jak `parseClipboard`,
   złe elementy odpadają, reszta zostaje, z informacją „pominięto N”), kompiluje do `ClipElement[]`
   w układzie zadania (`scene-compile.ts`, funkcja czysta z testami) i pokazuje miniaturę
   narysowaną rendererem tablicy (z kartą, jeśli jest). Zepsuty JSON: karta „Nie udało się
   odczytać rysunku” z podglądem źródła; tekst odpowiedzi działa dalej.
3. „Na tablicę” pod odpowiedzią wstawia całość jako nowe zadanie, a znaki dołącza do zadania ucznia,
   razem jako jeden krok cofania. Wstawione rzeczy są zaznaczone i od razu widoczne u innych jak
   wklejone. Bez prawa rysowania przycisku nie ma.

### Po stronie serwera
- Opis sceny dochodzi do instrukcji systemowej (stała część promptu, więc trafia do cache
  dostawcy, R-148, i do jednej instrukcji stylów z R-151). Gotowe polecenia mówią, kiedy rysować:
  „Rozwiąż” i „Notatka” mogą dodać wykres lub rysunek, „Sprawdź rozwiązanie” zaznacza na zadaniu
  dobre miejsca i pierwszy błąd, nowe polecenie „Narysuj” prosi głównie o rysunek.
- Wątek zapisuje dane, które klient podał do znaków: prostokąt obrazka, zadanie i kotwicę (pole
  `place`, mały JSON, który serwer tylko sprawdza co do kształtu i oddaje; kolumna `place`
  w `ai_threads`, migracja na końcu listy). Zdjęcie nie ma miejsca na tablicy, więc znaki na nim
  nie dają się wstawić. Opis scen jest w `server/cmd/server/aiscene.go`, osobno od reszty promptu. Dzięki temu znaki
  trafiają w miejsce u każdego, kto kliknie „Na tablicę”, a nie tylko u pytającego.
- Serwer nie czyta scen: zapisuje i rozsyła odpowiedź jak dotąd. Limit długości odpowiedzi
  (R-146) rośnie, jeśli pomiar pokaże, że rysunki się w nim nie mieszczą; razem z nim rośnie
  rezerwacja najgorszego kosztu.

### Bezpieczeństwo
- Scena to dane: klient buduje elementy wyłącznie ze znanych pól, z limitami (najwyżej 200
  elementów i 20 000 punktów na scenę, teksty jak w schowku, liczby skończone i przycięte do
  rozsądnego zakresu, kolory i karty tylko z palety). LaTeX przechodzi przez ten sam MathJax bez
  makr.
- Polecenie wstrzyknięte z obrazka może najwyżej zaproponować głupi rysunek, który człowiek widzi
  na miniaturze, zanim cokolwiek trafi na tablicę.

## Konsekwencje
- Nowe moduły klienta w `web/src/chat/` (scena, kompilator, miniatura), ładowane razem z czatem,
  więc tablica bez czatu nic nie płaci.
- Zadania (R-150, R-152) robią za nas grupowanie, położenie i tło; nie potrzeba nowego rodzaju
  elementu ani zmian w protokole.
- Potrzebne dwa małe rozszerzenia tablicy, przydatne też bez AI: dowolny wzór funkcji w układzie
  (R-155) i grot na linii (R-156). Do ich wejścia `plot` przyjmuje tylko wzory z gotowej listy, a
  strzałka rysuje się jako linia z dwiema krótkimi kreskami.
- Klient sprzed R-155 i R-156 pokaże linię bez grota, a funkcję o nieznanym rodzaju pominie, do
  odświeżenia strony (baner R-099).
- Trafność znaków na zadaniu zależy od tego, jak model lokalizuje rzeczy na obrazku. Przed uznaniem
  R-157 za gotowe mierzymy na 15–20 zadaniach (te same co w ADR 0049), jaki odsetek scen przechodzi
  walidację bez strat i jak często kółko obejmuje właściwe miejsce, osobno dla „Normal” i „Pro”.
- Później, osobno: rysunek wstawiany „na żywo” kreska po kresce (warstwa na żywo z R-141), tabele
  (np. znaków pochodnej) i ten sam opis sceny podany modelowi jako schemat narzędzia, jeśli któryś
  model pisze go wtedy pewniej.
