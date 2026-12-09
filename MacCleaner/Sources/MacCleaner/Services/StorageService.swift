import Foundation

struct StorageService: Sendable {
    func loadStats() async throws -> StorageStats {
        try await Task.detached(priority: .userInitiated) {
            let home = FileManager.default.homeDirectoryForCurrentUser
            let values = try home.resourceValues(forKeys: [
                .volumeTotalCapacityKey,
                .volumeAvailableCapacityKey
            ])

            guard let totalCapacity = values.volumeTotalCapacity,
                  let availableCapacity = values.volumeAvailableCapacity,
                  totalCapacity > 0
            else {
                throw ScanError.invalidHomeDirectory
            }

            let totalBytes = Int64(totalCapacity)
            let freeBytes = Int64(max(availableCapacity, 0))
            let usedBytes = max(totalBytes - freeBytes, 0)

            return StorageStats(
                totalBytes: totalBytes,
                freeBytes: freeBytes,
                usedBytes: usedBytes,
                refreshedAt: Date()
            )
        }.value
    }
}
