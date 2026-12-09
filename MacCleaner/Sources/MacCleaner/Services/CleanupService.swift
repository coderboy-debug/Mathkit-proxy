import Foundation

struct CleanupService: Sendable {
    private let safetyValidator: SafetyValidator

    init(safetyValidator: SafetyValidator = SafetyValidator()) {
        self.safetyValidator = safetyValidator
    }

    func moveToTrash(_ urls: [URL]) async throws -> CleanupResult {
        guard !urls.isEmpty else {
            throw CleanupError.noScannedFiles
        }

        let validator = safetyValidator
        return try await Task.detached(priority: .userInitiated) {
            let fileManager = FileManager.default
            var movedCount = 0
            var skippedCount = 0
            var movedBytes: Int64 = 0

            for url in urls {
                try Task.checkCancellation()

                guard let safeURL = try? validator.validateRegularFileForCleanup(url),
                      let values = try? safeURL.resourceValues(forKeys: [
                        .isRegularFileKey,
                        .isSymbolicLinkKey,
                        .fileSizeKey,
                        .fileAllocatedSizeKey,
                        .totalFileAllocatedSizeKey
                      ])
                else {
                    skippedCount += 1
                    continue
                }

                let size = FileSizeReader.size(from: values)

                do {
                    try fileManager.trashItem(at: safeURL, resultingItemURL: nil)
                    movedCount += 1
                    movedBytes += size
                } catch {
                    skippedCount += 1
                }
            }

            return CleanupResult(
                movedToTrashCount: movedCount,
                skippedCount: skippedCount,
                totalBytes: movedBytes
            )
        }.value
    }

    func emptyUserTrash() async throws -> Int {
        let validator = safetyValidator
        return try await Task.detached(priority: .userInitiated) {
            let fileManager = FileManager.default
            let trashRoot = try validator.validateTrashRoot(
                validator.homeDirectory.appendingPathComponent(".Trash")
            )

            guard let items = try? fileManager.contentsOfDirectory(
                at: trashRoot,
                includingPropertiesForKeys: [
                    .isDirectoryKey,
                    .isRegularFileKey,
                    .isSymbolicLinkKey
                ],
                options: []
            ) else {
                return 0
            }

            var removedCount = 0
            for item in items {
                try Task.checkCancellation()

                guard let values = try? item.resourceValues(forKeys: [
                    .isDirectoryKey,
                    .isRegularFileKey,
                    .isSymbolicLinkKey
                ]),
                      values.isSymbolicLink != true,
                      validator.isSafeUserPath(item)
                else {
                    continue
                }

                do {
                    try fileManager.removeItem(at: item)
                    removedCount += 1
                } catch {
                    throw CleanupError.emptyTrashFailed(error.localizedDescription)
                }
            }

            return removedCount
        }.value
    }
}
