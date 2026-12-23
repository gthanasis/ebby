import SwiftUI

@main
struct EbbyApp: App {
    @State private var api = API()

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
                    }
                }
            }
            .environment(api)
        }
    }
}
