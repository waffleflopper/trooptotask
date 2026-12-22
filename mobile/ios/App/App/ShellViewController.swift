import Capacitor
import UIKit
import WebKit

/// Adds what Capacitor's configuration cannot: swipe back, a native screen with a
/// Try again button when the site does not load, and keeping the site's own
/// new-window links inside the app.
final class ShellViewController: CAPBridgeViewController {
    // The web view holds its navigation delegate weakly, so this keeps it alive.
    private var shellDelegate: ShellDelegate?

    override func capacitorDidLoad() {
        guard let webView = webView,
              let capacitorDelegate = webView.navigationDelegate as? (WKNavigationDelegate & WKUIDelegate),
              let startURL = bridge?.config.appStartServerURL
        else { return }

        webView.allowsBackForwardNavigationGestures = true

        let screen = LoadingScreen()
        screen.translatesAutoresizingMaskIntoConstraints = false
        webView.addSubview(screen)
        NSLayoutConstraint.activate([
            screen.leadingAnchor.constraint(equalTo: webView.leadingAnchor),
            screen.trailingAnchor.constraint(equalTo: webView.trailingAnchor),
            screen.topAnchor.constraint(equalTo: webView.topAnchor),
            screen.bottomAnchor.constraint(equalTo: webView.bottomAnchor)
        ])

        let handler = ShellDelegate(forwardingTo: capacitorDelegate, screen: screen, startURL: startURL)
        screen.onRetry = { [weak handler, weak webView] in
            guard let handler = handler, let webView = webView else { return }
            handler.retry(in: webView)
        }
        webView.navigationDelegate = handler
        webView.uiDelegate = handler
        shellDelegate = handler
    }
}

/// Sits between the web view and Capacitor. Anything it does not handle goes to
/// Capacitor, which still decides which links stay in the app.
private final class ShellDelegate: NSObject {
    private let capacitor: WKNavigationDelegate & WKUIDelegate
    private let screen: LoadingScreen
    private let startURL: URL
    private var failedURL: URL?

    init(forwardingTo capacitor: WKNavigationDelegate & WKUIDelegate, screen: LoadingScreen, startURL: URL) {
        self.capacitor = capacitor
        self.screen = screen
        self.startURL = startURL
        super.init()
    }

    // Events this class does not implement go straight to Capacitor.
    override func responds(to aSelector: Selector!) -> Bool {
        super.responds(to: aSelector) || capacitor.responds(to: aSelector)
    }

    override func forwardingTarget(for aSelector: Selector!) -> Any? {
        capacitor.responds(to: aSelector) ? capacitor : super.forwardingTarget(for: aSelector)
    }
}

@MainActor
extension ShellDelegate: WKNavigationDelegate {
    func retry(in webView: WKWebView) {
        screen.showLoading()
        webView.load(URLRequest(url: failedURL ?? startURL))
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        failedURL = nil
        screen.isHidden = true
        capacitor.webView?(webView, didCommit: navigation)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        screen.isHidden = true
        capacitor.webView?(webView, didFinish: navigation)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        capacitor.webView?(webView, didFail: navigation, withError: error)
        show(error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        capacitor.webView?(webView, didFailProvisionalNavigation: navigation, withError: error)
        show(error)
    }

    // A server error (500 and up) counts as the site failing to load.
    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        guard navigationResponse.isForMainFrame,
              let response = navigationResponse.response as? HTTPURLResponse,
              response.statusCode >= 500
        else { return .allow }

        failedURL = response.url
        screen.showFailure()
        return .cancel
    }

    private func show(_ error: Error) {
        let error = error as NSError
        // A newer navigation replacing this one, or WebKit handing the URL
        // elsewhere (error 102), is not a failure.
        if error.domain == NSURLErrorDomain && error.code == NSURLErrorCancelled { return }
        if error.domain == "WebKitErrorDomain" && error.code == 102 { return }

        failedURL = error.userInfo[NSURLErrorFailingURLErrorKey] as? URL
        screen.showFailure()
    }
}

@MainActor
extension ShellDelegate: WKUIDelegate {
    // Capacitor sends every new-window link to Safari, which does not share the
    // app's sign-in. The site's own links, such as a stored training
    // certificate, load here instead.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        let url = navigationAction.request.url
        if url?.scheme == startURL.scheme && url?.host == startURL.host && url?.port == startURL.port {
            webView.load(navigationAction.request)
            return nil
        }
        return capacitor.webView?(webView, createWebViewWith: configuration, for: navigationAction, windowFeatures: windowFeatures) ?? nil
    }
}

/// Covers the web view with a spinner until the first page arrives, and with a
/// message and a Try again button when a page fails.
private final class LoadingScreen: UIView {
    var onRetry: (() -> Void)?

    private let spinner = UIActivityIndicatorView(style: .large)
    private let failure = UIStackView()

    init() {
        super.init(frame: .zero)
        backgroundColor = UIColor(named: "SiteBackground") ?? .systemBackground

        let title = label("Can't reach TroopToTask", style: .title2, color: .label)
        let detail = label("Check your connection, then try again.", style: .body, color: .secondaryLabel)

        var buttonStyle = UIButton.Configuration.filled()
        buttonStyle.title = "Try again"
        buttonStyle.buttonSize = .large
        let button = UIButton(configuration: buttonStyle, primaryAction: UIAction { [weak self] _ in
            self?.onRetry?()
        })

        failure.axis = .vertical
        failure.alignment = .center
        failure.spacing = 16
        failure.addArrangedSubview(title)
        failure.addArrangedSubview(detail)
        failure.addArrangedSubview(button)

        for view in [spinner, failure] as [UIView] {
            view.translatesAutoresizingMaskIntoConstraints = false
            addSubview(view)
            NSLayoutConstraint.activate([
                view.centerXAnchor.constraint(equalTo: centerXAnchor),
                view.centerYAnchor.constraint(equalTo: centerYAnchor)
            ])
        }
        failure.widthAnchor.constraint(lessThanOrEqualTo: widthAnchor, constant: -48).isActive = true

        showLoading()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not used")
    }

    func showLoading() {
        isHidden = false
        failure.isHidden = true
        spinner.startAnimating()
    }

    func showFailure() {
        isHidden = false
        failure.isHidden = false
        spinner.stopAnimating()
    }

    private func label(_ text: String, style: UIFont.TextStyle, color: UIColor) -> UILabel {
        let label = UILabel()
        label.text = text
        label.font = .preferredFont(forTextStyle: style)
        label.adjustsFontForContentSizeCategory = true
        label.textColor = color
        label.textAlignment = .center
        label.numberOfLines = 0
        return label
    }
}
