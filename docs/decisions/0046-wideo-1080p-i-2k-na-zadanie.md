# 0046. Wideo z nagrania w 1080p, a 2K na żądanie

- Status: accepted
- Data: 2026-12-02

## Kontekst
Renderer (R-115, ADR 0029) robił każde wideo w 1280×720, 30 kl./s, z bitrate zmiennym do 3 Mb/s. Przy szerokim widoku tablicy cienkie pismo w 720p jest nieostre. Użytkownik zdecydował 2026-12-02: „globalnie [1080p], a 2K na żądanie”. Każde nagranie dostaje więc wideo 1920×1080 (zmienione R-115), a wersję 2560×1440 renderuje się tylko wtedy, gdy zleci ją ten, kto zarządza nagraniem (nowe R-142).

Ograniczenia:
- Kodowanie H.264 robi WebCodecs w stronie renderowania, w profilu Baseline (programowy enkoder przeglądarki nie przyjmuje wyższego). Poziom kodeka musi pomieścić rozmiar klatki i liczbę makrobloków na sekundę. Do tej pory było na sztywno 3.1 albo 4.0, a 4.0 mieści najwyżej 8192 makrobloki na klatkę: 1080p ma ich 8160, ale 1440p już 14 400, więc konfiguracja 2K by padła.
- Jeden renderer robi jedno zadanie naraz, a serwer jest mały (priorytet 1: aplikacja ma zostać responsywna).
- Film trafia do magazynu jednym PUT-em (S3/R2 do 5 GB), a dysk przyjmuje najwyżej `maxVideoBytes` (4 GiB). Nagranie trwa najwyżej 75 minut.

## Rozważane opcje
1. **2K dla każdego nagrania.** Najprościej, ale renderowanie trwa około 2,5 raza dłużej niż w 1080p i zajmuje kolejkę i procesor, choć 2K przydaje się rzadko. Odrzucone decyzją użytkownika.
2. **Osobna tabela zadań renderowania** (`render_jobs`: nagranie, jakość, stan, postęp, próby). Ogólne rozwiązanie, ale wymaga przeniesienia istniejących kolumn `video_*` i zmiany całego kodu kolejki, choć jakości są tylko dwie.
3. **Drugi komplet kolumn `video2k_*` w `recordings`**, obok `video_*`, z tą samą maszyną stanów (kolejka, renderowanie, gotowe, błąd) i jednym `ClaimVideo`, który najpierw sprawdza zwykłe filmy, a potem 2K.

## Decyzja
Opcja 3. Najmniej kodu i jedna migracja dopisana na końcu listy. Metody magazynu dostają parametr `store.Quality` (`""` to wideo domyślne, `"2k"` to 2K), a nazwy kolumn biorą się wyłącznie ze stałej listy w kodzie, nigdy z żądania.

- **Rozmiar i bitrate wybiera aplikacja**, nie renderer: `POST /render/claim` zwraca `quality`, `size` i `bitrate` zadania (`renderQualities` w `server/cmd/server/render.go`). Wartości: 1080p do 6 Mb/s, 2K do 7 Mb/s. Raporty renderera o zadaniu 2K (`progress`, `video`, `done`, `fail`) mają `?quality=2k`; bez tego dotyczą wideo domyślnego. Flagi `--size` i `--bitrate` renderera działają dalej przy ręcznym renderowaniu i gdy zadanie ich nie podaje.
- **Poziom kodeka liczy strona renderowania** (`avcCodec` w `web/src/replay/frames.ts`) z rozmiaru klatki i liczby klatek na sekundę według tabeli A-1 standardu H.264. Wybiera najniższy poziom, który je mieści: 720p30 dostaje 3.1, 1080p30 4.0, a 1440p30 5.0.
- **Pliki:** `<id>/video.mp4` (1080p) i `<id>/video-2k.mp4`. Usuwanie nagrania kasuje cały prefiks `<id>/`, więc znikają oba pliki.
- **Kto zleca:** `POST /api/boards/{id}/recordings/{rec}/video2k`, właściciel lub współwłaściciel tablicy, tak jak zmianę nazwy i usuwanie (R-130: bez wymogu roli). Wymaga zakończonego nagrania i włączonego renderera (inaczej 409). Wideo 2K, które się nie udało, można zlecić ponownie (liczba prób się zeruje). Gotowe, w kolejce albo w trakcie zostaje bez zmian. Pobiera każdy z dostępem do tablicy: `GET .../video2k`, plik `<nazwa> 2K.mp4`.
- **Kolejność:** zwykłe filmy przed 2K, bo bez zwykłego filmu nikt nie obejrzy nagrania, a na 2K ktoś świadomie czeka.

