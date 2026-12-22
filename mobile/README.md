# TroopToTask iPhone trial

This is a small iPhone app that shows the live site, https://trooptotask.org. It exists to answer one question. Is a thin app like this good enough for the App Store, or do we need something else?

It is a trial and not a release. Nobody has built it on a Mac yet. It was written on Linux, so your first build is the first real one.

- Test notes go in the [checklist](#15-minute-checklist) at the bottom.
- Risks and options are in [FINDINGS.md](FINDINGS.md).
- Passkeys are in [PASSKEYS.md](PASSKEYS.md).

**The trial uses your live data.** Look, don't change things, unless it is work you would do anyway.

## Before you start (do this the night before)

1. **Check the Mac.** Apple menu, then About This Mac. You need both of these.
   - Chip says **Apple M…**. Xcode 27 [does not run on Intel Macs](https://developer.apple.com/documentation/xcode-release-notes/xcode-27-release-notes).
   - macOS is **Tahoe 26.6 or later**. If not, update in System Settings, General, Software Update.
2. **Install Xcode 27** from the Mac App Store. It is a very large download, so start it early. Open it once, accept the license, and tick **iOS** when it asks which platforms to install.
3. **Install Node 24 or later** from https://nodejs.org (the macOS installer).
4. **Have your Apple Account** (the email and password you use for the App Store) ready.
5. **Check the iPhone.** Running from Xcode 27 needs **iOS 17 or later**. Have a cable that carries data.

## Get the code

Open the Terminal app. If TroopToTask is already on the Mac, go to its folder and run

```sh
git fetch origin
git switch spike/ios-trial-app
git pull
```

If it is not on the Mac, open the repository on GitHub, press **Code**, copy the address, then run

```sh
git clone <the address you copied> trooptotask
cd trooptotask
git switch spike/ios-trial-app
```

## Build and open

From the repository folder

```sh
cd mobile
npm ci
npm run sync
npm run open
```

`npm run sync` must run before Xcode opens the project. It creates a link Xcode needs. `npm run open` opens the project in Xcode. Wait until the bar at the top stops saying it is resolving packages.

## Run in the simulator

The simulator is a pretend iPhone on your Mac. It needs no account or signing.

1. At the top of Xcode, make sure the scheme says **App**.
2. Click the device name beside it and pick any iPhone simulator.
3. Press the **▶** button (or Command R).

The first build takes a while. You should see a dark screen with an orange T, then a spinner, then the site.

## Run on your own iPhone

### Sign the app with your free account

1. Xcode menu, **Settings**, **Accounts** (newer versions may call it Apple Accounts). Press **+** and sign in.
2. In the left sidebar click the blue **App** project at the top, then the **App** target, then **Signing & Capabilities**.
3. Tick **Automatically manage signing** and choose your name, marked **(Personal Team)**, as the team.

Xcode writes your team ID into `ios/App/App.xcodeproj/project.pbxproj`. Do not commit that change.

### Turn on Developer Mode and run

1. Plug the iPhone into the Mac, unlock it, and tap **Trust This Computer**.
2. In Xcode pick your iPhone from the device list.
3. On the iPhone open **Settings, Privacy & Security, Developer Mode**. Turn it on and restart. After the restart tap **Enable** and enter your passcode. [Apple's instructions](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device) explain that the switch only appears after the phone has met Xcode.
4. Press **▶**. If macOS asks for your login password to use a signing key, enter it and choose **Always Allow**.
5. If the iPhone says **Untrusted Developer**, open **Settings, General, VPN & Device Management**, tap your developer profile and trust it. Press **▶** again.

After that the app stays on the phone and opens without the cable.

## Limits of a free account

From [Apple's comparison of memberships](https://developer.apple.com/support/compare-memberships/).

- The app **stops opening after 7 days**. Plug in and press ▶ again.
- At most 3 apps like this on one device, 3 test devices, and 10 app IDs. Device and app ID registrations also expire after 7 days.
- No TestFlight and no App Store. Those need the paid Apple Developer Program, 99 USD a year.
- No Associated Domains, so [no passkeys and no links opening the app](PASSKEYS.md).

## If something goes wrong

| You see                                                            | Do this                                                                                                           |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| Xcode will not install                                             | Check the chip and macOS version above.                                                                           |
| `xcodebuild requires Xcode` or an `xcode-select` error             | `sudo xcode-select -s /Applications/Xcode.app/Contents/Developer`, then try again.                                |
| `Missing package product 'CapApp-SPM'` or packages fail to resolve | Quit Xcode. In `mobile/` run `npm ci && npm run sync && npm run open`. Then File, Packages, Reset Package Caches. |
| No iPhone simulators, or "iOS is not installed"                    | Xcode, Settings, Components, then download the iOS platform.                                                      |
| `Signing for "App" requires a development team`                    | Choose your Personal Team (above).                                                                                |
| `Failed to register bundle identifier`                             | In Signing & Capabilities change the Bundle Identifier to `org.trooptotask.trial.x1` (any short ending).          |
| No Developer Mode switch on the phone                              | Keep it plugged in, open Window, Devices and Simulators in Xcode, then look again.                                |
| The app no longer opens after a week                               | Press ▶ again with the phone plugged in.                                                                          |
| A compile error in `ShellViewController.swift`                     | Use the fallback below and send the error text back.                                                              |

**Fallback.** In `ios/App/App/CapacitorView.swift` change `ShellViewController()` to `CAPBridgeViewController()`. Select `ShellViewController.swift`, and in the right-hand File inspector untick **App** under Target Membership. The app then runs without the Try again screen and swipe back, and training certificates open in Safari.

## What this app does

- Loads https://trooptotask.org. Only that host stays inside the app. Links to anywhere else open in Safari, Mail or Phone.
- Shows **Can't reach TroopToTask** with a **Try again** button when a page does not load or the server returns an error.
- Keeps the page clear of the notch and home bar. The strips and status bar follow the iPhone's light or dark setting.
- iPhone only, upright and sideways.

No analytics, no push, no secrets, and no Capacitor plugins from npm. Capacitor's own core covers outside links, the launch screen covers the splash, and the try-again screen is one Swift file.

**What the web page can reach.** Capacitor adds a `window.Capacitor` bridge to the page it loads. Capacitor accepts messages from it only from the main frame of trooptotask.org or the app's own pages. The three built-in plugins that can be switched off are off (native HTTP, cookie access and system bars). Two cannot be switched off. One forwards the page's console messages to Xcode's debug log. The other lets the page change which folder inside the app is served as local files, and reload. Since the app loads the remote site, we found nothing a page gains from that beyond a reload. This comes from reading Capacitor's source, not from testing on a phone.

The app allows only HTTPS and keeps iOS's normal certificate checks.

## 15-minute checklist

Do this on the iPhone, on your live data. **Look, don't change.** Open forms, then cancel.

"May fail" means reading the code suggests it will not work in this app. It is what the trial is checking.

| #   | Try this                                                                                                | Good looks like                                                                                                                                                               | OK? | Notes |
| --- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ----- |
| 1   | Sign in                                                                                                 | Works. A saved password may need the Passwords key above the keyboard.                                                                                                        |     |       |
| 2   | Swipe the app away, reopen (within 24 hours)                                                            | Still signed in.                                                                                                                                                              |     |       |
| 3   | Dashboard                                                                                               | Fits the screen. Nothing under the notch or home bar.                                                                                                                         |     |       |
| 4   | Calendar, scroll both ways                                                                              | Smooth. Names and headings stay put.                                                                                                                                          |     |       |
| 5   | Personnel, open a person                                                                                | Readable, taps land first time.                                                                                                                                               |     |       |
| 6   | Training                                                                                                | Same.                                                                                                                                                                         |     |       |
| 7   | Turn the phone sideways and back                                                                        | Layout follows. Tabs move to the left side.                                                                                                                                   |     |       |
| 8   | Open a form, tap several fields, cancel                                                                 | The keyboard never hides the field.                                                                                                                                           |     |       |
| 9   | Go back with the arrow, then swipe from the left edge                                                   | Both return. No blank page.                                                                                                                                                   |     |       |
| 10  | Import: pick a file, stop before confirming. Upload: Take Photo, then cancel                            | Picker and camera open.                                                                                                                                                       |     |       |
| 11  | Download or export something (Settings, data export; or an import template)                             | A file you can save. **May fail** with nothing happening.                                                                                                                     |     |       |
| 12  | Press a Print button (training reports, DA 6)                                                           | A print sheet. **May fail** with nothing happening.                                                                                                                           |     |       |
| 13  | On the sign-in page, Privacy, then the email link. Or a source link on an event                         | Mail or Safari opens. The app is where you left it.                                                                                                                           |     |       |
| 14  | Open a personnel document and a training certificate                                                    | It shows, in the app or Safari. **May fail** with nothing happening.                                                                                                          |     |       |
| 15  | Tap a TroopToTask link in an old email                                                                  | Opens in Safari, not the app. That is expected. An unused invite or setup link is used up when opened, so leave those alone.                                                  |     |       |
| 16  | Quit the app. Airplane mode on. Open it. Then airplane off, Try again                                   | A "Can't reach" screen, then the site. Never blank.                                                                                                                           |     |       |
| 17  | Airplane mode while a page is already open, then tap a tab                                              | A clear message, not a frozen or blank page.                                                                                                                                  |     |       |
| 18  | Switch the iPhone between light and dark                                                                | App and clock stay readable. A light strip above the dark sign-in header is expected. If the in-app theme differs from the phone's, the top and bottom strips will not match. |     |       |
| 19  | **Compare.** In Safari open trooptotask.org, Share, Add to Home Screen. Repeat 3, 4, 7, 11 and 12 there | Note which one feels better.                                                                                                                                                  |     |       |

**Overall.** Would you hand this to a member of your unit? What annoyed you most?

&nbsp;

&nbsp;
