import AppKit
import Combine
import Foundation

@MainActor
final class LargeFilesViewModel: ObservableObject {
    @Published var files: [LargeFileItem] = []
    @Published var isScanning = false
    @Published var errorMessage: String?
    @Published var lastScanDate: Date?

    private let fileScanService: FileScanService
    private let minimumSizeBytes: Int64

    init(
        fileScanService: FileScanService = FileScanService(),
        minimumSizeBytes: Int64 = 100 * 1024 * 1024
    ) {
        self.fileScanService = fileScanService
        self.minimumSizeBytes = minimumSizeBytes
    }

    var minimumSizeDescription: String {
        ByteFormat.string(from: minimumSizeBytes)
    }

    func scan() async {
        guard !isScanning else {
            return
        }

        isScanning = true
        errorMessage = nil
        defer { isScanning = false }

        do {
            files = try await fileScanService.findLargeFiles(minimumSizeBytes: minimumSizeBytes)
            lastScanDate = Date()
        } catch {
            errorMessage = ErrorMessage.string(from: error)
        }
    }

    func revealInFinder(fileID: LargeFileItem.ID?) {
        guard let fileID,
              let file = files.first(where: { $0.id == fileID })
        else {
            return
        }

        NSWorkspace.shared.activateFileViewerSelecting([file.url])
    }
}
