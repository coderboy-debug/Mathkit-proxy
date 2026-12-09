import Foundation

enum FileSizeReader {
    static func size(from values: URLResourceValues) -> Int64 {
        let allocatedSize = values.totalFileAllocatedSize ?? values.fileAllocatedSize
        let logicalSize = values.fileSize
        return Int64(allocatedSize ?? logicalSize ?? 0)
    }
}
