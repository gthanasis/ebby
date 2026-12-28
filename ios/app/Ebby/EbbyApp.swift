import SwiftUI
import WidgetKit

@main
struct EbbyApp: App {
    @State private var api = API()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            Group {
                if api.needsSignIn {
                    SignInView()
                } else {
                    TabView {
                        Tab("Month", systemImage: "calendar") { MonthView() }
                        Tab("Spending", systemImage: "chart.pie") { SpendingView() }
                        Tab("Kept", systemImage: "chart.bar") { KeptView() }
                        Tab("ebby", systemImage: "sparkles") { AssistantView() }
                    }
                }
            }
            .environment(api)
            // Leaving the app, the widget catches up with whatever was just seen or changed.
            .onChange(of: phase) { _, now in if now == .background { WidgetCenter.shared.reloadAllTimelines() } }
        }
    }
}
