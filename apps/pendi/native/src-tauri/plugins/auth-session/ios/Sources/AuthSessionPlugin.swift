import AuthenticationServices
import Tauri
import UIKit
import WebKit

private struct AuthenticateArgs: Decodable {
    let url: String
}

class AuthSessionPlugin: Plugin, ASWebAuthenticationPresentationContextProviding {
    private weak var webview: WKWebView?
    private var session: ASWebAuthenticationSession?
    private var presentationWindow: UIWindow?

    override func load(webview: WKWebView) {
        self.webview = webview
    }

    @objc func authenticate(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(AuthenticateArgs.self)
        guard let url = URL(string: args.url),
              ["https", "http"].contains(url.scheme?.lowercased() ?? ""),
              url.host != nil else {
            invoke.reject("Sign-in couldn’t start. Try again, or use your email.")
            return
        }

        DispatchQueue.main.async {
            guard self.session == nil else {
                invoke.reject("Finish or close the current sign-in first.")
                return
            }
            guard let window = self.webview?.window else {
                invoke.reject("Sign-in couldn’t open. Try again, or use your email.")
                return
            }
            self.presentationWindow = window
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: "pendi") { [weak self] callback, error in
                DispatchQueue.main.async {
                    self?.session = nil
                    self?.presentationWindow = nil
                    if let error = error as? ASWebAuthenticationSessionError,
                       error.code == .canceledLogin {
                        invoke.resolve(["cancelled": true])
                    } else if let callback = callback,
                              callback.scheme == "pendi",
                              callback.host == "auth",
                              callback.path == "/callback" {
                        invoke.resolve(["callbackUrl": callback.absoluteString])
                    } else {
                        invoke.reject("Sign-in didn’t finish. Try again, or use your email.")
                    }
                }
            }
            session.presentationContextProvider = self
            self.session = session
            if !session.start() {
                self.session = nil
                self.presentationWindow = nil
                invoke.reject("Sign-in couldn’t open. Try again, or use your email.")
            }
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        presentationWindow ?? ASPresentationAnchor()
    }
}

@_cdecl("init_plugin_auth_session")
func initPlugin() -> Plugin {
    AuthSessionPlugin()
}
