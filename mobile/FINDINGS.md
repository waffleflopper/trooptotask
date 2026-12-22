# Findings before the trial

**Recommendation.** Don't submit this shell to the App Store as it is (inferred). Use it to judge how the screens feel on a phone, then pick an option below.

Labels used here are **V** (verified in docs, code or a public request) and **I** (inferred, not proven).

## One thing that changed the question

The site can already be added to the Home Screen. It has a web app manifest, an offline page and notch spacing, and production serves them (**V**). A store app has to do something that the Home Screen version does not.

## Risks of loading the live site

- Capacitor says `server.url` is [not intended for use in production](https://capacitorjs.com/docs/config) (**V**).
- Every web deploy changes the app with no Apple review. A change that adds or alters features this way could be treated as breaking guideline 2.5.2 (**I**).
- Nothing works without a connection. A site outage is an app outage (**V**). The site's offline page probably does not run inside the app, so the app has its own screen (**I**).
- Downloads and Print probably do nothing in the app (**I**, from Capacitor's source and the site's use of `blob:` downloads and `window.print()`).
- Documents that open after a short wait may be blocked as pop-ups (**I**).
- Links in email open Safari, which has its own sign-in (**I**). Passkeys would need [more work](PASSKEYS.md) (**V**).
- The page gets Capacitor's bridge. Its limits are in the [README](README.md#what-this-app-does). A compromised page could reach it (**I**).

## What Apple's guidelines say

[App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/), last updated October 16, 2026 (**V**).

- **4.2.** An app should "elevate it beyond a repackaged website". **4.2.2** says apps should not primarily be web clippings. This shell is at high risk of rejection (**I**).
- **5.1.1(v).** "If your app supports account creation, you must also offer account deletion within the app." The site asks people to email for deletion. This blocks any store option until fixed (**I**).
- **2.1.** Review needs a working demo account with data that is not real (**V**).
- [Unlisted distribution](https://developer.apple.com/support/unlisted-app-distribution/) still goes through App Review (**V**). So does the first external [TestFlight](https://developer.apple.com/testflight/) build (**V**).

## Options

Effort is a relative judgement (**I**), not a schedule.

| Option                                                                                                                                  | Effort              | Choose it if the trial shows                                                                                                                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Home Screen web app** (already live)                                                                                               | None                | It does as well as the trial app, and you don't need a store listing.                                                                                                                                 |
| **B. This shell plus native features**: downloads and sharing, print, links that open the app, later push; account deletion on the site | Medium              | Screens feel right, and the failures are mostly downloads, print and links. Apple may still refuse it under 4.2.                                                                                      |
| **C. Capacitor with the screens bundled in the app**, talking to an API                                                                 | Large to very large | Apple refuses B, or people need it offline. Today the site is built on the server, with 82 pages, 84 page server files, 26 of them taking form posts (**V**), so this is a rewrite of how data moves. |
| **D. Native SwiftUI app**                                                                                                               | Very large          | Scrolling, keyboard or gestures feel wrong in both the trial app and Safari, and the site cannot be fixed to feel right.                                                                              |

## How to read the result

1. Screens feel bad in Safari too. Fix the site first.
2. Good in both, no store needed. Choose A.
3. Good in both, store needed. Try B, and expect to argue 4.2 with real native features.
4. Rejected under 4.2, or offline matters. Plan C or D.

The trial cannot show whether Apple will accept an app. Only a submission can.
