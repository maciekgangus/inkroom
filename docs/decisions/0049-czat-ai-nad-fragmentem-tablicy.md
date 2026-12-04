# 0049. Czat AI nad zaznaczonym fragmentem tablicy

- Status: proposed
- Data: 2026-12-04

## Kontekst
Na lekcji prowadzący wkleja zrzuty zadań maturalnych i rozwiązuje je odręcznie z uczniem. Chcemy
bota, któremu pokazuje się fragment tablicy i który naprowadza, sprawdza albo rozwiązuje (R-145).
Z bota korzysta każdy na tablicy, także gość z linkiem, więc koszt musi być twardo ograniczony
(R-146). Odczyt obrazka bywa błędny, dlatego człowiek widzi i poprawia odczytaną treść, zanim bot
zacznie nad nią pracować. Zastępuje to pomysł własnego OCR i klejenia tablicy na wynajętym GPU
(PR #143).

## Rozważane opcje
1. *Własny potok: segmentacja, Uni-MuMER na wynajętym GPU, model klejący.* Pełna kontrola i dane na
   naszej maszynie, ale dużo pracy, stały koszt GPU i niepewna jakość.
2. *Hostowane API modelu wizyjnego, jedno wywołanie „obrazek → odpowiedź”.* Najprostsze, ale błąd
   odczytu przechodzi niezauważony do rozwiązania.
3. *Hostowane API w dwóch krokach z poprawką człowieka:* najpierw odczyt do edytora, potem czat nad
   zatwierdzoną treścią.

## Decyzja
Opcja 3, z API Claude. Model na start: `claude-haiku-5-5`, zmienny ustawieniem serwera
(`AI_MODEL`). Przed uznaniem R-145 za gotowe porównujemy go z `claude-sonnet-5-5` na 20–30
prawdziwych zadaniach ze znanymi odpowiedziami (odczyt i poprawność rozwiązania).

Przepływ:
```
zaznaczenie na tablicy → „Zapytaj AI” → klient rysuje zaznaczenie do PNG
krok 1: POST odczytu → model zwraca JSON: treść zadania, dane, szukane, rozwiązanie z tablicy,
        miejsca niepewne (tekst w Markdown z LaTeX-em)
        → edytor LaTeX z podglądem na żywo; człowiek poprawia i zatwierdza
krok 2: czat nad zatwierdzoną treścią i obrazkiem; tryb wybierany przyciskiem; odpowiedź
        strumieniowana do wszystkich na tablicy
```

- **Tryby to gotowe instrukcje po stronie serwera:** „Naprowadź” (jedna wskazówka, bez wyniku),
  „Następny krok”, „Sprawdź rozwiązanie” (co dobrze, pierwszy błąd i dlaczego), „Rozwiąż”
  (pełne rozwiązanie krok po kroku), „Notatka z tematu”. Klient wysyła identyfikator trybu, nie
  treść instrukcji. Można też dopisać własne pytanie.
- **Bezpieczeństwo treści:** zawartość obrazka i wiadomości użytkowników to dane, nie polecenia dla
  modelu. Model nie dostaje żadnych narzędzi.
- **Klucz** tylko na serwerze (`ANTHROPIC_API_KEY` w `.env`); bez klucza funkcja jest wyłączona
  i przycisków nie ma. Klient: oficjalne SDK Go (`anthropic-sdk-go`).
- **Czat jest wspólny dla tablicy**, zapisany w SQLite i kasowany razem z tablicą. Każde zadanie to
  osobny wątek, żeby historia (i koszt) nie rosła bez końca.
- **Skład wzorów:** KaTeX bez sieci i z `trust: false`, wczytywany leniwie dopiero przy otwarciu
  edytora lub czatu (priorytet: szybkie wczytanie na tabletach). Ta sama biblioteka posłuży R-103.
- **Limity** egzekwuje serwer przed wywołaniem API i liczy zużycie tokenów z odpowiedzi (R-146).

## Konsekwencje
- Zbędne stają się `ai/segmentsvc` i plan GPU; PR #143 do zamknięcia, katalog do usunięcia osobnym
  PR-em.
- Zrzuty i pismo z zaznaczenia trafiają do Anthropic. Trzeba to opisać w `/privacy` (R-096)
  i pokazać krótką informację przy pierwszym użyciu.
- Koszt zależy od użycia; górną granicę wyznacza miesięczny budżet w serwerze, a drugim
  zabezpieczeniem jest limit wydatków ustawiony w konsoli Anthropic.
- Nowa zależność w kliencie (KaTeX) i w serwerze (SDK).
