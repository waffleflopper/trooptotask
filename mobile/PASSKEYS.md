# Passkeys in the app

The site has no passkey sign-in today. The code has no WebAuthn or passkey use. So the site needs passkeys first, and the app steps below come on top. Nothing here is set up in the trial.

## Do they work in Capacitor's web view?

**iOS.** Yes, but only after the app and the site are linked. Apple's [Supporting passkeys](https://developer.apple.com/documentation/authenticationservices/supporting-passkeys) says, "To authenticate using passkeys in a WKWebView web view, configure your service's relying party identifier as an associated domain in your app." Capacitor uses WKWebView. Its docs have no passkey page. Safari and the Home Screen web app need no app linking.

**Android.** Not by default. Android's [Credential Manager for WebView](https://developer.android.com/identity/sign-in/credential-manager-webview) guide requires the app to switch WebView passkey support on. The `@capacitor/android` 9.2.0 package contains no code that does (checked by searching it).

Neither has been tried on a device.

## iOS, what to add later

**Apple account.** Join the paid Apple Developer Program. A free account [cannot use Associated Domains](https://developer.apple.com/help/account/reference/supported-capabilities-ios). Note the Team ID. Settle the final bundle ID first, because it appears below.

**On the site**

1. Add passkey registration and sign-in with relying party ID `trooptotask.org`.
2. Serve `https://trooptotask.org/.well-known/apple-app-site-association` with no file extension, over HTTPS, with **no redirect**. Today that address redirects to the sign-in page, so the auth guard or static hosting must let it through.

```json
{
	"webcredentials": {
		"apps": ["TEAMID.your.bundle.id"]
	}
}
```

**In the app**

1. In Xcode, target App, Signing & Capabilities, **+ Capability**, **Associated Domains**.
2. Add `webcredentials:trooptotask.org`.
3. Commit the entitlements file Xcode creates.

Apple fetches the file through its own cache, so a change can take up to a day to arrive. For testing, Apple's [Supporting associated domains](https://developer.apple.com/documentation/xcode/supporting-associated-domains) describes a developer mode that skips the cache.

**Also wanted, links that open the app.** Invite and setup emails open Safari today. Opening them in the app needs an `applinks` entry in the same file, `applinks:trooptotask.org` in the app, and code that sends the tapped address to the web view. Capacitor's [deep links guide](https://capacitorjs.com/docs/guides/deep-links) covers the first two and shows the App plugin for the third. Because this app loads the remote site, expect that last part to be native code or a change to the site (inferred).

## Android, what to add later

1. Add `androidx.webkit` and `androidx.credentials` to the app.
2. Check `WebViewFeature.WEB_AUTHENTICATION`, then call `WebSettingsCompat.setWebAuthenticationSupport(...)` with `WEB_AUTHENTICATION_SUPPORT_FOR_APP` on Capacitor's web view.
3. Serve `https://trooptotask.org/.well-known/assetlinks.json` with the package name and the signing certificate's SHA-256.

The Android guide says conditional (autofill-style) sign-in is not available in WebView.
