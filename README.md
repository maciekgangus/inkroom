<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/svg/logo-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="brand/svg/logo-light.svg">
  <img alt="Inkroom" src="brand/svg/logo-light.svg" height="58">
</picture>

### Współdzielona tablica matematyczno-fizyczna i kalendarz zajęć do korepetycji online

**Szybka, spokojna przestrzeń do nauki 1-na-1 w czasie rzeczywistym — zaprojektowana dla komputera PC oraz iPada z Apple Pencil.**

[![CI i obraz GHCR](https://github.com/maciekgangus/inkroom/actions/workflows/image.yml/badge.svg)](https://github.com/maciekgangus/inkroom/actions/workflows/image.yml)
[![Promocja wydania](https://github.com/maciekgangus/inkroom/actions/workflows/promote.yml/badge.svg)](https://github.com/maciekgangus/inkroom/actions/workflows/promote.yml)
[![Najnowsza wersja](https://img.shields.io/github/v/tag/maciekgangus/inkroom?sort=semver&label=wersja&color=5b5bf0&logo=git&logoColor=white)](https://github.com/maciekgangus/inkroom/tags)
[![Ostatni commit](https://img.shields.io/github/last-commit/maciekgangus/inkroom?label=ostatni%20commit&color=3b36e0&logo=github)](https://github.com/maciekgangus/inkroom/commits/main)
[![Skan bezpieczeństwa Trivy](https://img.shields.io/badge/Trivy-CRITICAL%2FHIGH-0f1117?logo=aquasecurity&logoColor=00ffe4)](.github/workflows/image.yml)
[![Produkcja](https://img.shields.io/badge/live-inkroom.lesniakmaciek.dev-5b5bf0?logo=cloudflare&logoColor=white)](https://inkroom.lesniakmaciek.dev)

![Go 1.26](https://img.shields.io/badge/Go-1.26-00ADD8?logo=go&logoColor=white)
![TypeScript 7](https://img.shields.io/badge/TypeScript-7.0-3178C6?logo=typescript&logoColor=white)
![Preact 11](https://img.shields.io/badge/Preact-11-673AB8?logo=preact&logoColor=white)
![Vite 8](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)
![SQLite WAL](https://img.shields.io/badge/SQLite-CGO--free%20%C2%B7%20Litestream-003B57?logo=sqlite&logoColor=white)
![Playwright](https://img.shields.io/badge/Playwright-Chromium%20%2B%20WebKit-2EAD33?logo=playwright&logoColor=white)
![Docker Distroless](https://img.shields.io/badge/Docker-distroless%20%C2%B7%20GHCR-2496ED?logo=docker&logoColor=white)
![iPadOS + Apple Pencil](https://img.shields.io/badge/iPadOS-Apple%20Pencil-0f1117?logo=apple&logoColor=white)

[**Możliwości**](#dlaczego-inkroom) · [**Galeria ekranów**](#galeria-ekranow) · [**Szybki start**](#szybki-start) · [**Architektura**](#architektura) · [**Skróty klawiszowe**](#skroty-klawiszowe) · [**Wydania**](#cykl-wydan) · [**Dokumentacja**](#dokumentacja)

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/02-hero-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/01-hero-light.png">
  <img alt="Inkroom — wspólna lekcja matematyki i stereometrii na żywo" src="docs/readme/01-hero-light.png" width="100%">
</picture>

<sub><em>Tablica dostosowuje się automatycznie do jasnego i ciemnego motywu systemu („The Quiet Desk”) — kreska pojawia się natychmiast lokalnie i na żywo u drugiej osoby wraz z nazwanymi kursorami uczestników.</em></sub>

</div>

---

<a id="dlaczego-inkroom"></a>

## ✨ Dlaczego Inkroom?

**Inkroom** powstał jako własny, lekki i szybki zamiennik płatnych tablic pokroju IDROO — połączony w jednej aplikacji z kalendarzem zajęć, nagrywaniem lekcji i organizacją materiałów dla korepetytora i uczniów.

- **Zero opóźnień pod rysikiem** — trójwarstwowy silnik płótna (`#bg` ze wzorem tła bez przemalowań przy przesuwaniu, `#board` z zapasem poza ekranem i `#live` dla aktywnych kresek oraz kursorów), kafelkowy indeks przestrzenny `1024 × 1024`, porcjowane migawki WebSocket (`?chunks=1`) oraz punkty spakowane w `Float32Array` zapewniają płynne 60 kl./s nawet na tablicach z dziesiątkami tysięcy elementów.
- **Zaprojektowany pod iPada i Apple Pencil** — pełna obsługa nacisku rysika, odrzucanie opartej dłoni (*palm rejection*), przesuwanie widoku jednym palcem, własny kursor narzędzia pod końcówką rysika na tabletach oraz automatyczny **pionowy pasek narzędzi** przy lewej krawędzi w orientacji portretowej.
- **Prawdziwy warsztat matematyczno-fizyczny** — interaktywne arkusze **układu współrzędnych 2D** (skala liczbowa i łukowa `π`, 11 rodzin funkcji ze współczynnikami na żywo) oraz **Przestrzeni 3D** (13 brył, krawędzie ukryte liczone przy obrocie, przekroje płaszczyzną, kąty nachylenia i dwuścienne, edycja brył pochyłych i gotowe zadania maturalne).
- **Stałe tablice pod jednym linkiem** — każda tablica zapisuje się automatycznie w SQLite. Uczeń wchodzi przez stały link jako gość (podając samo imię) albo ze swojego konta, a na kolejnej lekcji oboje wracacie dokładnie w to samo miejsce.
- **Jedna aplikacja, jedno konto, jedna baza** — serwer w Go bez CGO (`distroless`), klient w TypeScript + Preact, kalendarz zajęć z powiadomieniami e-mail (`.ics`) i subskrypcją `webcal://`, nagrania dźwięku i osi zdarzeń tablicy do S3/Cloudflare R2 z odtwarzaczem na stronie i renderowaniem wideo MP4 w tle.

---

<a id="galeria-ekranow"></a>

## 📸 Galeria ekranów

### 1. Jasne i nocne biurko (*The Quiet Desk*)

Wzornictwo aplikacji ([DESIGN.md](DESIGN.md)) opiera się na zasadzie **jednego atramentu** (`#5b5bf0` *Nib Indigo* oznacza wyłącznie aktywne narzędzie lub zaznaczenie). W trybie nocnym domyślny czarny tusz zamienia się w jasny fiolet ze stalówki logo (`#8f8fff`), a biały w czarny — dzięki czemu ta sama tablica pozostaje czytelna w obu motywach, również na białych stronach wczytanego arkusza PDF.

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/readme/01-hero-light.png" alt="Tablica Inkroom w motywie jasnym" width="100%">
      <br><sub><b>Motyw jasny</b> — chłodny papier w kratkę klastrową 2×2, wykresy 2D, bryła 3D i kursory uczniów</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/readme/02-hero-dark.png" alt="Tablica Inkroom w motywie ciemnym" width="100%">
      <br><sub><b>Motyw ciemny (Night Desk)</b> — automatyczna zamiana czarnego tuszu na <code>#8f8fff</code> bez odwracania kolorów</sub>
    </td>
  </tr>
</table>

---

### 2. Układ współrzędnych 2D, miara łukowa `π` i wykresy funkcji na żywo

Narzędzie **Układ współrzędnych** (`U`) kładzie na tablicy nieprzezroczysty arkusz papieru w kratkę z osiami `x` oraz `y` (skala `1, 2, 3…`, ułamki `π` lub bez opisów). Dwuklik włącza **tryb wykresu** (przesuwanie i przybliżanie układu wokół kursora bez ruszania arkusza), a panel boczny rysuje na żywo u wszystkich uczestników krzywe: liniową, kwadratową (także kanoniczną), sześcienną, wartość bezwzględną, wykładniczą, logarytmiczną, pierwiastkową, homograficzną oraz `sin`, `cos` i `tg` z rozcięciem w asymptotach.

<div align="center">
  <img src="docs/readme/03-plane-functions.png" alt="Układ współrzędnych z osią w radianach i edytorem funkcji" width="100%">
  <br><sub><b>Trygonometria w radianach</b> — oś OX z podziałką <code>π/6, π/4, π/3, π/2, π…</code> oraz edycja współczynników funkcji suwakami i z klawiatury</sub>
</div>

---

### 3. Stereometria 3D — bryły, przekroje płaszczyzną i konstrukcje maturalne

Obiekt **Przestrzeń 3D** (`B`) pozwala obracać 13 rodzajów brył (wielościany, graniastosłupy, ostrosłupy, bryły ścięte, walec, stożek, kulę) ze wspólnym widokiem dla wszystkich na tablicy, płynnymi rzutami **Przód / Bok / Góra / 3/4**, rzutem równoległym lub perspektywicznym oraz przeliczaniem krawędzi niewidocznych na żywo.

W trybie **Konstrukcje** rysik przyciąga punkty do wierzchołków, środków krawędzi (`1/2`, `1/3`, `1/4`…) i ścian, buduje dokładne odcinki 3D, łuki kątów nachylenia i dwuściennych oraz wielokątne **przekroje bryły płaszczyzną**, a lista **Gotowe zadania** jednym kliknięciem wstawia klasyczne rysunki maturalne. Tryb **Kształt** pozwala dodatkowo zmieniać wymiary uchwytami na bryle i tworzyć bryły pochyłe.

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/readme/04-space-3d-light.png" alt="Stereometria 3D w motywie jasnym — przekrój sześciokątny sześcianu i stożek" width="100%">
      <br><sub><b>Tryb konstrukcji 3D (jasny)</b> — przekrój sześciokątny sześcianu przez środki krawędzi oraz przekrój osiowy stożka</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/readme/05-space-3d-dark.png" alt="Stereometria 3D w motywie ciemnym" width="100%">
      <br><sub><b>Tryb konstrukcji 3D (ciemny)</b> — pasek rzutów, narzędzia stereometrii i panel parametrów bryły</sub>
    </td>
  </tr>
</table>

---

### 4. Katalog kształtów, pióro naturalne, zakreślacz i edytor tekstu Markdown

- **Ponad 35 kształtów geometrycznych** (`K`) podzielonych na wielokąty podstawowe (z edycją pojedynczych wierzchołków i parametrów nachylenia), wielokąty foremne, kształty zaokrąglone, rzuty brył 3D oraz krzywe matematyczne (sinusoida, cosinusoida, krzywa Gaussa, parabola). Przytrzymanie pióra przez `0,5 s` na końcu kreski zamienia odręczny rysunek w **idealny kształt** (linię, okrąg, trójkąt lub prostokąt).
- **Pióro, Zakreślacz i Wskaźnik laserowy** (`F` / `H` / `P`) — osobna pamięć koloru, grubości, stylu i przezroczystości dla każdego narzędzia oraz laser-kometa w stylu GoodNotes widoczny u wszystkich bez zapisywania śladu w bazie.
- **Tekst z paskiem formatowania i Markdownem** (`T`) — wbudowane lokalnie czcionki z polskimi znakami (`Inter`, szeryfowa `Lora`, odręczna `Caveat`, stałoszerokościowa `JetBrains Mono`), zmiana szerokości kolumny uchwytem bocznym bez skalowania czcionki, nagłówki, pogrubienia, listy, cytaty i kod w linii.

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/readme/06-shapes-physics.png" alt="Katalog kształtów i zadanie z fizyki" width="100%">
      <br><sub><b>Fizyka i katalog kształtów</b> — wielokąty, bryły 3D i krzywe na tle kropkowanym wraz z minimapą</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/readme/07-markdown-pen.png" alt="Edytor tekstu Markdown, czcionka odręczna i zakreślacz" width="100%">
      <br><sub><b>Edytor tekstu Markdown i zakreślacz</b> — pasek formatowania w stylu edytora tekstu na tle w linie</sub>
    </td>
  </tr>
</table>

---

### 5. Współpraca w czasie rzeczywistym, „Patrz tam, gdzie ja” i nagrania lekcji

W górnym pasku widać aktywnych uczestników z awatarami Microsoft Fluent Emoji i obwódką w kolorze ich kursora. Twórca tablicy jednym kliknięciem zarządza prawem rysowania uczestnika, dodaje współwłaścicieli lub zaprasza wszystkich do swojego kadru przyciskiem **Pokaż mój widok** (każdy uczestnik może też śledzić widok dowolnej innej osoby).

Nauczyciel może **nagrywać lekcję** wprost z tablicy: zamiast ciężkiego zrzutu ekranu rejestrowany jest oczyszczony dźwięk z mikrofonu (z automatyczną regulacją wzmocnienia) oraz lekka **oś zdarzeń tablicy**, wysyłana bezpośrednio do S3/Cloudflare R2. Nagranie odtwarza się od razu w synchronicznym odtwarzaczu (`0,5×–2×`), a osobny kontener `renderer` koduje w tle gotowy film MP4 (`720p30`).

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/readme/08-collaboration-live.png" alt="Współpraca na żywo i karta uczestnika" width="100%">
      <br><sub><b>Karta uczestnika na żywej tablicy</b> — śledzenie widoku, uprawnienia rysowania, współwłasność i znajomi</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/readme/09-recordings-menu.png" alt="Menu nagrań lekcji na tablicy" width="100%">
      <br><sub><b>Nagrywanie i lista nagrań</b> — natychmiastowy odtwarzacz osi zdarzeń oraz eksport wideo MP4 w tle</sub>
    </td>
  </tr>
</table>

---

### 6. Panel tablic — „Najbliższe zajęcia”, foldery, etykiety i miniatury

Panel główny łączy szybki start bieżącej lekcji (**Najbliższe zajęcia** z oznaczeniem `Teraz` i przejściem na tablicę lekcji jednym kliknięciem) z prywatną organizacją tablic: folderami, kolorowymi etykietami, przypinaniem, wyszukiwarką (`/`), akcjami masowymi oraz podglądami `4:3` cache'owanymi po stronie serwera z `ETag` i dostosowanymi do motywu.

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/readme/10-panel-light.png" alt="Panel tablic w motywie jasnym" width="100%">
      <br><sub><b>Panel tablic (jasny)</b> — „Najbliższe zajęcia”, prywatne foldery, etykiety i miniatury tablic</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/readme/11-panel-dark.png" alt="Panel tablic w motywie ciemnym" width="100%">
      <br><sub><b>Panel tablic (ciemny)</b> — miniatury tablic renderowane na ciemnym arkuszu bez białych plam</sub>
    </td>
  </tr>
</table>

---

### 7. Kalendarz zajęć w stylu Apple (`/calendar`)

Wbudowany kalendarz obsługuje cztery widoki (**Miesiąc**, **Tydzień**, **Dzień**, **Lista**), zajęcia pojedyncze i cykliczne w strefie `Europe/Warsaw` (odporne na zmianę czasu), kontrolę konfliktów terminów i okresów niedostępności w transakcji SQLite, przenoszenie zajęć przeciągnięciem myszy lub po przytrzymaniu palcem/rysikiem na tablecie, prośby o zmianę terminu, powiadomienia e-mail przez Resend z załącznikami `.ics` oraz prywatną subskrypcję `webcal://` w telefonie.

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/readme/12-calendar-week-light.png" alt="Kalendarz zajęć — widok tygodnia w motywie jasnym" width="100%">
      <br><sub><b>Widok tygodnia (jasny)</b> — kolory według ucznia, linia bieżącej godziny i prośba o zmianę terminu</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/readme/13-calendar-month-dark.png" alt="Kalendarz zajęć — widok miesiąca w motywie ciemnym" width="100%">
      <br><sub><b>Widok miesiąca (ciemny)</b> — przejrzysta siatka miesiąca ze skrótami klawiszowymi <code>M / W / D / L / T</code></sub>
    </td>
  </tr>
</table>

---

### 8. Pierwszorzędna ergonomia na iPadzie z Apple Pencil i telefonie

Układ narzędzi dopasowuje się do wskaźnika i proporcji ekranu: szeroki pasek na monitorze PC, zwarty pasek na mniejszych oknach, **pionowa kolumna narzędzi przy lewej krawędzi** na tablecie trzymanym w pionie oraz czytelny układ mobilny bez nachodzących na siebie wysp od `375 px` wzwyż.

<table>
  <tr>
    <td width="56%" align="center">
      <img src="docs/readme/14-ipad-portrait-rail.png" alt="iPad w orientacji pionowej z lewym paskiem narzędzi" width="100%">
      <br><sub><b>iPad w pionie (820 × 1180 px)</b> — pionowy pasek narzędzi pod kciukiem, ustawienia pióra i przełącznik „Idealne kształty”</sub>
    </td>
    <td width="44%" align="center">
      <img src="docs/readme/15-phone-panel-dark.png" alt="Widok telefonu w motywie ciemnym" width="100%">
      <br><sub><b>Telefon (390 × 844 px)</b> — nadchodzące lekcje, szybkie otwieranie tablicy i szuflada folderów</sub>
    </td>
  </tr>
</table>

---

## 🧩 Zestawienie funkcji

| Obszar | Co potrafi Inkroom |
|---|---|
| **Płótno i rysik** | Nieskończone płótno z zoomem `10%–500%`, tła (gładkie, kropki, kratka klastrowa, linie), naturalne pióro czułe na nacisk/prędkość, zakreślacz `35%`, laser-kometa, *palm rejection*, kursor narzędzia pod rysikiem na tablecie, rozpoznawanie odręcznych kształtów po przytrzymaniu `0,5 s` |
| **Obiekty i schowek** | Zaznaczanie kliknięciem (z podświetleniem *hover*), ramką lub **lassem (`Ctrl`)**, swobodne skalowanie i obrót, edycja wierzchołków wielokątów i brył, przenośny schowek JSON między tablicami i przeglądarkami, cofanie/ponawianie per użytkownik (do 200 kroków) |
| **Matematyka 2D i 3D** | Arkusze układu współrzędnych (`1, 2, 3` i radiany `π`) z 11 typami wykresów funkcji i trybem przesuwania wykresu; arkusze **Przestrzeń 3D** z 13 bryłami, rzutami, przekrojami płaszczyzną, kątami nachylenia i dwuściennymi, bryłami pochyłymi i bazą zadań maturalnych |
| **Tekst, obrazy i PDF** | Pole tekstowe z paskiem formatowania, 4 wbudowane rodziny czcionek (`Inter`, `Lora`, `Caveat`, `JetBrains Mono`), składnia Markdown na płótnie, wstawianie i wklejanie zdjęć pod kursorem, import dokumentów **PDF do 60 stron** (`pdf.js`), eksport tablicy do **PNG** i **PDF** |
| **Współpraca i konta** | Synchronizacja WebSocket na żywo, wejście gościa przez link bez konta, wielu współwłaścicieli i przekazywanie tablic, prywatna lista znajomych z podpowiedziami, uprawnienia rysowania per uczestnik, śledzenie widoku („Patrz tam, gdzie ja”), logowanie hasłem lub Google OAuth + Cloudflare Turnstile |
| **Kalendarz i nagrania** | Kalendarz zajęć (`/calendar`: miesiąc, tydzień, dzień, lista), serie tygodniowe (IANA), prośby o zmianę terminu, e-maile Resend z `.ics`, subskrypcja `webcal://`, nagrywanie dźwięku + osi zdarzeń do S3/R2, odtwarzacz na stronie i serwerowy renderer MP4 (`ffmpeg` + Chromium) |
| **Bezpieczeństwo i obserwowalność** | Obraz `gcr.io/distroless/static-debian12:nonroot`, skan Trivy w CI, panel `/admin` za Cloudflare Access z weryfikacją JWT `Cf-Access-Jwt-Assertion`, strukturalne logi JSON bez PII, metryki Prometheus, dashboard Grafana + Loki + Alloy i alerty na Telegram |

---

<a id="szybki-start"></a>

## 🚀 Szybki start

### 1. Jedną komendą w Dockerze (zalecane lokalnie)

```sh
docker compose up
```

Otwórz **<http://localhost:8080>**. Lokalny `docker-compose.override.yml` automatycznie zakłada konto deweloperskie (`test@example.test` lub login `test`, hasło `test-user-1234`) i ustawia opublikowane klucze testowe Cloudflare Turnstile.

### 2. Tryb deweloperski bez Dockera

Wymagane: **Go 1.26+** oraz **Node.js 22+**.

```sh
# Budowa klienta i uruchomienie serwera Go (domyślnie http://localhost:8080)
cd web && npm ci && npm run build
cd ../server && go run ./cmd/server

# W drugim terminalu — serwer deweloperski Vite z HMR
cd web && npm run dev
```

### 3. Lokalny serwer testowy ze stosem logów i metryk

Skrypt [`.claude/skills/test-server/server.sh`](.claude/skills/test-server/server.sh) buduje aplikację, uruchamia ją w tle na wybranym porcie i opcjonalnie stawia w kontenerach identyczny z produkcją stos obserwowalności (**Loki, Alloy, Prometheus, Grafana** + atrapa alertów Telegrama):

```sh
sh .claude/skills/test-server/server.sh start 8099 --logs
sh .claude/skills/test-server/server.sh status 8099
sh .claude/skills/test-server/server.sh stop 8099
```

Szczegółowy przewodnik testowania lokalnego: [docs/testowanie-lokalne.md](docs/testowanie-lokalne.md).

### 4. Testy, jakość kodu i benchmark pamięci

```sh
# Serwer (Go: formatowanie, analiza statyczna, testy jednostkowe i integracyjne)
cd server && gofmt -l . && go vet ./... && go test ./...

# Klient (Biome, TypeScript, testy Vitest)
cd web && npx biome check . && npx tsc --noEmit && npm test

# Testy e2e iPada (układ, dotyk, Apple Pencil) — Chromium oraz WebKit w kontenerze
cd web && npm run test:e2e
cd web && npm run test:e2e:webkit

# Powtarzalny benchmark zużycia pamięci i czasu klatek (5k / 20k / 50k elementów)
cd web && npm run bench:memory
```

---

<a id="architektura"></a>

## 🏗 Architektura i wdrożenie

Na homelabie router i serwer **nie otwierają żadnych portów na świat**. Ruch publiczny wchodzi wyłącznie przez **Cloudflare Tunnel**, baza SQLite jest co minutę replikowana przez **Litestream** do **Cloudflare R2**, a stos obserwowalności działa na osobnej maszynie, dzięki czemu wykryje nawet wyłączenie całej VM aplikacji.

```mermaid
flowchart LR
    subgraph Users["Uczestnicy lekcji"]
        PC["Korepetytor (PC)"]
        IPAD["Uczeń (iPad + Apple Pencil)"]
    end

    subgraph CF["Cloudflare Edge"]
        TUN["Cloudflare Tunnel + HTTPS"]
        ACC["Cloudflare Access (/admin) + Turnstile"]
        R2B[("Cloudflare R2 (kopie Litestream)")]
        R2R[("Cloudflare R2 (nagrania i MP4)")]
    end

    subgraph VM["Homelab VM (deploy/)"]
        CFD["cloudflared"]
        APP["Inkroom Go Server (distroless :8080)"]
        DB[("SQLite WAL (/data)")]
        LIT["Litestream"]
        REN["Renderer MP4 (Chromium + ffmpeg)"]
        ALLOY["Grafana Alloy"]
    end

    subgraph OBS["Maszyna obserwowalności"]
        LOKI["Loki + Prometheus"]
        GRAF["Grafana + Alerty Telegram"]
    end

    PC & IPAD <-->|"HTTPS + WebSocket (?chunks=1)"| TUN
    ACC --> TUN --> CFD --> APP
    PC & IPAD <-->|"Podpisane URL-e S3"| R2R
    APP <--> DB
    DB --> LIT -->|"co 1 min"| R2B
    APP <-->|"kolejka zleceń :8081"| REN --> R2R
    APP & CFD & LIT -->|"logi JSON + /metrics :9100"| ALLOY --> LOKI --> GRAF
```

<a id="cykl-wydan"></a>

### 🔄 Cykl wydań: Staging → Produkcja

Zwykły merge do `main` **niczego nie wdraża na serwer** (publikuje jedynie obrazy `:main` i `:sha-<commit>`). Droga wydania jest dwustopniowa ([docs/wydawanie-wersji.md](docs/wydawanie-wersji.md), [docs/promocja-na-produkcje.md](docs/promocja-na-produkcje.md)):

```mermaid
flowchart LR
    PR["Pull Request (job test)"] --> MAIN["Merge do main (:main)"]
    MAIN --> TAG["git tag vX.Y.Z (:latest + skan Trivy)"]
    TAG -->|"co 5 min"| STG["Staging VM (kopia bazy z R2)"]
    STG -->|"gh workflow run promote"| STABLE["Tag obrazu :stable (:stable-previous w zapasie)"]
    STABLE -->|"4:00 lub od razu + auto-rollback"| PROD["Produkcja (inkroom.lesniakmaciek.dev)"]
```

```sh
# 1. Wydanie wersji na staging (śledzi :latest)
git tag -a v0.12.0 -m "opis zmian" && git push origin v0.12.0

# 2. Promocja tego samego digestu obrazu na produkcję (:stable) po sprawdzeniu na stagingu
gh workflow run promote -R maciekgangus/inkroom -f version=0.12.0
```

Skrypt `deploy/update.sh` na serwerze po pobraniu nowego obrazu sprawdza `/healthz` i automatycznie wraca do poprzedniego obrazu, jeśli nowa wersja nie odpowie w ciągu 30 sekund.

---

<a id="skroty-klawiszowe"></a>

## ⌨️ Skróty klawiszowe

Skróty narzędzi tablicy działają niezależnie od układu klawiatury i można je zmienić oraz zsynchronizować z kontem w oknie **Skróty klawiszowe**.

<table>
  <tr>
    <td valign="top" width="50%">

### Tablica
| Skrót | Działanie |
|---|---|
| `Q` / `Esc` | Narzędzie **Zaznacz** (`Esc` zdejmuje też zaznaczenie) |
| `F` | **Pióro** (domyślnie naturalne) |
| `H` | **Zakreślacz** (`35%` przezroczystości) |
| `P` | **Wskaźnik laserowy** (znikająca kometa) |
| `E` | **Gumka** (jedno przeciągnięcie = jeden krok cofania) |
| `M` / PPM | **Ręka** — przesuwanie widoku tablicy |
| `L` | **Linia** (`Shift` przyciąga co `15°`) |
| `K` | **Kształty** (`Shift` zachowuje kwadrat / okrąg) |
| `U` | **Układ współrzędnych 2D** |
| `B` | **Przestrzeń 3D** (bryły i konstrukcje) |
| `T` | **Tekst** (kliknięcie lub przeciągnięcie obszaru) |
| `1` `2` `3` `4` | Szybkie kolory paska i ostatni kolor własny |
| `Ctrl` + przeciągnięcie | Zaznaczanie **lassem** po dokładnym kształcie |

</td>
    <td valign="top" width="50%">

### Edycja, 3D i Kalendarz
| Skrót | Działanie |
|---|---|
| `Ctrl+Z` | Cofnij własny ruch (osobny stos per autor) |
| `Ctrl+Y` / `Ctrl+Shift+Z` | Ponów cofnięty ruch |
| `Ctrl+C` / `Ctrl+V` / `Ctrl+D` | Kopiuj (JSON), wklej pod kursorem, duplikuj |
| `Delete` | Usuń zaznaczone obiekty |
| `Ctrl+B` / `I` / `D` / `E` | Pogrubienie, kursywa, przekreślenie, kod (w tekście) |
| `1` `2` `3` `0` *(w trybie 3D)* | Rzuty bryły: **Przód**, **Bok**, **Góra**, **3/4** |
| `M` `W` `D` `L` *(kalendarz)* | Widoki: **Miesiąc**, **Tydzień**, **Dzień**, **Lista** |
| `←` `→` / `T` *(kalendarz)* | Poprzedni / następny okres oraz powrót do **Dziś** |
| `/` *(panel tablic)* | Przejdź do wyszukiwarki tablic |

</td>
  </tr>
</table>

---

## 📂 Struktura repozytorium i dokumentacja

| Ścieżka | Zawartość |
|---|---|
| [`server/`](server/) | Serwer w Go (`net/http`, WebSocket, SQLite bez CGO, autoryzacja, kalendarz, iCal, Resend, metryki Prometheus) |
| [`web/`](web/) | Klient w TypeScript + Preact + Vite, silnik płótna 2D/3D, parser Markdown, testy Vitest i Playwright e2e |
| [`renderer/`](renderer/) | Kontener renderujący nagrania lekcji do filmów MP4 (`720p30`, bezgłowy Chromium + `ffmpeg`) |
| [`deploy/`](deploy/) | Konfiguracja produkcyjna i stagingowa homelabu (`cloudflared`, `litestream`, `update.sh`, `agent/`, `observability/`) |
| [`brand/`](brand/) | Źródła identyfikacji wizualnej Inkroom (logo, stalówka, ikony SVG/PNG w wariantach jasnym i ciemnym) |
| [`scripts/`](scripts/) | Testy skryptów kopii zapasowych Litestream, podziału stosu logów oraz testy obciążeniowe |
| [`docs/`](docs/) | Dokumentacja operacyjna, zrzuty ekranu oraz rejestr decyzji architektonicznych (ADR) |

<a id="dokumentacja"></a>

### 📚 Dokumentacja

- **[SPEC.md](SPEC.md)** — pełna specyfikacja wymagań funkcjonalnych (`R-001` – `R-140`), niefunkcjonalnych i historia rozwoju produktu
- **[DESIGN.md](DESIGN.md)** — system wzornictwa *„The Quiet Desk”* (paleta, typografia, wyspy, ruch, zasady jasnego i ciemnego motywu)
- **[deploy/README.md](deploy/README.md)** — kompletna instrukcja wdrożenia na homelabie (GHCR, Cloudflare Tunnel, Access, Turnstile, R2, Google OAuth, Resend, Loki/Grafana/Telegram, staging)
- **[docs/wydawanie-wersji.md](docs/wydawanie-wersji.md)** oraz **[docs/promocja-na-produkcje.md](docs/promocja-na-produkcje.md)** — wydawanie tagów, weryfikacja na stagingu, promocja na `:stable` i cofanie wersji
- **[docs/testowanie-lokalne.md](docs/testowanie-lokalne.md)** — lokalne testowanie z pełnym stosem logów, metryk i alertów
- **[docs/decisions/](docs/decisions/)** — zapis decyzji architektonicznych (ADR 0001–0045)
