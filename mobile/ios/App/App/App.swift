import SwiftUI
import Capacitor

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        WindowGroup {
            CapacitorView()
                // The web view stays inside the notch and home bar, so the site's own
                // inset padding reads zero and the status bar always contrasts with the
                // strip behind it. The keyboard is left to the web view.
                .ignoresSafeArea(.keyboard)
                .background(Color("SiteBackground").ignoresSafeArea())
                .onOpenURL { url in
                    SceneDelegateProxy.shared.handle(openURL: url)
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    SceneDelegateProxy.shared.handle(userActivity: activity)
                }
        }
    }
}
