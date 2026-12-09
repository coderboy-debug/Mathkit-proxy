import SwiftUI

struct DashboardView: View {
    @ObservedObject var viewModel: DashboardViewModel

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                SectionHeader(
                    "Speicherübersicht",
                    subtitle: viewModel.stats.map { "Aktualisiert: \($0.refreshedAt.formatted(date: .abbreviated, time: .shortened))" }
                )

                if let stats = viewModel.stats {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 220), spacing: 16)], spacing: 16) {
                        MetricCard(title: "Gesamtspeicher", value: stats.totalFormatted, systemImage: "internaldrive")
                        MetricCard(title: "Freier Speicher", value: stats.freeFormatted, systemImage: "checkmark.circle")
                        MetricCard(title: "Belegter Speicher", value: stats.usedFormatted, systemImage: "chart.pie")
                    }

                    GroupBox {
                        VStack(alignment: .leading, spacing: 12) {
                            HStack {
                                Text("Speichernutzung")
                                    .font(.headline)
                                Spacer()
                                Text("\(Int(stats.usedFraction * 100)) % belegt")
                                    .font(.callout.monospacedDigit())
                                    .foregroundStyle(.secondary)
                            }

                            ProgressView(value: stats.usedFraction)
                                .progressViewStyle(.linear)
                                .controlSize(.large)
                        }
                        .padding(.vertical, 4)
                    }
                } else if viewModel.isLoading {
                    ProgressView("Speicherwerte werden geladen ...")
                        .controlSize(.large)
                        .frame(maxWidth: .infinity, minHeight: 180)
                } else {
                    ContentUnavailableView(
                        "Keine Speicherwerte",
                        systemImage: "internaldrive",
                        description: Text("Aktualisieren lädt die aktuellen Volume-Werte.")
                    )
                    .frame(minHeight: 260)
                }
            }
            .padding(24)
        }
        .toolbar {
            ToolbarItem {
                Button {
                    Task { await viewModel.refresh() }
                } label: {
                    Label("Aktualisieren", systemImage: "arrow.clockwise")
                }
                .disabled(viewModel.isLoading)
            }
        }
        .task {
            await viewModel.refreshIfNeeded()
        }
        .errorAlert(message: $viewModel.errorMessage)
    }
}
