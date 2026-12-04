# 0052. Tło zadania: pole na elemencie i osobna warstwa kart

- Status: accepted
- Data: 2026-12-04

## Kontekst
R-152: zadanie (R-150) może mieć tło, czyli kartę w wybranym kolorze i wzorze pod wszystkimi
elementami tablicy. Zadanie nie ma własnego rekordu, tylko pola na elementach (ADR 0051). Karta
rośnie i przesuwa się z zadaniem, także w trakcie przeciągania, a pisanie nie może przez nią zwolnić.

## Rozważane opcje
Gdzie zapisać wygląd:
1. *Pole na każdym elemencie zadania.* Jedzie z elementem; serwer, baza i protokół bez zmian.
2. *Karta jako osobny element.* Trzeba by pilnować kart bez zadania, wyłączyć je z gumki
   i zaznaczania i nadać im geometrię, którą i tak wyznaczają elementy.

Gdzie rysować:
1. *Na warstwie tablicy, pod elementami.* Każda zmiana rozmiaru karty i każdy krok przeciągania
   wymagałby namalowania całej tablicy od nowa (R-043).
2. *Warstwa HTML ze stylami CSS.* Osobna implementacja wzorów obok tej dla miniatur i wideo oraz
   ryzyko rozjechania się z płótnem przy przesuwaniu.
3. *Osobne płótno między siatką a tablicą.* Kilka kształtów malowanych od nowa, ten sam kod co
   w miniaturach i wideo.

## Decyzja
Pole na elemencie i osobne płótno.
- `card?: string` jako `kolor.wzór` na elementach zadania. Kartę zadania wyznacza jego pierwszy
  element w kolejności rysowania, więc rozbieżność po jednoczesnej edycji albo cofnięciu daje ten
  sam obraz u wszystkich. Element dołączający przejmuje kartę, wyjęty ją traci.
- Wzór liczy się od rogu pierwszego elementu, żeby linie nie uciekały spod pisma, gdy karta rośnie
  w górę lub w lewo, i szły z zadaniem przy przesuwaniu.
- `canvas#cards` wielkości ekranu, malowane przy ruchu widoku, zmianie tablicy i każdym kroku
  przeciągania, nie przy samym pisaniu. Bez karty w widoku ma rozmiar 0.
- Miniatury, obraz dla AI, minimapa, odtwarzacz i wideo malują karty tą samą funkcją
  (`board/card.ts`) przed elementami.

## Konsekwencje
- Zmiana tła to `update` wszystkich elementów zadania, jeden krok cofania.
- Przeciągana karta zostaje pod nieruchomymi elementami tablicy, także tymi, nad które najedzie.
- Dołączanie przy pisaniu potrzebuje listy zadań, liczonej raz na zmianę tablicy (zmienia zapis
  ADR 0051 o pytaniu samego indeksu przestrzennego).
- Na ekranie z kartą w widoku jest o jedno płótno więcej (pamięć iPada, R-077).
