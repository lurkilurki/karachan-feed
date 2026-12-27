# Karachan 2.8 — Ultrareview

**Review date:** 27 December 2026  
**Production baseline:** `wersja-2.8` at `47c28837bebf94cf7341e77e69540e3b8895bdaf`  
**Review/fix branch:** `review/ultrareview-2026-12-27`  
**Status:** Findings below were checked against the source. Fixes are committed to the review branch and are not on the production branch unless merged.

## Executive summary

The review found **three user-visible functional defects** and **one feed-lifecycle cleanup defect** in the 2.8 source. The fixes and targeted regression tests are on the review branch.

1. Older WebViews could throw during swipe release because the handler used `Array.prototype.at()`.
2. Random mode could fail on older WebViews because it used `Promise.any()`.
3. Opening a numbered board URL such as `/s/1.html` did not show that page; the app silently loaded the board's first page instead.
4. Replacing a feed did not disconnect its pagination `IntersectionObserver`, leaving old observer targets/callbacks alive longer than needed.

The existing 2.8 CI run passed the headless feed suite and Android debug build. This review branch expands coverage to simulate the missing WebView APIs, test numbered-page deep links and observer cleanup, run on pull requests, and assemble both debug and minified release variants. **The review-branch verification for code/test/workflow commit `dbb4ee40612f688a05b836de60218d101e922614` completed successfully: the feed regression suite passed, and Gradle assembled both debug and minified release variants. See [GitHub Actions run 52133102278](https://github.com/aleksandermaciejewski688-spec/karachan-feed/actions/runs/52133102278). The later `ULTRAREVIEW.md`-only commit does not change the app or tests.**

No confirmed high-severity security defect was identified in the reviewed paths. This is a source review plus automated browser/build verification, not a claim that the app has been exercised on every Android/WebView combination.

## Findings and fixes

### F-01 — Swipe release used an unsupported array API

**Severity:** Medium  
**Status:** Fixed on review branch  
**Code:** `app/src/main/assets/feed.js`, swipe `release` handler (baseline around line 898)

The handler read the final touch sample using `done.moves.at(-1)`. The rest of the app contains compatibility handling for older Android WebViews, but this call requires `Array.prototype.at()`. Chromium added it in Chrome 92; a WebView without it throws from the touch-end handler before the glide/snap logic runs. That can leave a swipe unfinished and the feed between cards.

**Fix:** use `done.moves[done.moves.length - 1]`, which has the same result for the non-empty move list without requiring the newer API.

**Regression test:** the browser test temporarily deletes `Array.prototype.at`, performs a real synthetic touch gesture, checks that the feed settles, checks that no error event was raised, and restores the method.

Compatibility reference: [MDN — Array.prototype.at()](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/at) (Chrome support from 92).

### F-02 — Random mode depended on Promise.any()

**Severity:** Medium  
**Status:** Fixed on review branch  
**Code:** `app/src/main/assets/feed.js`, `randomPosts()` (baseline around line 1278)

Random mode used `Promise.any()` to return as soon as one board supplied posts. That API is unavailable in Chrome versions before 85. On those WebViews, the initial random-feed request fails with a `TypeError` before it can return posts. This affects the app's random-start path as well as manual switching to random mode.

**Fix:** replaced `Promise.any()` with a small promise coordinator built from `Promise` and `Promise.allSettled()`. It preserves the intended behavior: return shortly after the first usable board responds, allow slower boards another 500 ms to contribute, and wait for all requests when none supplies posts.

**Regression test:** the browser test deletes `Promise.any` before starting a fresh random feed and asserts that random posts still load.

Compatibility reference: [MDN — Promise.any()](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise/any) (Chrome support from 85).

### F-03 — Numbered board deep links silently opened page zero

**Severity:** Medium  
**Status:** Fixed on review branch  
**Code:** `app/src/main/assets/feed.js`, startup URL detection and `showBoard()` (baseline around lines 95–105 and 1650–1685)

The Android manifest accepts links for both supported Karachan hosts, and the feed distinguishes a board URL from the launch page. However, a URL such as `https://karachan.org/s/1.html` was reduced to the board name `s`; the current document was discarded and `showBoard()` fetched `/s/`. A user opening a specific numbered board page therefore landed on a different set of posts with no indication that the requested page had been ignored.

**Fix:** detect numbered board-page paths, pass the loaded document and its page number into `showBoard()`, and retain that starting URL for retry. Normal board-root launch and pull-to-refresh still start at page zero.

**Regression test:** the fake board has different contents at `/s/` and `/s/1.html`; a direct navigation to `/s/1.html` must render its page-specific post.

### F-04 — Feed replacement did not disconnect the pagination observer

**Severity:** Low (lifecycle/performance)  
**Status:** Fixed on review branch  
**Code:** `app/src/main/assets/feed.js`, `showBoard()` teardown

Each feed creates three observers: media proximity, video visibility, and pagination. The feed teardown disconnected the two media observers, but the pagination observer was created outside `makeFeed()` and was not part of its `destroy()` method. Board switches and refreshes could therefore leave an old observed loading card and callback closure retained after that feed was replaced.

**Fix:** the feed state's `destroy()` now also disconnects its own pagination observer. The abort controller still cancels any in-flight request.

**Regression test:** the test harness wraps `IntersectionObserver`, records the first feed's observers, switches boards, and checks that all three were disconnected.

This is a lifecycle leak-prevention fix; the previous code did not demonstrate a user-visible slowdown in the available test environment.

## Verification and coverage

### Existing production-baseline evidence

The 2.8 commit `47c2883` had a successful GitHub Actions run: [run 52128877933](https://github.com/aleksandermaciejewski688-spec/karachan-feed/actions/runs/52128877933). It completed:
- Headless Chrome feed regression tests.
- `./gradlew --no-daemon assembleDebug`.

### Review-branch verification

The review branch adds the following checks:
- Swipe gesture with `Array.prototype.at` removed.
- Fresh random-feed startup with `Promise.any` removed.
- Direct numbered-board-page navigation.
- Pagination-observer teardown on board replacement.
- Pull-request workflow trigger (in addition to push).
- Both `assembleDebug` and `assembleRelease`, so the minified release configuration is compiled too.

Latest run: [GitHub Actions run 52133102278](https://github.com/aleksandermaciejewski688-spec/karachan-feed/actions/runs/52133102278). Its conclusion must be checked before merging; this report intentionally does not mark a pending run as a pass.

## Remaining risks — not confirmed bugs

These are genuine verification gaps, not defects proven by this review:

1. **Native gallery saving is not device-tested.** The Chrome suite uses a mock `KaraSaver`; Android CI compiles Kotlin but does not exercise MediaStore inserts, permissions/ownership, interrupted writes, pending-row cleanup, or real gallery indexing. `MediaSaver.kt` needs Android instrumentation or emulator tests.
2. **The live Karachan site could not be fetched from this review environment.** The browser suite uses synthetic fixtures. The parser depends on site selectors such as `.post`, `.postMessage`, `.dateTime`, and `a[href*="/res/"]`; a site markup change could break parsing even while the fixture suite remains green.
3. **No physical-device performance profiling was possible.** The existing suite checks lazy loading on a 40-post fixture and random-request volume, but it does not measure frame drops, memory, or battery on low-end Android devices. Thread panels parse and construct all returned post rows at once; very large threads deserve profiling despite the use of `content-visibility`.
4. **Host-alias media handling needs live confirmation.** The app allows both `karachan.org` and `www.karachan.org` as page origins, while media URLs are restricted to the exact current origin. If the live site serves a page on one host with absolute media URLs on the other, those media URLs would be discarded. I could not confirm whether the site currently does this, so it is not reported as a verified bug.
5. **The regression suite is Chromium-based, not a matrix of Android System WebView versions.** Deleting individual APIs verifies the repaired code paths, but does not replace testing the actual WebView versions available on supported Android devices.

## Security and reliability notes

The inspected source has several useful protections: exact HTTPS origin checks for the native host, same-origin validation for feed media/thread URLs, rebuilding post markup from a fixed tag/style allowlist, token checks for JavaScript bridge calls, and native media filename/type/signature/size/concurrency checks. These are positive observations, not a formal security certification.

No speculative core rewrite was made. The production fixes are deliberately narrow and each has a targeted regression test.

## Change location

All proposed source, test, and workflow changes are isolated on:

`review/ultrareview-2026-12-27`

They are not merged into `wersja-2.8`. Review the branch and its pull request before merging.
