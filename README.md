# Karachan

Karachan to nieoficjalny klient Android dla [karachan.org](https://karachan.org) (niepowiązany z administracją serwisu). Zastępuje strony działów pełnoekranowym, pionowym feedem, zachowując dostęp do wątków i multimediów.

## Pobieranie

Oficjalne, podpisane pliki APK są publikowane w [GitHub Releases](https://github.com/lurkilurki/karachan-feed/releases/latest).

Weryfikuj pobrane pliki względem oficjalnego certyfikatu podpisu (`CN=Karachan`):

- **Cert SHA-256:** `d820955a1844683932131207f7dc13e6d1fd2764a9dfe55bee9d81d42546b676`
- **APK SHA-256** jest podawany na stronie każdego wydania.

## Jak to działa

Aplikacja jest celowo mała i składa się z czterech głównych części:

- **Host Android** — `MainActivity.kt` zarządza WebView, pionową orientacją ekranu, paskami systemowymi, deep linkami, cyklem życia aplikacji, nawigacją wstecz oraz akcjami natywnymi chronionymi tokenem.
- **UI feedu** — `app/src/main/assets/feed.js` działa na obsługiwanych originach Karachana. Odczytuje HTML strony, buduje feed w Shadow DOM i w razie potrzeby pobiera kolejne strony działów oraz wątków.
- **Zapisywanie mediów** — `MediaSaver.kt` strumieniuje pobrane pliki do Android MediaStore. Ogranicza rozmiar i liczbę równoczesnych zapisów, sanityzuje nazwy, sprawdza sygnatury plików (magic bytes) i usuwa niekompletne pliki.
- **Aktualizacje w aplikacji** — `UpdateChecker.kt` i `UpdateInstaller.kt` sprawdzają najnowsze wydanie na GitHub Releases (przy starcie, ale nie częściej niż co 6 godzin, jeśli ostatnie sprawdzenie nie znalazło nowszej wersji, oraz ręcznie z menu **Ustawienia → Sprawdź aktualizacje**), pobierają plik APK bezpośrednio w aplikacji z weryfikacją nazwy pakietu, wersji i `SHA-256` (gdy poda ją GitHub API), a następnie uruchamiają systemowy instalator Androida (Android dodatkowo weryfikuje zgodność certyfikatu podpisu). W oficjalnie podpisanych wydaniach wykrytej aktualizacji nie można pominąć — do czasu jej zainstalowania aplikacja pozostaje zablokowana (z opcją zamknięcia lub ponowienia pobierania); lokalne buildy podpisane innym kluczem mogą odłożyć aktualizację. Wymaga uprawnienia `REQUEST_INSTALL_PACKAGES` (używanego wyłącznie do tej funkcji).

Aplikacja startuje od `/s/`. Nowa sesja otwiera losowy feed (`Losowe`); powrót do istniejącej sesji przywraca zapisany dział, pozycję i otwarty wątek. Zewnętrzne linki do działów i wątków są akceptowane wyłącznie dla `karachan.org` i `www.karachan.org`.

## Funkcje

### Czytanie i nawigacja
- Pełnoekranowy, pionowy feed (jeden post na ekran) z krótką, własną animacją przewijania.
- Odświeżanie przez pociągnięcie w dół z pierwszego posta.
- Lista działów z wyszukiwarką oraz zrównoważony tryb **Losowe** (tasowanie bez zwracania po działach i stronach, z ochroną przed powtórkami i deduplikacją URL mediów).
- Panel wątku (otwierany ikoną lub przytrzymaniem posta) z nawigacją po cytowaniach, sortowaniem `Najstarsze` / `Najnowsze` i pełnoekranową przeglądarką mediów.
- Ulubione (`♡`, do 100 wpisów lokalnie) — dodawane i usuwane dwukrotnym dotknięciem posta (z dyskretnym sercem, poświatą krawędzi i stałym znacznikiem `♥` na karcie we wszystkich motywach) albo usuwane bezpośrednio z listy po przytrzymaniu karty.
- Zapisywanie pozycji czytania (wraz ze stanem otwartego wątku) wygasające po 12 godzinach, z limitem rozmiaru zapisu (okno do 50 postów wstecz i 80 naprzód, maks. 512 KB, ze schodkowym zmniejszaniem przy braku miejsca bez kasowania zapisanej pozycji) oraz cache offline feedu (do 20 postów, z fallbackiem do zapisanej pozycji, również ograniczonym do 20 postów i 12 godzin).
- Opcjonalne ukrywanie wcześniej obejrzanych wątków (do 5 000 kluczy `board:id` zapisywanych na bieżąco w tle oraz przed otwarciem wątku lub panelu — z możliwością wyczyszczenia po potwierdzeniu w **Ustawienia → Wyczyść historię obejrzanych**) oraz osobna, rotująca ochrona przed powtórkami (do 1 200 kluczy) w `Losowe` (resetowana przez **Losuj od nowa**, gdy zabraknie nowych postów, albo przez wyczyszczenie historii).
- Menu **Ustawienia** (ikona `⚙`): 4-pozycyjny filtr (`Wszystko` / `Obrazki` / `Wideo` / `Tekst`), 3-pozycyjny **Filtr NSFW** (`Brak` / `Ukryj` / `Maks`) oraz przełączniki `Ukryj obejrzane` (domyślnie włączony; ukrywa też wątki z nowymi odpowiedziami), `Dział /g/ (Gay Bar)` i `Rozmywaj multimedia`. Przy pierwszym uruchomieniu po aktualizacji aplikacja zadaje jednorazowe pytania (najpierw o widoczność działu `/g/` — Gay Bar, potem o tryb NSFW, co pozwala np. oglądać `/s/` bez `/g/`); do czasu odpowiedzi treści NSFW są ukryte. Wszystko działa w feedach, `Losowe`, `/*/`, panelu wątku, przeglądarce mediów, ulubionych i cache offline (cache offline ignoruje `Ukryj obejrzane`). Filtr nie skanuje pikseli nieoznaczonych plików.

### Multimedia
- Feed obrazków i wideo z poziomymi karuzelami dla postów z wieloma plikami, ładującymi tylko bieżący slajd i jego bezpośrednich sąsiadów.
- Wirtualizacja kart w DOM (w drzewie utrzymywane jest okno do ok. 25 pełnych kart wokół bieżącej pozycji, a pozostałe to lekkie placeholdery przy zachowaniu lekkich obiektów postów w JS) oraz leniwe ładowanie i zwalnianie mediów, żeby długie sesje pozostawały lekkie.
- Powiększanie obrazków i wideo dwoma palcami.
- Wbudowane odtwarzanie wideo, przewijanie (scrubbing) oraz prędkości 1×, 1.5× i 2×; dłuższe przytrzymanie prawej połowy ekranu przyspiesza odtwarzany film do co najmniej 1.75× do puszczenia palca.
- Zapisywanie jednego lub wszystkich plików z posta do galerii Androida, z postępem i wykrywaniem duplikatów (w obrębie plików zapisanych przez bieżącą instalację — scoped storage).

### Zachowanie aplikacji
- Motyw `Roach` w wersji jasnej i ciemnej (domyślnie `Auto` zgodnie z ustawieniem systemowym telefonu) oraz dodatkowy motyw `Stars`, do wyboru w **Ustawienia → Motyw**; pionowa orientacja i integracja z przyciskiem Wstecz w Androidzie.
- Obsługa akceptacji regulaminu i odzyskiwania po wygaśnięciu sprawdzania przeglądarki / anti-bot oraz uproszczony tryb „zwykła strona” z obsługą podstawowych dialogów strony (`alert`/`confirm`), przekazywaniem pobierania poza aplikację i dialogiem z opcją **Otwórz w przeglądarce** przy próbie wyboru pliku do wysłania.
- Dostępność (a11y): warstwy i panele z `role="dialog"`, `aria-modal="true"`, etykietami, przenoszeniem, pułapką i powrotem fokusu, wspólny obszar `aria-live="polite"` dla komunikatów i stanów ładowania oraz wsparcie dla `prefers-reduced-motion`.
- Zewnętrzne nawigacje w głównej ramce otwierają się poza aplikacją; UI feedu jest wstrzykiwane wyłącznie na obsługiwanych originach HTTPS Karachana.
- Dostęp WebView do plików/content URI i mixed content są wyłączone, Safe Browsing jest włączony, a wywołania mostków natywnych wymagają tokena generowanego przy każdym uruchomieniu.

## Budowanie

Wymagania: JDK 21, Android SDK Platform 36 oraz Android SDK build tools dostępne dla Gradle. Do działania aplikacji na telefonie wymagany jest Android 10+ (API 29) z aktualnym **Android System WebView** (Chromium 84+; WebView bez `DOCUMENT_START_SCRIPT` działają bez zapisywania mediów, wibracji, dopasowania pasków systemowych do motywu, skrótu do ustawień linków i ręcznego sprawdzania aktualizacji).

```sh
./gradlew --no-daemon assembleDebug
```

Plik debug APK trafia do `app/build/outputs/apk/debug/`.

Aby zbudować podpisane wydanie release, ustaw właściwości Gradle lub zmienne środowiskowe:

- `RELEASE_STORE_FILE`
- `RELEASE_STORE_PASSWORD`
- `RELEASE_KEY_ALIAS`
- `RELEASE_KEY_PASSWORD`

Build release wymaga klucza release: bez `RELEASE_STORE_FILE` kończy się błędem i nie jest podpisywany kluczem debug. Do lokalnej weryfikacji builda release bez klucza można jawnie włączyć podpis kluczem debug flagą `-PallowDebugSignedRelease=true`; taki APK nie nadaje się do publicznej dystrybucji.

```sh
./gradlew --no-daemon assembleRelease -PallowDebugSignedRelease=true
```

## Testy regresyjne

Zestaw testów uruchamia faktyczny plik `feed.js` w headless Chrome na lokalnym, syntetycznym dziale. Obejmuje m.in.:
- parsowanie i renderowanie feedu, nawigację, historię oraz gesty dotykowe,
- leniwe ładowanie mediów, mostek zapisywania, tryb offline i ograniczony rozmiar cache,
- zakładki, filtry widoku, tryb ochrony NSFW i rozmywanie mediów, ukrywanie obejrzanych, prędkość wideo i wyrównanie slajdów w przeglądarce wieloplikowej,
- zrównoważone losowanie/filtrowanie/mieszanie w `Losowe`, ochronę przed powtórkami po odświeżeniu oraz odzyskiwanie pozycji po linku, wygaśnięciu sprawdzenia przeglądarki lub restarcie.

Przekazywanie linków z innych aplikacji na Androidzie nie jest objęte testem.

Wymagania: Node.js 22 lub nowszy oraz Chrome/Chromium.

```sh
CHROME=/path/to/chrome node test/feed.test.mjs
```

Testy nie mają żadnych zależności npm — korzystają z wbudowanych modułów Node i protokołu Chrome DevTools.

Testy jednostkowe Kotlin i lint można uruchomić lokalnie:

```sh
./gradlew --no-daemon testDebugUnitTest lintDebug
```

Raporty trafiają do `app/build/reports/tests/testDebugUnitTest/` oraz `app/build/reports/lint-results-debug.html`. Lint korzysta z baseline `app/lint-baseline.xml`: istniejące ostrzeżenia są odfiltrowane, a nowe problemy są zgłaszane. Po świadomym zaakceptowaniu nowych ostrzeżeń baseline można odświeżyć poleceniem `./gradlew --no-daemon updateLintBaseline`.

GitHub Actions uruchamia testy przeglądarkowe, testy jednostkowe Kotlin (`testDebugUnitTest`), lint (`lintDebug`) oraz buduje debug APK (`assembleDebug`) przy każdym pushu na gałąź i pull requeście (push tagów nie uruchamia osobnego przebiegu). CI sprawdza też build release w osobnym kroku `assembleRelease -PallowDebugSignedRelease=true`, bo klucz release nie jest dostępny w CI; bez tej flagi `assembleRelease` celowo kończy się błędem. Zadanie przeglądarkowe testuje feed w JavaScript, testy jednostkowe sprawdzają logikę `UpdateChecker` i helpery `MediaSaver`, a zadanie Android kompiluje aplikację natywną i uruchamia lint. CI zapisuje jako artefakty wyłącznie raporty (wyniki JUnit, raporty lintu i log testu feedu), bez plików APK. Natywne działanie MediaStore wymaga weryfikacji na urządzeniu.

## Proces wydania

1. Upewnij się, że `versionCode` i `versionName` w `app/build.gradle.kts` odpowiadają planowanemu wydaniu, a CI dla danego commita jest zielone.
2. Zbuduj release z kluczem release (właściwości lub zmienne `RELEASE_STORE_FILE`, `RELEASE_STORE_PASSWORD`, `RELEASE_KEY_ALIAS`, `RELEASE_KEY_PASSWORD`):

   ```sh
   ./gradlew --no-daemon clean testDebugUnitTest lintDebug assembleRelease
   ```

   Plik trafia do `app/build/outputs/apk/release/`.
3. Zweryfikuj APK skryptem, podając tag wydania:

   ```sh
   scripts/verify-release.sh app/build/outputs/apk/release/app-release.apk vX.Y
   ```

   Skrypt sprawdza podpis (`apksigner verify`), porównuje SHA-256 certyfikatu z oficjalnym `d820955a1844683932131207f7dc13e6d1fd2764a9dfe55bee9d81d42546b676` i sprawdza, czy `versionName` (odczytany przez `aapt2`) zgadza się z tagiem. Każda niezgodność kończy się kodem wyjścia różnym od zera.
4. Checklista przed publikacją:
   - [ ] `scripts/verify-release.sh` kończy się `PASS` dla tagu wydania,
   - [ ] `versionName` i `versionCode` są zgodne z wydaniem,
   - [ ] policzono SHA-256 pliku APK (`sha256sum`) do opisu wydania,
   - [ ] APK zainstalowano i sprawdzono na urządzeniu (w tym aktualizację z poprzedniego oficjalnego wydania).
5. Utwórz tag `vX.Y` na zweryfikowanym commicie i opublikuj GitHub Release z plikiem APK oraz jego SHA-256.
6. Po publikacji pobierz APK z GitHub Releases i ponownie uruchom `scripts/verify-release.sh` na pobranym pliku.

## Bezpieczeństwo i prywatność

- **Brak backendu i telemetrii**: aplikacja łączy się bezpośrednio z `https://karachan.org` / `https://www.karachan.org` w Android WebView (oraz z `github.com` / `api.github.com` przy sprawdzaniu aktualizacji — przy starcie, zwykle najwyżej raz na 6 godzin, lub ręcznie z menu **Ustawienia** — a przy pobieraniu APK także z `objects.githubusercontent.com` / `release-assets.githubusercontent.com`), wyłącza statystyki użycia WebView oraz wyłącza backupy Androida.
- **Izolacja mostków natywnych**: `KaraSaver` i `KaraHost` wymagają losowego tokena generowanego przy każdym uruchomieniu i wstrzykiwanego wyłącznie w momencie startu dokumentu (`DOCUMENT_START_SCRIPT`); zapis plików weryfikuje rozszerzenia (bez SVG), magic bytes, znaki w nazwie, rozmiar i limit równoczesnych zapisów po stronie natywnej.
- **`localStorage` w WebView**: zakładki, zapisana pozycja czytania oraz historia obejrzanych wątków (zapisywana na bieżąco w tle, do 5 000 wpisów, z opcją wyczyszczenia w Ustawieniach) są trzymane w `localStorage` dla `karachan.org`, więc skrypty z samej strony karachan.org mogą je odczytać lub wyczyścić (nie mają natomiast dostępu do mostków natywnych ani plików w galerii).
- **Oficjalne wydania**: pobieraj APK wyłącznie z [GitHub Releases](https://github.com/lurkilurki/karachan-feed/releases), podpisane prywatnym kluczem release (trzymanym poza repozytorium). Zweryfikuj `SHA-256` pliku APK oraz odcisk certyfikatu podany w sekcji **Pobieranie**.

## Licencja

Udostępniane na licencji [GNU General Public License v3.0](LICENSE).
