import Foundation

struct CacheTargetSummary: Identifiable, Equatable, Sendable {
    let id: String
    let url: URL
    let fileCount: Int
    let totalBytes: Int64

    init(url: URL, fileCount: Int, totalBytes: Int64) {
        self.id = url.path
        self.url = url
        self.fileCount = fileCount
        self.totalBytes = totalBytes
    }

    var name: String {
        url.lastPathComponent.isEmpty ? url.path : url.lastPathComponent
    }

    var path: String {
        url.path
    }

    var formattedSize: String {
        ByteFormat.string(from: totalBytes)
    }
}

struct CacheScanResult: Equatable, Sendable {
    let scannedAt: Date
    let files: [URL]
    let targetSummaries: [CacheTargetSummary]

    var fileCount: Int {
        files.count
    }

    var totalBytes: Int64 {
        targetSummaries.reduce(0) { $0 + $1.totalBytes }
    }

    var formattedSize: String {
        ByteFormat.string(from: totalBytes)
    }

    static var empty: CacheScanResult {
        CacheScanResult(scannedAt: Date(), files: [], targetSummaries: [])
    }
}
