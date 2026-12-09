import SwiftUI

struct ContentView: View {
    @ObservedObject var settingsViewModel: SettingsViewModel
    @ObservedObject var dashboardViewModel: DashboardViewModel
    @ObservedObject var cacheCleanupViewModel: CacheCleanupViewModel
    @ObservedObject var largeFilesViewModel: LargeFilesViewModel
    @ObservedObject var storageAnalysisViewModel: StorageAnalysisViewModel

    private var selectionBinding: Binding<AppSection> {
        Binding(
            get: { settingsViewModel.lastSelectedSection },
            set: { settingsViewModel.lastSelectedSection = $0 }
        )
    }

    var body: some View {
        NavigationSplitView {
            List(AppSection.allCases, selection: selectionBinding) { section in
                Label(section.title, systemImage: section.systemImage)
                    .tag(section)
            }
            .navigationTitle("Mac Cleaner")
            .navigationSplitViewColumnWidth(min: 190, ideal: 220)
        } detail: {
            selectedView
                .navigationTitle(settingsViewModel.lastSelectedSection.title)
                .background(settingsViewModel.lastSelectedSection == .dashboard ? Color.red.opacity(0.2) : settingsViewModel.lastSelectedSection == .cacheCleanup ? Color.green.opacity(0.2) : settingsViewModel.lastSelectedSection == .largeFiles ? Color.blue.opacity(0.2) : settingsViewModel.lastSelectedSection == .storageAnalysis ? Color.yellow.opacity(0.2) : Color.gray.opacity(0.2))
        }
        .onChange(of: settingsViewModel.lastSelectedSection) { newValue in
            print("Selection changed to: \(newValue)")
        }
        .task {
            await dashboardViewModel.refreshIfNeeded()
        }
        .task(id: settingsViewModel.automaticScansEnabled) {
            guard settingsViewModel.automaticScansEnabled else {
                return
            }

            await runAutomaticScans()

            while !Task.isCancelled {
                do {
                    try await Task.sleep(for: .seconds(86_400))
                } catch {
                    return
                }

                await runAutomaticScans()
            }
        }
    }

    @ViewBuilder
    private var selectedView: some View {
        switch settingsViewModel.lastSelectedSection {
        case .dashboard:
            DashboardView(viewModel: dashboardViewModel)
        case .cacheCleanup:
            CacheCleanupView(
                viewModel: cacheCleanupViewModel,
                settingsViewModel: settingsViewModel
            )
        case .largeFiles:
            LargeFilesView(viewModel: largeFilesViewModel)
        case .storageAnalysis:
            StorageAnalysisView(viewModel: storageAnalysisViewModel)
        case .settings:
            SettingsView(viewModel: settingsViewModel)
        }
    }

    private func runAutomaticScans() async {
        await dashboardViewModel.refresh()
        await cacheCleanupViewModel.scan()
        await largeFilesViewModel.scan()
        await storageAnalysisViewModel.analyze()
    }
}
