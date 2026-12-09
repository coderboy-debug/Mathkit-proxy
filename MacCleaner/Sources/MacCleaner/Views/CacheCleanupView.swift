import SwiftUI

struct CacheCleanupView: View {
    @ObservedObject var viewModel: CacheCleanupViewModel
    @ObservedObject var settingsViewModel: SettingsViewModel

    @State private var showCleanConfirmation = false
    @State private var showEmptyTrashConfirmation = false

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    SectionHeader(
                        "Cache Cleanup",
                        subtitle: viewModel.scanResult.map { "Letzter Scan: \($0.scannedAt.formatted(date: .abbreviated, time: .shortened))" }
                    )

                    summaryArea
                    targetTable

                    if let cleanupResult = viewModel.cleanupResult {
                        GroupBox {
                            HStack(spacing: 12) {
                                Image(systemName: "trash.circle")
                                    .font(.title2)
                                    .foregroundStyle(.tint)
                                Text("\(cleanupResult.movedToTrashCount) Dateien (\(cleanupResult.formattedSize)) wurden in den Papierkorb verschoben.")
                                if cleanupResult.skippedCount > 0 {
                                    Text("\(cleanupResult.skippedCount) übersprungen.")
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                            }
                        }
                    }
                }
                .padding(24)
            }
        }
        .toolbar {
            ToolbarItemGroup {
                Button {
                    Task { await viewModel.scan() }
                } label: {
                    Label("Scan", systemImage: "magnifyingglass")
                }
                .disabled(viewModel.isScanning || viewModel.isCleaning)

                Button(role: .destructive) {
                    showCleanConfirmation = true
                } label: {
                    Label("Clean", systemImage: "trash")
                }
                .disabled(!viewModel.hasCleanableFiles || viewModel.isScanning || viewModel.isCleaning)
            }
        }
        .confirmationDialog(
            "Cache-Dateien in den Papierkorb verschieben?",
            isPresented: $showCleanConfirmation,
            titleVisibility: .visible
        ) {
            Button("In Papierkorb verschieben", role: .destructive) {
                Task {
                    let didClean = await viewModel.cleanScannedFiles()
                    if didClean && settingsViewModel.emptyTrashAfterCleaning {
                        showEmptyTrashConfirmation = true
                    }
                }
            }
            Button("Abbrechen", role: .cancel) {}
        } message: {
            Text(cleanConfirmationMessage)
        }
        .confirmationDialog(
            "Papierkorb wirklich leeren?",
            isPresented: $showEmptyTrashConfirmation,
            titleVisibility: .visible
        ) {
            Button("Papierkorb leeren", role: .destructive) {
                Task { await viewModel.emptyTrash() }
            }
            Button("Abbrechen", role: .cancel) {}
        } message: {
            Text("Diese Aktion entfernt die Inhalte des Benutzer-Papierkorbs dauerhaft.")
        }
        .errorAlert(message: $viewModel.errorMessage)
        .informationAlert(title: "Papierkorb", message: $viewModel.trashMessage)
    }

    @ViewBuilder
    private var summaryArea: some View {
        if viewModel.isScanning {
            ProgressView("Cache-Ordner werden gescannt ...")
                .controlSize(.large)
                .frame(maxWidth: .infinity, minHeight: 120)
        } else if let result = viewModel.scanResult {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 220), spacing: 16)], spacing: 16) {
                MetricCard(title: "Dateien", value: "\(result.fileCount)", systemImage: "doc")
                MetricCard(title: "Gesamtgröße", value: result.formattedSize, systemImage: "externaldrive")
                MetricCard(title: "Zielordner", value: "\(result.targetSummaries.count)", systemImage: "folder")
            }
        } else {
            ContentUnavailableView(
                "Kein Cache-Scan",
                systemImage: "trash",
                description: Text("Scan ermittelt bereinigbare Cache- und Log-Dateien im Benutzerordner.")
            )
            .frame(minHeight: 220)
        }
    }

    @ViewBuilder
    private var targetTable: some View {
        if let result = viewModel.scanResult, !result.targetSummaries.isEmpty {
            Table(result.targetSummaries) {
                TableColumn("Ordner") { summary in
                    Text(summary.name)
                        .lineLimit(1)
                }
                TableColumn("Dateien") { summary in
                    Text("\(summary.fileCount)")
                        .monospacedDigit()
                }
                TableColumn("Größe") { summary in
                    Text(summary.formattedSize)
                        .monospacedDigit()
                }
                TableColumn("Pfad") { summary in
                    Text(summary.path)
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .foregroundStyle(.secondary)
                }
            }
            .frame(minHeight: 260)
        }
    }

    private var cleanConfirmationMessage: String {
        guard let result = viewModel.scanResult else {
            return "Es gibt keine gescannten Dateien."
        }
        return "\(result.fileCount) Dateien mit \(result.formattedSize) werden in den Papierkorb verschoben."
    }
}
