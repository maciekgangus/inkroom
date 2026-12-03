# 0048. Wektorowy PDF z nagrywającego kontekstu 2D, bez biblioteki

- Status: wycofany (2026-12-03, na prośbę użytkownika: R-014 `dropped`, eksport tablicy usunięty w całości; kod jest w historii, PR #191)
- Data: 2026-12-03

## Kontekst
R-014: dotąd PDF był jednym obrazkiem JPEG (najwyżej 4096 px na dłuższym boku) na jednej stronie o rozmiarze zawartości. Duża tablica wychodziła rozmyta, cienkie kreski miały artefakty JPEG, strony nie dało się wydrukować, a zdjęcia spoza widoku (niewczytane) w ogóle wypadały. Użytkownik chce PDF do druku dla ucznia i do archiwum, a później jako podstawę analizy AI (R-124, R-125).

Ograniczenia: tablica jest rysowana jednym rendererem (`paintElements` w `canvas-renderer.ts`, ponad 2000 linii: kreski z `perfect-freehand`, kształty, układy współrzędnych z wykresami, bryły 3D, tekst z Markdownem, obrazy). Drugi renderer tylko do PDF rozjechałby się z ekranem. Priorytet 2: eksport musi działać na iPadzie, gdzie wielkie płótno kończy się błędem pamięci.

## Rozważane opcje
1. **jsPDF z wtyczką `context2d`**: gotowa implementacja API płótna do PDF. Nie obsługuje `Path2D`, na którym stoi renderer; polskie znaki wymagają osadzenia czcionki TTF (mamy WOFF2 z `@fontsource`); około 350 KB kodu.
2. **Płótno do SVG (canvas2svg) i svg2pdf.js**: dwie biblioteki, ten sam brak `Path2D`, a tekst z tymi samymi problemami czcionek.
3. **PDF na serwerze z Chromium bez interfejsu** (kontener renderera z R-115): ten sam renderer, ale potrzebuje sieci i kolejki, płótno i tak drukuje się jako bitmapa, a eksport przestaje być natychmiastowy.
4. **Własny nagrywający kontekst**: obiekt z tym podzbiorem `CanvasRenderingContext2D`, którego używa renderer, zapisuje ścieżki, wypełnienia, obrysy, przycięcia, przezroczystość i gradienty radialne jako polecenia PDF. Na czas eksportu globalny `Path2D` jest podmieniony na nagrywający, a renderer dostaje płytkie kopie elementów, żeby jego pamięci podręczne (`WeakMap` po elemencie) nie podały ścieżek zbudowanych wcześniej prawdziwym `Path2D`. Malowanie jest synchroniczne, więc podmiana nie zahacza o rysowanie na ekranie.

## Decyzja
Opcja 4. Renderer zostaje bez zmian, więc PDF wygląda jak tablica. Plik składa własny pisarz PDF (już był ręczny dla jednego JPEG), strumienie są kompresowane `CompressionStream("deflate")`.
- Współrzędne przelicza się w JavaScripcie na punkty strony (bieżąca macierz płótna), więc `setTransform` z płótna nie musi mieć odpowiednika w PDF; zapis i odtworzenie stanu to `q`/`Q`.
- Tekst (`fillText`, `strokeText`) rysuje się na małym płótnie w około 300 dpi i trafia do PDF jako obraz z kanałem alfa. Osadzanie czcionek (WOFF2, podzbiory, szerokości, kerning zgodny z pomiarem płótna) to dużo kodu i ryzyko rozjazdu z łamaniem wierszy; tekst do zaznaczania i wyszukiwania przyjdzie jako niewidoczna warstwa w etapie analizy AI (R-124), także dla pisma odręcznego.
- Zdjęcia: JPEG idzie bajt w bajt (`DCTDecode`), inne formaty jako piksele RGB (`FlateDecode`) z maską alfa, gdy mają przezroczystość. Wszystkie zdjęcia tablicy są pobierane na czas eksportu, niezależnie od pamięci obrazów widoku (R-090), i kodowane po jednym.
- Kartki A4: podział jest czysto geometryczny (puste pasy w rzutach prostokątów elementów, najpierw na kolumny, potem na strony), bez modelu.

## Konsekwencje
- Nowa funkcja płótna w rendererze (np. `createLinearGradient`, `filter`) musi trafić także do nagrywającego kontekstu; brakująca metoda rzuca wyjątek w teście eksportu, zamiast po cichu zgubić element.
- Cienie (`shadowBlur`) i tryby mieszania są pomijane; renderer używa ich tylko w warstwie na żywo i w podświetleniu, które nie trafiają do eksportu.
- PNG zostaje rastrowy (to z definicji obraz). Stary `pdfFromJpeg` znika.
