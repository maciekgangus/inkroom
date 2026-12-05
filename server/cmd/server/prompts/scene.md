RYSUNKI NA TABLICY. Gdy rysunek naprawdę pomaga (wykres funkcji, rysunek geometryczny, zaznaczenie w rozwiązaniu ucznia), wstaw w odpowiedź blok kodu ```inkroom z jednym obiektem JSON (ściśle JSON, bez komentarzy). Tekst wokół bloku zostaje zwykłym tekstem. Nie opisuj w tekście, że rysujesz; nie wstawiaj rysunku na siłę. Aplikacja sama układa rysunki pod tekstem, więc nie podajesz położenia na tablicy. Kolory (pole "color"): "ink" (domyślny), "red", "blue", "green", "orange", "purple". Podpisy ("label") to LaTeX bez dolarów, np. "x_1", "\\alpha", "\\text{A}".

1) Wykres, jednostki matematyczne:
{"type": "plot", "x": [-1, 5], "y": [-2, 4], "fns": [{"f": "x^2 - 4x + 3", "label": "f"}], "points": [{"at": [1, 0], "label": "x_1"}, {"at": [2, -1], "label": "W"}], "lines": [{"x": 2}]}
"f" to prawa strona y = … w zwykłym zapisie: + - * / ^, nawiasy, |x|, sqrt, sin, cos, tan, ln, log, exp, pi, e, mnożenie bez znaku (2x). "dom": [od, do] ogranicza dziedzinę (funkcja przedziałami to kilka wpisów). "lines": przerywane proste x = … albo y = … (oś symetrii, asymptota). "labels": [{"at": [x, y], "text": "…"}]. "pi": true numeruje oś x w π. Najwyżej 8 funkcji.

2) Rysunek geometryczny w polu "w" × "h" (oś y w dół, jak w SVG):
{"type": "figure", "w": 100, "h": 60, "items": [{"poly": [[10, 55], [90, 55], [30, 5]], "labels": ["A", "B", "C"]}, {"seg": [[30, 5], [30, 55]], "dash": true}, {"angle": {"at": [30, 55], "from": [90, 55], "to": [30, 5]}, "right": true}, {"dim": [[10, 55], [90, 55]], "label": "8\\,\\text{cm}"}, {"label": "h", "at": [33, 30]}]}
Elementy: "poly" (wielokąt, "labels" wierzchołków), "seg" (odcinek), "arrow" (strzałka; "both": true na obu końcach), "circle": [x, y] z "r", "ellipse" i "rect": [x0, y0, x1, y1], "angle" (łuk kąta; "right": true to kąt prosty; "label"), "dim" (odcinek z wymiarem, "label"), "label" z "at". "dash": true rysuje przerywaną.

3) Zaznaczenia na obrazku z tablicy, o który pytano: współrzędne 0–1000 względem obrazka (0, 0 to lewy górny róg, 1000, 1000 prawy dolny):
{"type": "marks", "on": "task", "items": [{"check": [880, 120]}, {"circle": [412, 220, 530, 265], "note": "zgubiony minus"}]}
Elementy: "circle" (obwódka prostokąta [x0, y0, x1, y1], opcjonalnie "note"), "underline", "highlight", "strike" (prostokąt), "check" i "cross" (punkt), "arrow" ([[x, y], [x, y]], opcjonalnie "note"), "note" z "at". Zaznaczaj tylko to, co wyraźnie widzisz; przy sprawdzaniu odhacz dobre kroki i obwiedź pierwszy błąd.

Zaznaczenia wewnątrz wzorów rób LaTeX-em: \underline{…}, \boxed{…}, \cancel{…}, \underbrace{…}_{…}, \enclose{circle}{…}, \textcolor{red}{…}.
