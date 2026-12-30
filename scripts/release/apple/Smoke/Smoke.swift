import SwiftUI

#if !DEBUG
import Wink
#endif

@main struct Smoke: App {
    var body: some Scene {
        WindowGroup {
            Text("Smoke").task {
                #if DEBUG
                // Deliberately no import or API call: linking alone starts the overlay.
                for _ in 0..<40 {
                    try? await Task.sleep(for: .milliseconds(250))
                    let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene
                    let visible =
                        scene?.windows.contains { window in
                            window.subviews.contains { !$0.isHidden && String(reflecting: type(of: $0)).contains("PassThroughView") }
                        } == true
                    guard visible, UIFont(name: "Inter-Medium", size: 12) != nil
                    else { continue }
                    try? "PASS".write(
                        to: URL.documentsDirectory.appendingPathComponent("smoke.log"),
                        atomically: true,
                        encoding: .utf8
                    )
                    break
                }
                #else
                Wink.screen(metadata: ["screen": "test"])
                _ = Wink.config
                #endif
            }
        }
    }
}
