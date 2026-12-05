# 0061. Renderer koduje tylko klatki ze zmianą

- Status: accepted
- Data: 2026-12-05

## Kontekst
Renderer (R-115, ADR 0029) rysował i kodował 30 klatek na sekundę, także gdy na tablicy nic się nie działo. Pomiar pokazał, że około 80% czasu zajmuje kodowanie H.264 w przeglądarce. Zadanie: przyspieszyć bez zmiany wyglądu i bez wychodzenia z renderowaniem poza serwer (R-165).

## Rozważane opcje
1. **15 kl./s.** Około dwa razy szybciej, ale kursor, laser i ruch widoku są mniej płynne.
2. **Kilka renderów lub kawałków równolegle.** Na 4 vCPU cztery rendery naraz dały około 1,9 razy większą przepustowość i zajęły całą maszynę (priorytet 1).
3. **Tryb `realtime` kodera.** Bez zysku.
4. **Nie rysować niezmienionych klatek, ale je kodować.** Około 10% zysku.
5. **Nie kodować niezmienionych klatek** (zmienna liczba klatek na sekundę). Największy zysk bez zmiany wyglądu.

## Decyzja
Opcja 5. Strona renderowania koduje klatkę, gdy `seek` zgłosił zmianę tablicy albo zmienił się widok, laser, kursory lub doszedł wczytany obrazek; poza tym jedną w miejscu każdej klatki kluczowej (co 2 s, więc przewijanie działa jak dotąd, a ewentualny błąd wykrywania zmian trwa najwyżej 2 s) i dwie ostatnie (film ma długość nagrania). Goły strumień H.264 nie niesie czasu klatek, więc strona oddaje go jako **IVF** (32 bajty nagłówka i 12 bajtów przed każdą klatką), który `ffmpeg` czyta bez ponownego kodowania. Bez nowej zależności.

## Pomiary
Nagranie 70 s (tablica z 1500 elementami, pisanie pisakiem, przesuwanie widoku, laser), 1080p, kontener renderera z limitem 2 rdzeni na VM z 4 vCPU współdzielonej z inną pracą: przedtem 138 s, teraz 45 s (3,1 razy szybciej); zakodowane 628 z 2086 klatek. Obie wersje mają 69,53 s, porównanie klatka po klatce (przy 30 kl./s): SSIM średnio 0,9999, najgorsza klatka 0,997; największa przerwa między klatkami 2 s; oba pliki dekodują się bez błędów. Czasy zależą od obciążenia maszyny (inne przebiegi dały 2,3 razy). Porównanie wariantów z sekcji wyżej mierzono bez limitu rdzeni, na ruchu lasera i widoku bez nowych kresek.

## Konsekwencje
- Zysk zależy od lekcji: przy ciągłym ruchu (przesuwanie, kursor ucznia w ruchu) jest bliski zera.
- MP4 ma zmienną liczbę klatek na sekundę. Programy do montażu wideo radzą sobie z tym gorzej (możliwy rozjazd dźwięku po imporcie).
- Nowa zmienna rzecz, od której zależy obraz, musi trafić do wykrywania zmian w `render-page.tsx`, inaczej w filmie odświeży się dopiero przy następnej klatce kluczowej.
- Renderer i aplikacja muszą być w tej samej wersji (jak w ADR 0046): stary renderer z nową stroną dałby uszkodzony film.
