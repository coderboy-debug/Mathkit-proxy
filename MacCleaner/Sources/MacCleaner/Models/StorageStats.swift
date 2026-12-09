import Foundation

struct StorageStats: Equatable, Sendable {
    let totalBytes: Int64
    let freeBytes: Int64
    let usedBytes: Int64
    let refreshedAt: Date

    var usedFraction: Double {
        guard totalBytes > 0 else { return 0 }
        return min(max(Double(usedBytes) / Double(totalBytes), 0), 1)
    }

    var totalFormatted: String {
        ByteFormat.string(from: totalBytes)
    }

    var freeFormatted: String {
        ByteFormat.string(from: freeBytes)
    }

    var usedFormatted: String {
        ByteFormat.string(from: usedBytes)
    }
}
