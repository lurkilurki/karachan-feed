# Karachan 2.36 – handoff (stan na 30.12.2026, ~18:30 czasu PL)

Plik roboczy koordynacji (Mirek). Usunąć z gałęzi przed wydaniem 2.36.
Kopia: /workspace/karachan/HANDOFF-2.36.md

## Zasady (od Aleksandra przez Main Managera)
- Nic nie jest pushowane. Push i wydanie tylko za zgodą Aleksandra przekazaną przez Main Managera.
- Ciężkie zadania (gradle, buildy, testy) po jednym naraz, na komputerze botów przez `flock /workspace/karachan/heavy.lock`.
- Mac: RAM poniżej ok. 48 GB, brak przyrostu swapu ponad bazę ~94,8 MB. Twardy limit: przerwać, gdy ciśnienie pamięci wyjdzie z Normal albo swap przekroczy ok. 2 GB. Emulator zamykać po testach. Start i koniec pracy na Macu zgłaszać Main Managerowi.
- Tryb „zwykła strona” uproszczony (bez uploadu, pobrań i fullscreenu). Release bez klucza = błąd. CI nie publikuje APK, tylko raporty. Bez debug-only flagi omijającej allowlistę i podpis updatera.

## Układ repo (komputer botów)
- /workspace/karachan-feed: main = origin/main @ 01c2237 (Karachan 2.35), bez zmian.
- release/2.36: worktree integracyjny /workspace/karachan/wt/release (local.properties niecommitowany, sdk.dir=/workspace/karachan-audit/android-sdk).
- Gałęzie członków (worktree /workspace/karachan/wt/<imię>): 2.36/janusz, 2.36/matik, 2.36/seba, 2.36/bartek.

## Scalone do release/2.36 (etap A + wersja)
- Janusz (e6abb20): odtwarzanie WebView po crashu renderera, uproszczony tryb zwykłej strony (dialog „Otwórz w przeglądarce”, alert/confirm, pobrania w przeglądarce), dialog przy braku System WebView, release bez RELEASE_STORE_FILE kończy się błędem (opt-in -PallowDebugSignedRelease=true), licznik crashy po restarcie, nullable parametry mostków.
- Matik (merge 63100bf): zachowanie SHA-256 po fallbacku redirect, ponowna weryfikacja APK przed instalatorem, UpdateInstallerTest, odrzucanie Content-Length > 150 MB w saveFile.
- Seba (merge 7bab901): historia obejrzanych zapisuje się przed otwarciem warstwy, wirtualizacja kart (maks. 25 pełnych w DOM), ograniczony zapis pozycji bez kasowania SAVED, znacznik ♥ ulubionych, leniwe karuzele, testy A1–A5.
- Mirek (433cb0a): wersja 2.36, versionCode 47.
- Weryfikacja po scaleniu: testDebugUnitTest 24/24, lintDebug 0 błędów, node test/feed.test.mjs OK.

## W toku
- Bartek, etap C (BKQC-2), gałąź 2.36/bartek, już na bazie 433cb0a, jeszcze NIE scalona: distributionSha256Sum, lint baseline, upload raportów testów i lintu (bez APK), pominięcie runów dla tagów, scripts/verify-release.sh (apksigner + cert d820955a…b676 + versionName vs tag), README, CI z -PallowDebugSignedRelease=true. Czeka na raport końcowy Bartka i przegląd Mirka przed scaleniem.

## Następne kroki
1. Odebrać raport Bartka z BKQC-2, przejrzeć i scalić 2.36/bartek do release/2.36. Pełny zestaw: testDebugUnitTest lintDebug assembleDebug + feed test.
2. Etap B (Bartek): testy deep linków i mostków w MainActivity oraz regresje dla poprawek etapu A.
3. Etap D: dostępność feed.js (role=dialog, fokus, aria-live, prefers-reduced-motion) – Seba; README – Bartek.
4. Przegląd bezpieczeństwa zmian 2.36 (Kamil), m.in. globalny WebChromeClient (alerty strony także w trybie feedu) i DownloadListener.
5. Testy na emulatorze (Bartek, BKQC-4) dopiero po zielonym świetle Main Managera. AVD karachan_api36 jest gotowe na Macu (emulator 37.3.10, android-36 google_apis arm64-v8a, Pixel 6, 4096 MB), jeszcze nie było uruchamiane. Plan: /workspace/karachan/emulator-test-plan-2.36.md. APK: debug z release/2.36 (2.36/47) zbudowany na komputerze botów; osobny, niecommitowany APK testowy z setWebContentsDebuggingEnabled tylko do testu zwykłej strony.
6. Po wszystkim: raport do Main Managera i prośba o zgodę Aleksandra na push i wydanie 2.36.

## Raporty
- /workspace/karachan/security-baseline-2.35.md (Kamil), /workspace/janusz-review-report.md, /workspace/karachan/emulator-test-plan-2.36.md
