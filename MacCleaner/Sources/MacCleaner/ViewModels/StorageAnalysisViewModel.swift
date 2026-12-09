import Combine
import Foundation

@MainActor
final class StorageAnalysisViewModel: ObservableObject {
    @Published var folders: [FolderUsage] = []
    @Published var isAnalyzing = false
    @Published var errorMessage: String?
    @Published var lastAnalysisDate: Date?

    private let fileScanService: FileScanService

    init(fileScanService: FileScanService = FileScanService()) {
        self.fileScanService = fileScanService
    }

    var topFoldersForChart: [FolderUsage] {
        Array(folders.prefix(10))
    }

    func analyze() async {
        guard !isAnalyzing else {
            return
        }

        isAnalyzing = true
        errorMessage = nil
        defer { isAnalyzing = false }

        do {
            folders = try await fileScanService.analyzeStorage()
            lastAnalysisDate = Date()
        } catch {
            errorMessage = ErrorMessage.string(from: error)
        }
    }
}
