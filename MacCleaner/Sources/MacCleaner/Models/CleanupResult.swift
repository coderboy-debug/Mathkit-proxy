import Foundation

struct CleanupResult: Equatable, Sendable {
    let movedToTrashCount: Int
    let skippedCount: Int
    let totalBytes: Int64

    var formattedSize: String {
        ByteFormat.string(from: totalBytes)
    }
}
