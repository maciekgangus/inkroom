# 0060. Obróbka dźwięku nagrań w rendererze

- Status: accepted
- Data: 2026-12-05

## Kontekst
Obróbka na żywo w przeglądarce (R-113) nie wystarcza: nagrań ciężko się słucha (R-164). Serwer
domowy ma mało zasobów, a aplikacja ma pozostać responsywna (priorytet 1).

## Rozważane opcje
- Odszumianie na żywo w przeglądarce prowadzącego: obciąża komputer w trakcie lekcji i nie pomaga
  starym nagraniom.
- RNNoise wbudowany w ffmpeg (`arnndn`): bardzo tani, słabszy, wymaga osobnego pliku modelu.
- DeepFilterNet po lekcji w kontenerze renderera: lepsze odszumianie, jeden statyczny plik z modelem,
  jeden rdzeń CPU.
- Osobna VM albo lambda, albo zewnętrzna usługa: niepotrzebne przy zmierzonym zużyciu; usługa
  zewnętrzna wyniosłaby głos uczniów poza serwer.

## Decyzja
Renderer czyści dźwięk po lekcji: DeepFilterNet 0.5.6 (przypięty sumą SHA-256), filtry ffmpeg
(górnoprzepustowy 80 Hz, korekcja, de-esser, kompresor) i `loudnorm` w dwóch przebiegach do -16 LUFS.
To trzeci rodzaj zlecenia w kolejce wideo (`quality=audio`, kolumny `sound_*`), brany przed filmami.
Wynik to `<nagranie>/audio-clean.m4a` obok oryginału; odtwarzacz i filmy dostają go z indeksu
odtwarzacza. Po jego zrobieniu gotowe filmy wracają do kolejki.

DeepFilterNet ładuje cały plik do pamięci (około 22 MB na minutę), więc dźwięk jest dzielony na
kawałki po 5 minut. Przerwy w znacznikach czasu nagrania z przeglądarki są wypełniane ciszą
(`aresample=async=1`), inaczej dźwięk skraca się i rozjeżdża z pismem.

## Konsekwencje
- Zmierzone 2026-12-05 na VM (Skylake, 4 vCPU, load 3): 5 minut dźwięku to 69 s jednego rdzenia
  i 152 MB pamięci w DeepFilterNet; całe czyszczenie 75 s nagrania w kontenerze 26 s. Godzina lekcji
  to około kwadransa jednego rdzenia.
- Film nowej lekcji zaczyna się renderować dopiero po wyczyszczeniu dźwięku.
- Przy „Popraw dźwięk” na starym nagraniu jego filmy znikają z listy do czasu ponownego renderowania.
- Magazyn trzyma drugi plik dźwięku (około 45 MB na godzinę).
- Bez renderera nic się nie zmienia.
- Czyszczona jest tylko ścieżka prowadzącego. Głosy uczestników (R-116) wideo i odtwarzacz
  dokładają surowe; ich czyszczenie to osobna zmiana.
- Test `renderer/sound.test.mjs` potrzebuje ffmpeg i deep-filter, więc uruchamia się go w obrazie
  renderera; CI go nie uruchamia.
