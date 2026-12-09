import Foundation

struct FolderUsage: Identifiable, Hashable, Sendable {
    let id: String
    let url: URL
    let name: String
    let sizeBytes: Int64

    init(url: URL, sizeBytes: Int64) {
        self.id = url.path
        self.url = url
        self.name = url.lastPathComponent.isEmpty ? url.path : url.lastPathComponent
        self.sizeBytes = sizeBytes
    }

    var path: String {
        url.path
    }

    var formattedSize: String {
        ByteFormat.string(from: sizeBytes)
    }

    var chartValue: Double {
        Double(sizeBytes)
    }
}
