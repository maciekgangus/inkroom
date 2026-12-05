# 0059. Dopiski na obiekcie wyliczane z położenia przy zaznaczaniu

- Status: accepted
- Data: 2026-12-05

## Kontekst
R-163: ręczne dopiski mają iść razem ze zdjęciem, stroną PDF lub figurą, na której powstały.

## Rozważane opcje
1. **Trwałe przypięcie** (pole `parent` w elemencie, ustawiane przy rysowaniu): przewidywalne, ale zmienia model elementu i synchronizację, nie obejmuje tego, co już jest na tablicach, i wymaga sposobu na odpinanie.
2. **Wyliczanie przy zaznaczaniu** z położenia i kolejności warstw: bez zmian w danych i serwerze, działa na starych tablicach; wsunięcie obiektu pod nowsze pismo sprawia, że pismo zaczyna do niego należeć.

## Decyzja
Opcja 2. `web/src/board/annotations.ts` zwraca elementy leżące warstwą wyżej, których ramka mieści się w obiekcie w ponad połowie (rekurencyjnie, kandydaci z indeksu przestrzennego). `Controller` zaznacza je razem z obiektem i pamięta, które przyszły „przy okazji”: zmiana stylu je pomija, a „Tylko obiekt” i Alt je puszczają.

## Konsekwencje
- Zaznaczenie obiektu z dopiskami to zaznaczenie wielu elementów, więc ma wspólną ramkę. Uchwyty wierzchołków i regulacji figury (R-047, R-041) są dostępne po „Tylko obiekt” lub Alt + kliknięciu.
- Duża strona z setkami kresek świeci przy zaznaczeniu cała, jak przy zaznaczeniu ramką (koszt znany z R-060).
