# Promocja wydania: staging, potem produkcja

Ściągawka do codziennego wydawania (ADR 0035). Szczegóły tagów i numeracji są w `docs/wydawanie-wersji.md`, a konfiguracja maszyn w `deploy/README.md`, sekcja 13.

## Gdzie co jest

| | Produkcja | Staging |
|---|---|---|
| VM | `inkroom-vm-debian`, `ssh maciek@192.168.0.50` | `inkroom-staging`, `ssh maciek@192.168.0.52` |
| Adres | https://inkroom.lesniakmaciek.dev | https://inkroom-staging.lesniakmaciek.dev (Cloudflare Access, tylko Ty) |
| Obraz | `:stable` (przesuwa go tylko `promote`) | `:latest` (każdy tag) |
| Aktualizacja | o 4:00 | co 5 minut |
| Kopie bazy | `inkroom-backups` | `inkroom-staging-backups` |
| Dane | prawdziwe | kopia produkcji z chwili ostatniego `refresh-staging.sh` |

Folder aplikacji na obu VM to `~/workdir`.

## Cykl wydania

```
tag vX.Y.Z ──► obraz :X.Y.Z i :latest ──► staging (≤ 5 min) ──► sprawdzasz
                                                                   │
            produkcja (4:00 albo od razu) ◄── :stable ◄── promote X.Y.Z
```

### 1. Tag

```sh
git switch main && git pull
git tag -a v0.9.0 -m "co nowego"
git push origin v0.9.0
gh run watch -R maciekgangus/inkroom $(gh run list -R maciekgangus/inkroom --workflow image --limit 1 --json databaseId -q '.[0].databaseId')
```

### 2. Staging: sprawdź

Po zielonym `image` staging ma nową wersję w ciągu 5 minut. Żeby od razu:

```sh
ssh maciek@192.168.0.52 'sudo systemctl start inkroom-update.service; curl -s http://127.0.0.1:8080/api/config'
```

W `version` ma być nowy tag.

**Wydanie z migracją bazy albo zmianą danych:** najpierw świeża kopia produkcji, potem sprawdzanie. Skrypt trwa ok. pół minuty, kasuje bazę stagingu i nie dotyka produkcji (klucz tylko do odczytu):

```sh
ssh maciek@192.168.0.52 'cd ~/workdir && ./refresh-staging.sh'
```

Lista kontrolna na https://inkroom-staging.lesniakmaciek.dev:
- [ ] logowanie i lista tablic,
- [ ] otwarcie dużej tablicy, rysowanie, drugie okno widzi kreski,
- [ ] to, co zmienia wydanie (zgodnie z opisem PR-ów),
- [ ] iPad, jeśli wydanie dotyka tablicy lub dotyku,
- [ ] logi bez błędów: `ssh maciek@192.168.0.52 'cd ~/workdir && docker compose logs --since 15m app | grep -E "ERROR|panic"'`.

Coś nie działa? **Nie promuj.** Popraw, wydaj `vX.Y.Z+1` i sprawdź jeszcze raz. Produkcja przez cały ten czas stoi na poprzednim `:stable`.

### 3. Promocja

```sh
gh workflow run promote -R maciekgangus/inkroom -f version=0.9.0
gh run watch -R maciekgangus/inkroom $(gh run list -R maciekgangus/inkroom --workflow promote --limit 1 --json databaseId -q '.[0].databaseId')
```

Workflow przepina `:stable` na ten sam obraz (ten sam digest), który chodził na stagingu, a poprzedni zapisuje jako `:stable-previous`. W podsumowaniu przebiegu jest tabela „Było / Jest”.

### 4. Produkcja

Sama pobierze obraz o 4:00. Od razu (aplikacja restartuje się na kilka sekund, więc nie w trakcie lekcji):

```sh
ssh maciek@192.168.0.50 'sudo systemctl start inkroom-update.service; journalctl -u inkroom-update.service -n 3 --no-pager; curl -s http://127.0.0.1:8080/api/config'
```

Ma być `updated to ghcr.io/maciekgangus/inkroom:stable` i nowa wersja w `version`. Gdy nowy obraz nie wstanie w 30 s, `update.sh` sam wraca do poprzedniego i kończy się błędem.

## Cofnięcie

- **Normalnie:** promuj poprzednią wersję, `gh workflow run promote -R maciekgangus/inkroom -f version=0.8.5`, potem krok 4.
- **Natychmiast, bez GitHuba:** `ssh maciek@192.168.0.50 'cd ~/workdir && INKROOM_TAG=stable-previous ./update.sh'`. Następna nocna aktualizacja wróci do `:stable`, więc przed nią przesuń `:stable` (`promote`) na dobrą wersję.
- **Migracja:** cofnięcie obrazu nie cofa bazy. Stara wersja na nowym schemacie może nie działać. Dlatego wydania z migracją zawsze sprawdzaj po `refresh-staging.sh`.

## Jednorazowo: przełączenie produkcji na `:stable`

Stan na 29.11.2026: produkcja ma w `~/workdir/.env` przypięte `INKROOM_TAG=0.8.3`, a staging chodzi na `0.8.5`. Kolejność ma znaczenie, bo `:stable` musi istnieć, zanim produkcja zacznie go śledzić:

1. Merge PR #153 (workflow `promote` musi być na `main`).
2. `gh workflow run promote -R maciekgangus/inkroom -f version=0.8.3`, czyli dokładnie to, co dziś działa na produkcji. Albo od razu `0.8.5`, jeśli sprawdziłeś ją na stagingu.
3. Na produkcji w `~/workdir/.env` zamień `INKROOM_TAG=0.8.3` na `INKROOM_TAG=stable` i uruchom krok 4. Przy `0.8.3` obraz jest ten sam, więc to tylko restart kontenera na nowym tagu.

Później, osobno: folder `deploy/` na produkcji jest z 20–24.11 (`cloudflared:latest`, bez blokady z `refresh-staging.sh`). Skopiuj nowy według `docs/wydawanie-wersji.md`, sekcja 7. `.env` zostaje.

## Agent logów na stagingu

Dopiero po merge i wdrożeniu `homelab-setup#7` (filtr `env!="staging"` w alertach), bo inaczej staging wyśle alerty na Telegram:

```sh
ssh maciek@192.168.0.52
cp -r ~/workdir/agent ~/inkroom-agent && cd ~/inkroom-agent
cp env.template .env    # LOKI_URL i PROMETHEUS_URL jak na produkcji, INKROOM_ENV=staging
docker compose up -d
```

## Gdy coś nie działa

| Objaw | Co sprawdzić |
|---|---|
| Staging nie ma nowej wersji | `gh run list --workflow image` (czy obraz się zbudował), `journalctl -u inkroom-update.service -n 20` na stagingu |
| `promote` kończy się „brak obrazu” | tag `vX.Y.Z` się nie zbudował albo wersja ma literówkę (bez `v`) |
| Produkcja „already up to date” po promocji | `docker compose config --images` na produkcji: czy `.env` ma `INKROOM_TAG=stable` |
| `refresh-staging.sh` odmawia | wypisuje powód: brak `INKROOM_ENV=staging`, brak kluczy `PROD_R2_*` albo bucket stagingu jest bucketem produkcji |
| Staging w trakcie odświeżania pomija aktualizację | to celowe (`skipping` w `journalctl`); timer spróbuje za 5 minut |
