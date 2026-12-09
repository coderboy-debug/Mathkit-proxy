import Combine
import Foundation

@MainActor
final class DashboardViewModel: ObservableObject {
    @Published var stats: StorageStats?
    @Published var isLoading = false
    @Published var errorMessage: String?

    private let storageService: StorageService

    init(storageService: StorageService = StorageService()) {
        self.storageService = storageService
    }

    func refreshIfNeeded() async {
        guard stats == nil else {
            return
        }
        await refresh()
    }

    func refresh() async {
        guard !isLoading else {
            return
        }

        isLoading = true
        errorMessage = nil
        defer { isLoading = false }

        do {
            stats = try await storageService.loadStats()
        } catch {
            errorMessage = ErrorMessage.string(from: error)
        }
    }
}
