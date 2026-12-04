# 0053. Obliczenia czatu AI: narzędzie modelu i kontener Pythona bez sieci

- Status: accepted
- Data: 2026-12-04

## Kontekst
R-154: modele czatu (R-145) mylą się w rachunkach, choć dobrze tłumaczą rozumowanie. Model ma
zlecać każdy rachunek narzędziu, które wykonuje kod w Pythonie z SymPy, i brać liczby z wyniku.
Kod pisze model, a treść zadania i pytania pochodzą od dowolnej osoby z linkiem do tablicy, więc
kod trzeba traktować jak wrogi. Obowiązują limity i kredyty (R-146, R-148) oraz cache promptu
(R-148), a serwer działa na homelabie obok kontenerów aplikacji i renderera (ADR 0003, 0029).

## Rozważane opcje
Gdzie wykonywać kod:
- **Osobny kontener z Pythonem i SymPy** (wybrane). Izolację dają mechanizmy Dockera, które już
  znamy z renderera; SymPy ładuje się raz, a każde wykonanie to szybki `fork`. Wada: nowy obraz
  w CI i nowa usługa w `deploy/`.
- Python w WASM wewnątrz serwera Go (wazero i CPython WASI). Jeden plik binarny i piaskownica bez
  dostępu do systemu, ale SymPy ładuje się w nim kilka sekund przy każdym starcie, obraz rośnie
  o kilkadziesiąt MB, a aktualizacja Pythona to ręczna podmiana pliku WASM.
- Wykonywanie kodu u dostawcy modelu. Przez OpenRouter nie ma go jednakowo dla DeepSeek i Claude.
- Sam kalkulator wyrażeń. Bezpieczny, ale za słaby na układy równań, dziedzinę i sprawdzanie.

Jak aplikacja rozmawia z kontenerem:
- **Gniazdo uniksowe na wspólnym wolumenie, kontener z `network_mode: none`** (wybrane). Kod
  modelu nie ma żadnej sieci, nawet do aplikacji w tej samej sieci Dockera.
- HTTP w wewnętrznej sieci Dockera. Prostsze, ale kod modelu mógłby wtedy wołać aplikację.

## Decyzja
- **Kontener `calc`** (katalog `calc/`, obraz `ghcr.io/maciekgangus/inkroom-calc` z tymi samymi
  tagami co aplikacja): Python ze SymPy, użytkownik bez uprawnień, `read_only`, mały `tmpfs` na
  `/tmp`, `cap_drop: ALL`, `no-new-privileges`, limity pamięci i liczby procesów, bez sieci.
  Słucha HTTP na gnieździe `/run/calc/calc.sock` we wspólnym wolumenie.
- **Każde wykonanie w osobnym procesie:** serwer wczytuje SymPy raz, a na każde żądanie robi
  `fork`. Proces potomny ustawia limity (`RLIMIT_AS` 256 MB, `RLIMIT_CPU` 5 s, bez zapisu plików,
  bez nowych procesów), wykonuje kod z gotowym `from sympy import *` i oddaje to, co wypisał
  (najwyżej 4000 znaków), albo ostatni wiersz błędu. Rodzic zabija go po 5 s czasu zegarowego.
- **Narzędzie modelu:** standardowe pole `tools` z API OpenAI, jedna funkcja `calc` z polem
  `code`. Serwer prowadzi pętlę: odpowiedź z wywołaniami narzędzia, wykonanie, wyniki jako
  wiadomości `tool`, kolejna runda. Po 6 wykonaniach na odpowiedź kolejna runda idzie z
  `tool_choice: none`, więc model musi skończyć. Odczyt (R-145) nie dostaje narzędzia.
- **Koszt:** pytanie to dalej jedno wywołanie w limitach liczby pytań (R-146). Każda kolejna
  runda powiększa rezerwację tego samego wywołania o swój najgorszy koszt (kredyty i budżet
  sprawdzane jak przy rezerwacji); gdy się nie mieści, odpowiedź kończy się z informacją, a
  rozliczenie jak dotąd idzie według faktycznego kosztu wszystkich rund.
- **Instrukcja:** część o obliczeniach jest osobnym plikiem `prompts/calc.md`, dołączanym na
  stałe do wspólnej instrukcji, gdy kontener jest skonfigurowany (`CALC_SOCKET`). Początek
  instrukcji zostaje stały dla serwera, więc cache działa jak w R-151.
- **Zapis:** kod i wyniki obliczeń zapisuje się przy odpowiedzi (wątek kasuje się razem z
  tablicą, R-145) i pokazuje pod nią po rozwinięciu „Obliczenia”. Log zapisuje tylko liczbę
  wykonań, czas i rodzaj błędu.

## Konsekwencje
- Nowy job w `.github/workflows/image.yml` buduje obraz `inkroom-calc`; nowa usługa i wolumen w
  `deploy/docker-compose.yml` oraz w lokalnym `docker-compose.yml`. Bez `CALC_SOCKET` czat działa
  jak przed R-154.
- Lokalnie serwer obliczeń da się uruchomić bez Dockera: `uv run --with sympy python calc/server.py`.
- Odpowiedź z obliczeniami trwa dłużej (każda runda to kolejne wywołanie modelu), więc czas na
  całą odpowiedź rośnie z 90 do 180 s.
- Izolacja opiera się na Dockerze i limitach jądra; kod modelu może zużyć do 5 s procesora na
  wykonanie, najwyżej 6 razy na pytanie, a pytania ograniczają limity R-146.
