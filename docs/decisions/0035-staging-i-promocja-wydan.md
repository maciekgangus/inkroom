# 0035. Staging i promocja wydań na produkcję

- Status: accepted
- Data: 2026-11-29

## Kontekst
Według ADR 0014 tag `vX.Y.Z` buduje obraz `:latest`, który produkcja pobiera sama tej samej nocy o 4:00. Między „zrobiłem tag” a „uczniowie tego używają” nie ma żadnego kroku, na którym można wydanie obejrzeć. Lokalny test (`server.sh`, `docs/testowanie-lokalne.md`) sprawdza kod, ale nie sprawdza trzech rzeczy:
- samego wdrożenia (`deploy/`, `update.sh`, tunel),
- migracji na prawdziwej bazie,
- obrazu dokładnie takiego, jaki pobierze serwer.

Migracje idą tylko do przodu, więc zepsutego wydania z migracją nie da się cofnąć zmianą tagu (`docs/wydawanie-wersji.md`, sekcja 7).

Zasoby: VM produkcji i sandbox stoją na `pve-01` (i5-8500T, 6 rdzeni, 31 GB RAM). Jest tam ok. 280 GB wolnego dysku, ale RAM jest w całości przydzielony. Drugi node, `pve-02`, jest bezczynny, ale 28.11 sam się wyłączał z powodu zasilania.

## Rozważane opcje

**Gdzie ma działać staging:**
1. **Drugi projekt compose na VM produkcji.** Najtaniej, bo VM ma 8 GB, a używa ok. 1,7 GB. Ale staging dzieli z produkcją Dockera, CPU i dysk: rozpędzony renderer albo pełny dysk stagingu uderzają w produkcję.
2. **Osobna VM na `pve-01`.** Pełna izolacja i ten sam `deploy/` co produkcja. Kosztuje 2 vCPU i 4 GB RAM, które w razie potrzeby odda sandbox (ballooning). **Wybrane.**
3. **Osobna VM na `pve-02`.** Odciąża `pve-01`, ale node jest dziś zawodny (zasilanie) i ma tę samą kartę sieciową `e1000e`. Można tam przenieść staging, gdy `pve-02` zostanie naprawiony.

**Jak wydanie przechodzi ze stagingu na produkcję:**
1. **Ręczne przypięcie wersji w `.env` produkcji.** Bez zmian w CI, ale produkcja traci samoczynne aktualizacje, a o kroku łatwo zapomnieć.
2. **Tagi `-rc`:** `vX.Y.Z-rc.N` trafia tylko na staging, finalny `vX.Y.Z` na produkcję. Wada: finalny tag buduje obraz od nowa, więc produkcja nie dostaje bajt w bajt tego, co sprawdzono.
3. **Przesuwany tag `:stable` i ręcznie uruchamiany workflow `promote`.** Staging śledzi `:latest`, produkcja `:stable`, a `promote` przepina `:stable` na digest sprawdzonego wydania, bez budowania. **Wybrane.**

**Jakie dane ma staging:**
1. **Pusta baza.** Migracji nie sprawdzisz na prawdziwych danych.
2. **Zanonimizowana kopia.** Najlepsza dla prywatności, ale skrypt anonimizacji trzeba utrzymywać przy każdej zmianie schematu.
3. **Kopia produkcji na żądanie.** `refresh-staging.sh` wgrywa najnowszą kopię z R2 produkcji kluczem tylko do odczytu. **Wybrane.**

