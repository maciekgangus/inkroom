# Wydawanie nowej wersji aplikacji (obraz i tagi)

Krótko: **merge do `main` niczego nie wdraża.** Tag `vX.Y.Z` buduje obraz, który w ciągu 5 minut ląduje na **stagingu** (`inkroom-staging.lesniakmaciek.dev`). Na **produkcję** idzie dopiero po ręcznej **promocji** (`gh workflow run promote`), w nocy albo od razu (ADR 0014, ADR 0035).

```
merge do main ──► tag vX.Y.Z ──► :latest ──► staging (co 5 min) ──► sprawdzasz
                                                                      │
                     produkcja (4:00 albo od razu) ◄── :stable ◄── promote X.Y.Z
```

Krok po kroku, z komendami na obie VM: `docs/promocja-na-produkcje.md`.

## 1. Wybierz numer

Numeracja `vGŁÓWNA.POBOCZNA.POPRAWKA` (semver):

| Co się zmieniło | Numer | Przykład |
|---|---|---|
| poprawka błędu | zwiększ ostatnią cyfrę | `v0.1.0` → `v0.1.1` |
| nowa funkcja, nic się nie psuje | zwiększ środkową, ostatnią zeruj | `v0.1.1` → `v0.2.0` |
| zmiana niezgodna wstecz, albo uznajesz aplikację za dojrzałą | zwiększ pierwszą | `v0.9.0` → `v1.0.0` |

Ostatnie wydania: `git tag -l 'v*' --sort=-v:refname | head -3`.

## 2. Załóż i wypchnij tag

Na swoim komputerze, na `main`, po zmergowaniu zmian:

```sh
git checkout main && git pull
git tag -a v0.1.1 -m "krótki opis, co się zmieniło"
git push origin v0.1.1
```

Wypychaj **jeden konkretny tag** (`git push origin vX.Y.Z`), nie `git push --tags`, które wysyła wszystkie.

## 3. Co robi GitHub Actions

Tag uruchamia workflow `image` (`.github/workflows/image.yml`): najpierw testy (serwer, klient, skrypty wdrożenia), potem budowa i wysłanie obrazu `ghcr.io/maciekgangus/inkroom`. Obraz dostaje tagi:

| Tag obrazu | Znaczenie | Zmienia się? |
|---|---|---|
| `0.1.1` | dokładnie to wydanie | nie |
| `0.1` | najnowsze `0.1.x` | tak, przesuwa się na każde `0.1.y` |
| `latest` | ostatnie wydanie, **to śledzi staging** | tak, z każdym tagiem |
| `stable` | wydanie dopuszczone na produkcję, **to śledzi produkcja** | tylko przez `promote` |
| `stable-previous` | poprzednie `stable`, do cofnięcia | tylko przez `promote` |
| `sha-1a2b3c4` | konkretny commit | nie |

Zwykły merge do `main` daje tylko `main` i `sha-…`, nigdy `latest` ani `stable`.

Obserwuj budowę: `gh run list --workflow image --limit 3` i `gh run watch`, albo zakładka **Actions** na GitHubie. Awaria po stronie GitHuba (np. "No server is currently available") bywa chwilowa: `gh run rerun <id> --failed`.

Sprawdzenie, że obraz jest w rejestrze (pakiet jest prywatny, więc po `docker login ghcr.io`): `docker manifest inspect ghcr.io/maciekgangus/inkroom:0.1.1`.

## 4. Staging: sprawdź wydanie

- **Staging** (VM `inkroom-staging`, `192.168.0.52`) pobiera `:latest` **co 5 minut**, więc ok. 5 minut po zbudowaniu obrazu wydanie już tam jest. Od razu: na stagingu `sudo systemctl start inkroom-update.service`.
- Adres: `https://inkroom-staging.lesniakmaciek.dev` (za Cloudflare Access, tylko właściciel). Port 8080 słucha tylko na `127.0.0.1` VM, więc z LAN go nie ma.
- **Migracja bazy albo coś, co dotyka danych:** najpierw wgraj na staging świeżą kopię produkcji, potem sprawdź wydanie:
  ```sh
  cd ~/workdir && ./refresh-staging.sh
  ```
  Skrypt kasuje bazę stagingu i wgrywa najnowszą kopię produkcji z R2 kluczem tylko do odczytu. Produkcji nie dotyka. Nagrania lekcji nie są kopiowane.
