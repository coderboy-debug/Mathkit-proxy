import SwiftUI

@main
struct MacCleanerApp: App {
    @StateObject private var settingsViewModel = SettingsViewModel()
    @StateObject private var dashboardViewModel = DashboardViewModel()
    @StateObject private var cacheCleanupViewModel = CacheCleanupViewModel()
    @StateObject private var largeFilesViewModel = LargeFilesViewModel()
    @StateObject private var storageAnalysisViewModel = StorageAnalysisViewModel()

    var body: some Scene {
        WindowGroup("Mac Cleaner") {
            ContentView(
                settingsViewModel: settingsViewModel,
                dashboardViewModel: dashboardViewModel,
                cacheCleanupViewModel: cacheCleanupViewModel,
                largeFilesViewModel: largeFilesViewModel,
                storageAnalysisViewModel: storageAnalysisViewModel
            )
            .preferredColorScheme(settingsViewModel.colorScheme)
            .frame(minWidth: 980, minHeight: 640)
        }
        .windowStyle(.titleBar)
        .windowToolbarStyle(.unified)
    }
}
