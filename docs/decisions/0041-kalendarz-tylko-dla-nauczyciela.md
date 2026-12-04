# 0041. Kalendarz tylko dla nauczyciela

- Status: accepted
- Data: 2026-12-02

## Kontekst
ADR 0025 przyjął jedno konto bez ról w kalendarzu: prowadzącym był ten, kto tworzy zajęcie. Później doszła rola „Nauczyciel” (R-130), na razie tylko do nagrywania. Kalendarz ma tymczasowego klienta i nie powinien być widoczny dla pozostałych kont (R-135).

## Rozważane opcje
- Ukryć tylko ikonę w panelu: mało kodu, ale kalendarz dalej działa pod adresem i przez API.
- Zablokować ikonę, stronę i API na podstawie istniejącej roli: jedna dodatkowa kontrola na serwerze, bez migracji.
- Uczeń czyta swoje zajęcia, nauczyciel zmienia: więcej reguł, a użytkownik chce kalendarza tylko dla nauczyciela.

## Decyzja
Blokujemy całość rolą `teacher`. Wszystkie trasy API kalendarza przechodzą przez `teachersOnly` w `lessons.go`; panel i trasa `/calendar` sprawdzają `teacher` z `/api/me`. Rozróżnienie prowadzący/uczeń w obrębie jednego zajęcia (ADR 0025) zostaje.

## Konsekwencje
Uczniowie bez roli nie widzą swoich zajęć ani nie proszą o zmianę terminu, dopóki nie zmienimy R-135. Dane w bazie zostają. Po wdrożeniu kalendarz mają tylko konta, którym rolę nadano w panelu administratora.
