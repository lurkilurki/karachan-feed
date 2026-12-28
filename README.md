# Karachan

Karachan is an Android client for [karachan.org](https://karachan.org). It replaces the site's board pages with a focused, full-screen feed while keeping the site's threads and media accessible.

## Download

Official signed APKs are published on [GitHub Releases](https://github.com/lurkilurki/karachan-feed/releases/latest).

Verify downloads against the official signing certificate (`CN=Karachan`):

- **Cert SHA-256:** `d820955a1844683932131207f7dc13e6d1fd2764a9dfe55bee9d81d42546b676`
- **APK SHA-256** is listed on each release page.

## How it works

The app is intentionally small and has three main parts:

- **Android host** — `MainActivity.kt` owns the WebView, portrait orientation, system UI, deep links, lifecycle handling, back navigation, and the token-protected native actions.
- **Feed UI** — `app/src/main/assets/feed.js` runs on the supported Karachan origins. It reads the site's HTML, builds the feed inside a Shadow DOM, and fetches additional board pages and thread pages as needed.
- **Media saving** — `MediaSaver.kt` streams downloaded files into Android's MediaStore. It limits file size and concurrent saves, sanitizes names, checks file signatures, and removes incomplete files.

The app starts at `/s/`. A newly launched session opens the random feed; returning to an existing session restores the saved board and reading position. Board and thread links from outside the app are accepted only for `karachan.org` and `www.karachan.org`.

## Features

### Reading and navigation
- Full-screen, one-post-at-a-time vertical feed with a short custom swipe animation.
- Pull-to-refresh from the first post.
- Board directory with search and balanced random posts sampled without replacement across boards and pages, with cross-refresh repeat protection and media-URL deduplication.
- Thread panel with quote navigation, newest/oldest sorting, and a full-screen media viewer.
- Bookmarks stored locally (up to 100).
- Saved reading position (with thread state) and a bounded offline feed cache (up to 20 posts).
- Optional hiding of previously seen posts, plus compact recent-seen repeat protection (up to 1,200 IDs) in `Losowe` (reset by **Losuj od nowa**).
- View filters (`Wszystko`, `Obrazki`, `Wideo`, `Tekst`) with the active filter and current mode (`Losowe` vs board) clearly marked.

### Media
- Image and video feeds with horizontal carousels for posts containing multiple files.
- Lazy media loading and unloading to keep long sessions lighter.
- Two-finger image/video zoom.
- Inline video playback, scrubbing, and playback speeds of 1×, 1.5×, and 2×.
- Saving one file or all files from a post to the Android gallery, with progress and duplicate checks.
- Share and copy actions for post links and text.

### App behavior
- Single Stars theme, portrait orientation, and Android back-button integration.
- Terms acceptance and recovery from the site's browser/anti-bot check.
- External main-frame navigation opens outside the app; the supported Karachan HTTPS origins are the only origins where the feed UI is injected.
- WebView file/content access and mixed content are disabled, Safe Browsing is enabled, and native bridge calls require a per-launch token.

## Build

Requirements: JDK 21, Android SDK Platform 36, and the Android SDK build tools available to Gradle.

```sh
./gradlew --no-daemon assembleDebug
```

The debug APK is written to `app/build/outputs/apk/debug/`.

For a signed release build, configure these Gradle properties or environment variables:

- `RELEASE_STORE_FILE`
- `RELEASE_STORE_PASSWORD`
- `RELEASE_KEY_ALIAS`
- `RELEASE_KEY_PASSWORD`

Without them, the release build is signed with the local debug key, which is fine for installing it on your own phone but not for distributing it.

## Regression tests

The feed regression suite runs the actual `feed.js` in headless Chrome against a local, synthetic board. It covers feed parsing and rendering, navigation and history, touch gestures, media lazy-loading, save/share bridge behavior, offline recovery, bookmarks, filters, hiding seen posts, video speed, thread and page links, returning to the saved place after a link, an expired browser check or a restart, balanced `Losowe` shuffling/filtering/interleaving, cross-refresh repeat protection, bounded cache storage, multi-file viewer slide alignment, and previously fixed regressions. Android handing a link over from another app is not covered.

Requirements: Node.js 22 or newer and Chrome/Chromium.

```sh
CHROME=/path/to/chrome node test/feed.test.mjs
```

The test has no npm dependencies. It uses Node's built-in test/runtime modules and the browser's remote debugging protocol.

GitHub Actions runs the browser regression suite and builds the debug and release APKs on every push. The browser suite tests the JavaScript feed; the Android job compiles the native app. Native MediaStore behavior still needs device-level verification.

## Security and privacy

- **No backend or telemetry**: the app connects directly to `https://karachan.org` / `https://www.karachan.org` inside an Android WebView, disables WebView usage metrics, and disables Android backups.
- **Native bridge isolation**: `KaraSaver` and `KaraHost` require a per-launch random token injected only at document start; file saves validate extensions (no SVG), magic bytes, filename characters, size, and concurrency in native code.
- **WebView `localStorage`**: bookmarks, saved reading position, and seen-post history live in WebView `localStorage` for `karachan.org`, which same-origin site scripts can read or clear (they cannot access the native bridges or gallery files).
- **Official builds**: only download APKs from [GitHub Releases](https://github.com/lurkilurki/karachan-feed/releases), signed with the private release keystore (kept outside this repository). Verify the APK SHA-256 and signing certificate fingerprint listed under **Download**.

## License

Released under the [GNU General Public License v3.0](LICENSE).