## Decyzja
- **VM `inkroom-staging`** (`192.168.0.52`, 2 vCPU, 4 GB z minimum 2 GB, 30 GB) na `pve-01`, zakładana przez Terraform w repo `homelab-setup`. Działa na tym samym folderze `deploy/` co produkcja, z różnicami tylko w `.env` i w jednym pliku override timera (`deploy/staging/inkroom-update-staging.conf`): pobiera `:latest` **co 5 minut**.
- **Obrazy:** tag `vX.Y.Z` daje jak dotąd `:X.Y.Z`, `:X.Y` i `:latest`, ale `:latest` śledzi teraz **staging**. Produkcja śledzi **`:stable`** (`INKROOM_TAG=stable` w jej `.env`). `.github/workflows/promote.yml`, uruchamiany ręcznie z wersją, przepina `:stable` aplikacji, renderera i `calc` (R-154) na digest `:X.Y.Z` (`docker buildx imagetools create`). Poprzednie `:stable` zapisuje jako `:stable-previous`, żeby dało się cofnąć wersję jednym `INKROOM_TAG=stable-previous ./update.sh`.
- **Dane:** `deploy/refresh-staging.sh` działa tylko tam, gdzie w `.env` jest `INKROOM_ENV=staging`, i odmawia, gdy bucket stagingu jest bucketem produkcji. Kasuje bazę stagingu i odtwarza najnowszą kopię produkcji (`litestream restore`) kluczem `PROD_R2_*` z uprawnieniem tylko do odczytu. Staging ma **własne** buckety na kopie bazy i nagrania, bo z bucketem produkcji jego Litestream nadpisałby kopie produkcji. Nagrania produkcji nie są kopiowane.
- **Dostęp:** staging ma własny tunel Cloudflare (`inkroom-staging.lesniakmaciek.dev`) **za Cloudflare Access**, tylko dla właściciela, bo ma prawdziwe dane z produkcji. Turnstile i Google OAuth dostają hostname stagingu. Adres ma jeden poziom subdomeny (`inkroom-staging`, a nie `staging.inkroom`), bo darmowy certyfikat Universal SSL obejmuje tylko `*.lesniakmaciek.dev`. Głębsza subdomena wymagałaby płatnego Advanced Certificate Manager.
- **Monitoring:** agent (`deploy/agent/`) dokleja do wszystkiego etykietę `env` z `INKROOM_ENV`: domyślnie `prod`, na stagingu `staging`. Alerty stosu (repo `homelab-setup`, `monitoring/`) pomijają `env="staging"`, więc staging nie wysyła alertów na Telegram. Na dashboardzie jest widoczny.
- **Renderer na stagingu domyślnie wyłączony** (zajmuje 2 rdzenie i 3 GB). Włącza się go tylko do sprawdzenia wydania, które go dotyczy.

## Konsekwencje
- Wydanie to dwa kroki zamiast jednego: tag, czyli staging, a potem `promote`, czyli produkcja. Zapomniana promocja oznacza tylko, że produkcja zostaje na poprzedniej wersji, nic się nie psuje.
- Produkcja dostaje dokładnie ten obraz, który chodził na stagingu (ten sam digest), a nie obraz zbudowany od nowa z tego samego commitu.
- **Prywatność (R-096):** prawdziwe dane uczniów są na drugiej maszynie. Zostają w tym samym homelabie, za Access, a staging nie ma publicznego adresu. Jeśli staging miałby kiedyś wyjść poza homelab, trzeba przejść na zanonimizowaną kopię (opcja 2).
- **Przełączenie produkcji na `:stable` wymaga kolejności** (`deploy/README.md`, sekcja 13): najpierw pierwszy `promote` z wersją, która dziś działa na produkcji, dopiero potem `INKROOM_TAG=stable` w `.env` produkcji. Do tego czasu produkcja śledzi `:latest`, jak w ADR 0014.
- `pve-01` ma teraz w pełni przydzielony RAM: sandbox oddaje pamięć do 16 GB, gdy host jej potrzebuje. Kolejna VM wymaga przeniesienia czegoś na `pve-02` albo dokupienia RAM-u.
- ADR 0014 zostaje w mocy poza jednym punktem: „serwer śledzi `:latest`” zastępuje „staging śledzi `:latest`, produkcja `:stable`”.