- Wersja na stagingu: na VM stagingu `curl -s http://127.0.0.1:8080/api/config` (pole `version`, R-099) albo `docker compose images app`.

## 5. Promocja na produkcję

Gdy wydanie działa na stagingu:

```sh
gh workflow run promote -R maciekgangus/inkroom -f version=0.1.1
gh run watch -R maciekgangus/inkroom $(gh run list -R maciekgangus/inkroom --workflow promote --limit 1 --json databaseId -q '.[0].databaseId')
```

Workflow przepina `:stable` (aplikacji, renderera i `calc`) na **dokładnie ten obraz**, który chodził na stagingu (ten sam digest, nic nie jest budowane od nowa). Poprzednie `:stable` zostaje jako `:stable-previous` (obraz promowany pierwszy raz dostaje oba tagi, żeby cofnięcie mogło go pobrać). Wydanie sprzed obrazu renderera lub `calc` zostawia go bez zmian, z ostrzeżeniem w przebiegu.

- **Kiedy produkcja to dostanie:** tej nocy o 4:00 (timer `inkroom-update.timer`, losowe opóźnienie do 10 minut) albo od razu: na VM produkcji `sudo systemctl start inkroom-update.service`.
- **Sprawdzenie:** `journalctl -u inkroom-update.service -n 20 --no-pager` (ma być `updated to … inkroom:stable`) i `docker compose ps`.

Skrypt `update.sh` sam wraca do poprzedniej wersji, gdy nowa nie wstanie w 30 s, i kończy się błędem widocznym w `journalctl`.

## 6. Cofnięcie wersji

Nie kasuj tagów ani obrazów. Najprościej: **promuj poprzednią wersję** (`gh workflow run promote -f version=0.1.0`). Gdy trzeba od razu, na VM produkcji:

```sh
cd ~/workdir
INKROOM_TAG=stable-previous ./update.sh   # jednorazowo, poprzednie :stable
INKROOM_TAG=0.1.0 ./update.sh             # albo konkretna wersja
```

Potem wydaj poprawkę (`v0.1.2`), sprawdź ją na stagingu i promuj. Na stałe przypięta wersja: `INKROOM_TAG=0.1.0` w `.env` produkcji, a powrót to `INKROOM_TAG=stable`.

## 7. Czego to nie dotyczy

- **Zmiany w folderze `deploy/`** (plik compose, `litestream.yml`, skrypty, jednostki systemd) **nie aktualizują się same**, bo na serwerze jest tylko kopia folderu. Po zmianie skopiuj go (plik `.env` jest bezpieczny, bo nie jest w repozytorium) i podnieś usługi:
  ```sh
  git clone --depth 1 https://github.com/maciekgangus/inkroom.git /tmp/inkroom-src
  cp -r /tmp/inkroom-src/deploy/. ~/workdir/ && rm -rf /tmp/inkroom-src
  cd ~/workdir && docker compose up -d
  ```
  Jeśli zmieniły się pliki `inkroom-update.*`, skopiuj je też do `/etc/systemd/system/` i zrób `sudo systemctl daemon-reload`.
- **Zmiana schematu bazy** (nowa migracja) idzie tylko do przodu: starsza wersja aplikacji może jej nie obsłużyć, więc cofnięcie przez `stable-previous` nie cofnie bazy. Przed promocją takiego wydania: `./refresh-staging.sh` i sprawdzenie na stagingu, oraz upewnij się, że kopie w R2 produkcji działają (`docker compose logs litestream | tail`).
- **Zmiany w Cloudflare** (trasa tunelu, klucze) robi się w panelu i w `.env`, nie tagiem.
