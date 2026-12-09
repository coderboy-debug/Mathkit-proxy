import Combine
import Foundation

@MainActor
final class CacheCleanupViewModel: ObservableObject {
    @Published var scanResult: CacheScanResult?
    @Published var cleanupResult: CleanupResult?
    @Published var isScanning = false
    @Published var isCleaning = false
    @Published var isEmptyingTrash = false
    @Published var trashMessage: String?
    @Published var errorMessage: String?

    private let fileScanService: FileScanService
    private let cleanupService: CleanupService

    init(
        fileScanService: FileScanService = FileScanService(),
        cleanupService: CleanupService = CleanupService()
    ) {
        self.fileScanService = fileScanService
        self.cleanupService = cleanupService
    }

    var hasCleanableFiles: Bool {
        guard let scanResult else {
            return false
        }
        return !scanResult.files.isEmpty
    }

    func scan() async {
        guard !isScanning else {
            return
        }

        isScanning = true
        errorMessage = nil
        trashMessage = nil
        cleanupResult = nil
        defer { isScanning = false }

        do {
            scanResult = try await fileScanService.scanCaches()
        } catch {
            errorMessage = ErrorMessage.string(from: error)
        }
    }

    func cleanScannedFiles() async -> Bool {
        guard let scanResult, !scanResult.files.isEmpty else {
            errorMessage = CleanupError.noScannedFiles.errorDescription
            return false
        }

        guard !isCleaning else {
            return false
        }

        isCleaning = true
        errorMessage = nil
        trashMessage = nil
        defer { isCleaning = false }

        do {
            let result = try await cleanupService.moveToTrash(scanResult.files)
            cleanupResult = result
            self.scanResult = nil
            return result.movedToTrashCount > 0
        } catch {
            errorMessage = ErrorMessage.string(from: error)
            return false
        }
    }

    func emptyTrash() async {
        guard !isEmptyingTrash else {
            return
        }

        isEmptyingTrash = true
        errorMessage = nil
        trashMessage = nil
        defer { isEmptyingTrash = false }

        do {
            let removedCount = try await cleanupService.emptyUserTrash()
            trashMessage = removedCount == 0
                ? "Der Benutzer-Papierkorb war bereits leer."
                : "\(removedCount) Papierkorb-Elemente wurden entfernt."
        } catch {
            errorMessage = ErrorMessage.string(from: error)
        }
    }
}
