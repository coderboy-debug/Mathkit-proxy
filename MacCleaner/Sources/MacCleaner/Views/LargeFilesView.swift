import SwiftUI

struct LargeFilesView: View {
    @ObservedObject var viewModel: LargeFilesViewModel
    @State private var selectedFileID: LargeFileItem.ID?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header

            if viewModel.isScanning {
                ProgressView("Dateien größer als \(viewModel.minimumSizeDescription) werden gesucht ...")
                    .controlSize(.large)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if viewModel.files.isEmpty {
                ContentUnavailableView(
                    "Keine großen Dateien",
                    systemImage: "doc.on.doc",
                    description: Text("Scan durchsucht den Benutzerordner nach Dateien größer als \(viewModel.minimumSizeDescription).")
                )
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                Table(viewModel.files, selection: $selectedFileID) {
                    TableColumn("Dateiname") { file in
                        Text(file.name)
                            .lineLimit(1)
                    }
                    TableColumn("Größe") { file in
                        Text(file.formattedSize)
                            .monospacedDigit()
                    }
                    TableColumn("Pfad") { file in
                        Text(file.path)
                            .lineLimit(1)
                            .truncationMode(.middle)
                            .foregroundStyle(.secondary)
                    }
                    TableColumn("Änderungsdatum") { file in
                        Text(file.formattedModificationDate)
                            .monospacedDigit()
                    }
                }
            }
        }
        .toolbar {
            ToolbarItemGroup {
                Button {
                    Task { await viewModel.scan() }
                } label: {
                    Label("Scan", systemImage: "magnifyingglass")
                }
                .disabled(viewModel.isScanning)

                Button {
                    viewModel.revealInFinder(fileID: selectedFileID)
                } label: {
                    Label("Im Finder zeigen", systemImage: "folder")
                }
                .disabled(selectedFileID == nil)
            }
        }
        .errorAlert(message: $viewModel.errorMessage)
    }

    private var header: some View {
        SectionHeader(
            "Large Files",
            subtitle: viewModel.lastScanDate.map { "Letzter Scan: \($0.formatted(date: .abbreviated, time: .shortened))" }
        )
        .padding(24)
        .padding(.bottom, -8)
    }
}
