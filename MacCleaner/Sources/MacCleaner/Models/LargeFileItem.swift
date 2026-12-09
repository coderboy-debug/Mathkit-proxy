import Foundation

struct LargeFileItem: Identifiable, Hashable, Sendable {
    let id: String
    let url: URL
    let name: String
    let sizeBytes: Int64
    let modificationDate: Date

    init(url: URL, sizeBytes: Int64, modificationDate: Date) {
        self.id = url.path
        self.url = url
        self.name = url.lastPathComponent
        self.sizeBytes = sizeBytes
        self.modificationDate = modificationDate
    }

    var path: String {
        url.path
    }

    var formattedSize: String {
        ByteFormat.string(from: sizeBytes)
    }

    var formattedModificationDate: String {
        modificationDate.formatted(date: .abbreviated, time: .shortened)
    }
}
