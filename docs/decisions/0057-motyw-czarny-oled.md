# 0057. Motyw czarny (OLED) jako wariant ciemnego

- Status: accepted
- Data: 2026-12-05

## Kontekst
R-160: trzeci wybór motywu na ekrany OLED, z czarnym tłem i przygaszeniem mocnych bieli (strony PDF, obrazy, miniatury, zrzuty w czacie). Tryb ciemny (ADR 0010) zostaje bez zmian.

## Rozważane opcje
Motyw:
1. **Zastąpić ciemny czarnym.** Mniej kodu, ale każdy w trybie ciemnym dostałby nowy wygląd.
2. **Trzecia wartość `data-theme="black"`.** Każde miejsce, które pyta o tryb ciemny (tusz, logo, arkusze, CSS), trzeba by uczyć nowej wartości.
3. **Wariant ciemnego: `data-theme="dark"` i dodatkowo `data-black`.** Wybrane.

Przygaszenie obrazów na tablicy:
1. **`ctx.filter`.** Brak w Safari na iPadzie.
2. **`globalAlpha` przy rysowaniu obrazu.** Prześwitywałoby to, co leży pod obrazem.
3. **Półprzezroczysta czarna zasłona (15%) na prostokącie obrazu, zaraz po jego narysowaniu.** Wybrane.

## Decyzja
- `currentTheme()` zwraca dla czarnego `dark`; `currentLook()` rozróżnia `light`, `dark` i `black`. Wybór `black` w `localStorage`, ustawienie systemu go nie włącza.
- Kolory interfejsu to nadpisanie zmiennych CSS w `:root[data-theme="dark"][data-black]`. Kolory rysowane na płótnie bez CSS (arkusz układu współrzędnych i 3D) są w kodzie.
- Przycisk motywu otwiera listę trzech pozycji (zamiast przełączać jasny i ciemny jednym naciśnięciem).
- Miniatury tablic: pełne odwrócenie i `brightness(0.85)`. Zrzuty w czacie i mała mapa: `brightness(0.85)`.

## Konsekwencje
- Zmiana motywu z jasnego lub ciemnego kosztuje jedno dotknięcie więcej.
- Jasny tusz na przygaszonej stronie ma mniejszy kontrast (fiolet około 2,0:1 zamiast 2,8:1); czarny druk strony zostaje czytelny.
- Pod przezroczystymi częściami obrazu zasłona przyciemnia o 15% także to, co leży niżej.
- Na małej mapie przygaszane jest wszystko, także narysowane elementy. Eksport i odtwarzanie wideo nie są przygaszane.
