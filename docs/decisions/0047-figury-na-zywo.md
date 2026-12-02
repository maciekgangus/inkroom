# 0047. Figury rysowane na żywo: `live` z całym elementem i `live_end`

- Status: accepted
- Data: 2026-12-02

## Kontekst
R-141: podczas przeciągania linii, kształtu, układu współrzędnych albo arkusza 3D autor widzi podgląd, ale pozostali uczestnicy i nagranie (R-113 do R-115) widzą element dopiero po puszczeniu. ADR 0006 świadomie wysyłał jako `live` tylko kreski odręczne. Kreska na żywo to dopisywanie punktów: pierwsza wiadomość niesie styl, kolejne tylko nowe punkty (R-089). Kształt zmienia się inaczej: ma zawsze dwa punkty i przy każdym ruchu zmienia się drugi, a kreska rozpoznana przy przytrzymaniu rysika (R-095) w trakcie zamienia się w kształt pod tym samym `id`. Anulowanie (za mały kształt) nie kończy się elementem, więc obserwujący musi dostać sygnał, że podgląd zniknął; kreska odręczna zawsze kończy się `add` i takiego sygnału nie potrzebowała. Priorytet 1 (responsywność) i uwaga w R-043: wiadomości najwyżej raz na klatkę, obserwujący przemalowuje tylko warstwę na żywo.

## Rozważane opcje
1. **Nowy typ wiadomości `live_shape`** z całym elementem. Czytelny, ale serwer, klient, oś zdarzeń i odtwarzacz dostają drugą ścieżkę obok `live`, a przejście kreski w kształt (R-095) wymagałoby zamiany jednego rodzaju podglądu na drugi.
2. **Pole `stroke` w istniejącej wiadomości `live`**: `{"t":"live","id":…,"stroke":{…cały element…}}` zastępuje podgląd o tym `id` w całości, a wiadomość bez `stroke` dopisuje punkty jak dotąd. Serwer już przepuszcza `live` tylko od osób z prawem rysowania (R-016), pamięta `id` do sprzątnięcia przy rozłączeniu i nie zapisuje go w bazie. Stary klient wiadomości bez `points` po prostu pomija.
3. **Wysyłanie kształtu przez `add`/`update` od pierwszego ruchu**. Obserwujący widzą wszystko, ale każdy ruch to zapis do bazy, przemalowanie warstwy zatwierdzonej i krok w historii cofania.

## Decyzja
Opcja 2 oraz nowa wiadomość klienta `live_end`:
- Klient wysyła podgląd elementu z polem `kind` jako `live` z polem `stroke` (cały element, `stroke.id` równe `id`), najwyżej raz na klatkę i tylko gdy obiekt podglądu się zmienił. Kreski odręczne bez zmian (przyrosty punktów).
- Serwer przy `live` z `stroke` sprawdza, że `stroke` ma poprawne `id` równe `id` wiadomości (inaczej to błąd klienta), i przekazuje wiadomość pozostałym jak dotąd. Bez prawa rysowania nic nie przekazuje.
- `{"t":"live_end","id":…}`: autor porzucił podgląd bez zatwierdzenia. Serwer przekazuje pozostałym `live_drop` z tym `id`, ale tylko gdy to `id` jest wśród podglądów tego klienta (nikt nie skasuje cudzego podglądu); prawo rysowania nie jest potrzebne, bo sprzątanie niczego nie zmienia na tablicy. Klient wysyła `live_end` przy zakończeniu podglądu, którego nie zatwierdził `add` (zatwierdzenie i tak usuwa podgląd u wszystkich).
- Obserwujący trzyma podgląd w tej samej mapie co kreski na żywo i rysuje go na warstwie na żywo tym samym `drawElement` co autor, więc wygląda tak samo. Warstwa zatwierdzona przemalowuje się dopiero przy `add`.
- Oś zdarzeń nagrania (R-113) bez zmiany formatu: przychodzące i własne `live` zapisują się jako `l` (dane z polem `stroke`), własne `live_end` jako `ld` z listą `id`, tak jak `live_drop` od serwera. Odtwarzacz i renderer wideo czytają `l` z `stroke` jako zastąpienie podglądu. `LOG_VERSION` zostaje 1: stare nagrania nie mają takich zdarzeń, a starszy odtwarzacz je pomija.

## Konsekwencje
- ADR 0006 w części „kształty nie są wysyłane jako `live`” przestaje obowiązywać.
- Podgląd kształtu to kilkaset bajtów na klatkę u autora; w nagraniu rośnie oś zdarzeń w czasie przeciągania (limit segmentu 64 MB zostaje daleko).
- Serwer, który nie zna `live_end`, rozłącza klienta za nieznany typ, więc klient i serwer muszą wyjść w jednym wydaniu (tak jak zawsze, jeden obraz).
- Poza zakresem (jak dotąd po puszczeniu): przesuwanie, skalowanie i obracanie zaznaczenia, podgląd stylu (R-031) oraz konstrukcje i punkty przeciągane w arkuszu 3D (R-133, R-134), które rysują nakładkę funkcją na płótnie, a nie elementem.