Pomiary na tej samej maszynie (VM, 4 vCPU, w trakcie pracy innych agentów, średnie obciążenie 15–18), nagrania 76 s. Bitrate to średni bitrate obrazu z `ffprobe`, bez dźwięku AAC 96 kb/s:

| Nagranie | 720p, do 3 Mb/s | 1080p, do 6 Mb/s | 2K, do 10 Mb/s |
|---|---|---|---|
| zwykła tablica (pismo, bez przesuwania) | 2,8 MB, 0,22 Mb/s, 53 s | 3,1 MB, 0,25 Mb/s, 44 s | 3,9 MB, 0,33 Mb/s, 77 s |
| ciągłe przesuwanie i przybliżanie widoku | 17,5 MB, 1,84 Mb/s, 47 s | 32,9 MB, 3,52 Mb/s, 75 s | 53,3 MB, 5,76 Mb/s, 111 s |

To samo nagranie z ciągłym ruchem w 2K z pułapem 7 Mb/s, wyrenderowane przez robotnika z kolejki (`POST .../video2k`, osobny plik `video-2k.mp4` obok `video.mp4`): 40,2 MB, 4,33 Mb/s, poziom 5.0, 194 s przy obciążeniu 18. Ruchomy obraz trochę traci na pułapie, ale plik 75-minutowej lekcji zmieści się w `maxVideoBytes`.

Enkoder (tryb zmienny) nie dochodzi do pułapu nawet przy ciągłym ruchu, więc pułap 6 Mb/s dla 1080p zostaje z zapasem. Dla 2K pułap ogranicza rozmiar pliku: przez 75 minut 10 Mb/s dałoby do 5,6 GB, czyli ponad `maxVideoBytes`, a 7 Mb/s daje najwyżej około 3,9 GB. Przy ciągłym ruchu pułap 7 Mb/s obcina średnią z 5,8 do 4,3 Mb/s, ale zwykła tablica (pismo) zostaje daleko poniżej pułapu. Czas renderowania 2K wynosi około 1,5–2,5 raza tyle co 1080p.

## Konsekwencje
- Nowe nagrania mają wideo 1080p. Filmów już wyrenderowanych w 720p nikt nie renderuje ponownie: zostają, jakie są.
- Wideo 1080p jest tylko trochę większe od 720p na zwykłej tablicy, ale przy ruchu widoku około dwa razy większe. Wideo 2K zajmuje dodatkowe miejsce w buckecie tylko przy nagraniach, dla których ktoś je zlecił.
- Renderer i aplikacja muszą być w tej samej wersji. Stary renderer z nową aplikacją zrobiłby zadanie 2K w swoim domyślnym rozmiarze i zgłosił je jako wideo domyślne (`done` bez `?quality`), co aplikacja odrzuci, bo wideo domyślne nie jest wtedy renderowane, a zadanie 2K w końcu wróci do kolejki jako przerwane. Obraz renderera wychodzi z tego samego tagu co aplikacja (ADR 0014), więc wystarczy wdrażać je razem.
- Odtwarzacz wideo na stronie zostaje przy 1080p. 2K służy tylko do pobrania.
