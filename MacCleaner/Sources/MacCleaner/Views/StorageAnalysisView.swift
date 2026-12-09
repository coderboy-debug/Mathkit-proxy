import Charts
import SwiftUI

struct StorageAnalysisView: View {
    @ObservedObject var viewModel: StorageAnalysisViewModel

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                SectionHeader(
                    "Storage Analysis",
                    subtitle: viewModel.lastAnalysisDate.map { "Letzte Analyse: \($0.formatted(date: .abbreviated, time: .shortened))" }
                )

                if viewModel.isAnalyzing {
                    ProgressView("Ordnergrößen werden im Hintergrund berechnet ...")
                        .controlSize(.large)
                        .frame(maxWidth: .infinity, minHeight: 220)
                } else if viewModel.folders.isEmpty {
                    ContentUnavailableView(
                        "Keine Analyse",
                        systemImage: "chart.bar.xaxis",
                        description: Text("Analyse berechnet die größten Speicherverbraucher im Benutzerordner.")
                    )
                    .frame(minHeight: 260)
                } else {
                    GroupBox {
                        Chart(viewModel.topFoldersForChart) { folder in
                            BarMark(
                                x: .value("Größe", folder.chartValue),
                                y: .value("Ordner", folder.name)
                            )
                            .annotation(position: .trailing) {
                                Text(folder.formattedSize)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .chartLegend(.hidden)
                        .frame(minHeight: 340)
                        .padding(.vertical, 8)
                    }

                    Table(viewModel.folders) {
                        TableColumn("Ordner") { folder in
                            Text(folder.name)
                                .lineLimit(1)
                        }
                        TableColumn("Größe") { folder in
                            Text(folder.formattedSize)
                                .monospacedDigit()
                        }
                        TableColumn("Pfad") { folder in
                            Text(folder.path)
                                .lineLimit(1)
                                .truncationMode(.middle)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .frame(minHeight: 280)
                }
            }
            .padding(24)
        }
        .toolbar {
            ToolbarItem {
                Button {
                    Task { await viewModel.analyze() }
                } label: {
                    Label("Analyse", systemImage: "chart.bar.xaxis")
                }
                .disabled(viewModel.isAnalyzing)
            }
        }
        .errorAlert(message: $viewModel.errorMessage)
    }
}
