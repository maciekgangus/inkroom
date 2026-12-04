# 0050. Wzory na tablicy: MathJax składa do ścieżek płótna

- Status: accepted
- Data: 2026-12-04

## Kontekst
R-103: tekst na tablicy ma przyjmować wzory LaTeX-a (`$...$` w linii, `$$...$$` jako osobny blok) i rysować je jako złożone wzory w kolorze i rozmiarze tekstu, u każdego uczestnika, bez zmian w serwerze i bazie (źródło zostaje w polu `text`, jak Markdown z R-102). Tablica rysuje wszystko na `<canvas>` (powiększanie, przewijanie, eksport PNG i PDF, wideo z powtórki), więc wzór musi dać się narysować kontekstem 2D, a nie jako element HTML nad płótnem. Odpowiedzi czatu AI (R-145) już mają wzory przez KaTeX, ale tam w HTML-u.

Ograniczenia: tablety (pierwsze wczytanie lekkie), brak sieci w czasie składu, żadnych makr ani poleceń z zewnątrz, błąd składni nie może psuć tablicy.

## Rozważane opcje
1. **KaTeX do HTML-a i bitmapa** (HTML w SVG `foreignObject` albo `html2canvas`): biblioteka już jest w czacie, ale rysowanie HTML-a na płótnie wymaga fontów KaTeX-a wczytanych w obrazie SVG (Safari bywa kapryśne z `foreignObject`), daje bitmapę, która rozmywa się przy powiększeniu, i wymaga pamięci podręcznej bitmap według (źródło, kolor, rozmiar, skala) z budżetem pamięci.
2. **MathJax 3 z wyjściem SVG, zamienionym na `Path2D`**: MathJax składa wzór do konturów glifów fontu TeX (ścieżki SVG w pakiecie, bez pobierania fontów), na własnym drzewie (`liteAdaptor`), bez dotykania strony. Kontury idą prosto do `Path2D`, więc wzór jest wektorem: ostry przy każdym powiększeniu, w PDF-ie i wideo, kolor bierze się z `fillStyle`. Wada: duży moduł (ok. 1,6 MB, 570 kB po gzip).
3. **Własny prosty skład** (potęgi, indeksy, ułamki): mały, ale macierze, układy równań, sumy i pierwiastki o zmiennej wysokości to praca na miesiące i ciągłe różnice względem prawdziwego LaTeX-a.

## Decyzja
Opcja 2. `web/src/board/math-engine.ts` (MathJax 3.2.2, `mathjax-full`, dokładna wersja) zamienia wzór na listę poleceń: ścieżki, prostokąty (kreski ułamków) i tekst dla liter, których font TeX nie ma (np. polskie znaki w `\text{}`). `web/src/board/math.ts` trzyma kształty wzorów według źródła (najwyżej 1000, najstarsze wypadają), składa z nich `Path2D` i rysuje je w miejscu wyznaczonym przez układ tekstu (`text.ts`), na linii bazowej tekstu.

- Moduł składu jest osobnym kawałkiem ładowanym leniwie, gdy pierwszy tekst na tablicy zawiera wzór. Do jego przyjścia wzór zajmuje miejsce swojego źródła, a potem tablica układa teksty na nowo (ta sama droga co po wczytaniu fontu). Renderer wideo czeka na moduł przed pierwszą klatką.
- Pakiety TeX-a: `base`, `ams`, `noundefined`. Nic, co definiuje makra albo wczytuje pliki; nieznane polecenie to błąd, a nie wykonanie. Wzór dłuższy niż 1000 znaków jest odrzucany.
- Błąd składni: rysujemy źródło (`$...$`) czcionką mono z czerwonym podkreśleniem, reszta tekstu bez zmian.
- Wielkość: font TeX ma mniejszą wysokość małych liter niż Inter, więc wzór jest składany 1,21 raza większy od tekstu, tak jak KaTeX w czacie. Wysoki wzór (ułamek, suma) odsuwa sąsiednie linie, wzór `$$...$$` jest wyśrodkowany w polu tekstowym o stałej szerokości.
- Parser Markdowna rozpoznaje `$` według reguł Pandoca (zamykający `$` nie po spacji i nie przed cyfrą), więc „Kosztuje $5 i $10” zostaje tekstem; `\$` to zwykły dolar, a kod w `` ` `` zostaje kodem.
- Czat zostaje przy KaTeX-ie (HTML, lżejszy, już jest).

## Konsekwencje
- Wzór jest wektorem, więc nie potrzeba pamięci podręcznej bitmap ani budżetu pamięci według koloru i skali, o którym mówiło R-103; pamiętamy tylko kształty według źródła.
- Pierwszy wzór na tablicy kosztuje pobranie ok. 570 kB (gzip); tablica bez wzorów nic nie płaci.
- W edytorze tekstu widać źródło wzoru, a pod polem podgląd wzoru, w którym stoi kursor (`web/src/math-preview.tsx`, wzór pod kursorem znajduje `formulaAt` z `markdown.ts` według tych samych reguł co parser). Podgląd rysuje ten sam silnik i ten sam `drawMath` co tablica, więc wygląda jak wynik; wzorowi jeszcze niedomkniętemu dopisuje brakujące `}` tylko na potrzeby składu, a błędy MathJax (po angielsku) tłumaczy na kilka polskich komunikatów.
- Serwer i baza bez zmian; starsi klienci pokażą źródło wzoru jako zwykły tekst.
