# 0051. Zadania na tablicy jako pole elementu

- Status: accepted
- Data: 2026-12-04

## Kontekst
R-150: elementy tablicy mają się dać grupować w zadania (polecenie i obliczenia), a później czat AI
(R-153) ma wiedzieć, co należy do którego zadania. Serwer traktuje element jako nieprzezroczysty
JSON, z którego czyta tylko `id` (ADR 0004, 0006), a cofanie, synchronizacja, zapis, kopia tablicy
i oś zdarzeń nagrania działają na elementach.

## Rozważane opcje
1. *Osobna tabela zadań i nowe wiadomości protokołu.* Daje nazwy i puste zadania, ale wymaga
   migracji, nowych operacji, własnego cofania i obsługi w nagraniach i kopiowaniu tablic.
2. *Ramka zadania jako element, przynależność z geometrii.* Bez oznaczania, ale przesunięcie ramki
   albo nachodzące zadania po cichu zmieniają przynależność.
3. *Pole na elemencie.* Przynależność jest jawna i jedzie z elementem.

## Decyzja
Opcja 3.
- `task?: string`: identyfikator zadania, zaczynający się od czasu utworzenia (milisekundy w base36
  stałej długości) z losową końcówką. Zadanie istnieje, dopóki ma choć jeden element; numer to jego
  miejsce wśród posortowanych identyfikatorów i nie jest nigdzie zapisany.
- `prompt?: true`: element jest częścią polecenia.
- Tworzenie, dodawanie, wyjmowanie i rozgrupowanie to zwykłe `update` wielu elementów naraz
  (`Board.updateMany`), czyli jeden krok cofania.
- Dołączanie przy pisaniu rozstrzyga klient autora przed wysłaniem `add`, pytając indeks
  przestrzenny o elementy w pobliżu punktu startu (priorytet 1: bez czekania i bez pełnego
  przeglądania tablicy).

## Konsekwencje
- Serwer, baza i protokół bez zmian; stare tablice to po prostu same elementy niezgrupowane.
- Schowek (R-035) odrzuca nieznane pola, więc musi przenosić `task` i `prompt` i nadawać nowy
  identyfikator zadania przy wklejaniu całości.
- Nazwy zadań wymagałyby później osobnego miejsca na dane zadania.
- Numer zadania może się zmienić po usunięciu wcześniejszego; czat AI (R-153) przypina wątek do
  identyfikatora, nie do numeru.
- Jednoczesna zmiana elementu i jego przynależności: wygrywa ostatnia operacja (ADR 0004).
- Czat AI dla R-153 nie potrzebuje czytać tablicy na serwerze: klient rysuje elementy zadania.
