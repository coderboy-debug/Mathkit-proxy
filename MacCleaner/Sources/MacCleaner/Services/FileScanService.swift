import Foundation

struct FileScanService: Sendable {
    private let safetyValidator: SafetyValidator

    init(safetyValidator: SafetyValidator = SafetyValidator()) {
        self.safetyValidator = safetyValidator
    }

    func scanCaches() async throws -> CacheScanResult {
        let validator = safetyValidator
        return try await Task.detached(priority: .userInitiated) {
            try Self.performCacheScan(validator: validator)
        }.value
    }

    func findLargeFiles(minimumSizeBytes: Int64 = 100 * 1024 * 1024) async throws -> [LargeFileItem] {
        let validator = safetyValidator
        return try await Task.detached(priority: .userInitiated) {
            try Self.performLargeFileScan(
                minimumSizeBytes: minimumSizeBytes,
                validator: validator
            )
        }.value
    }

    func analyzeStorage() async throws -> [FolderUsage] {
        let validator = safetyValidator
        return try await Task.detached(priority: .userInitiated) {
            try await Self.performStorageAnalysis(validator: validator)
        }.value
    }

    private static func performCacheScan(validator: SafetyValidator) throws -> CacheScanResult {
        let fileManager = FileManager.default
        let targets = cacheTargetDirectories(fileManager: fileManager, validator: validator)
        var allFiles: [URL] = []
        var summaries: [CacheTargetSummary] = []

        for target in targets {
            try Task.checkCancellation()
            let targetResult = try scanFilesRecursively(
                startingAt: target,
                validator: validator,
                fileManager: fileManager,
                skipTrash: false
            )
            allFiles.append(contentsOf: targetResult.files)
            summaries.append(
                CacheTargetSummary(
                    url: target,
                    fileCount: targetResult.files.count,
                    totalBytes: targetResult.totalBytes
                )
            )
        }

        return CacheScanResult(
            scannedAt: Date(),
            files: allFiles,
            targetSummaries: summaries
        )
    }

    private static func performLargeFileScan(
        minimumSizeBytes: Int64,
        validator: SafetyValidator
    ) throws -> [LargeFileItem] {
        let fileManager = FileManager.default
        let result = try scanFilesRecursively(
            startingAt: validator.homeDirectory,
            validator: validator,
            fileManager: fileManager,
            skipTrash: true
        )

        return result.files.compactMap { url -> LargeFileItem? in
            guard let values = try? url.resourceValues(forKeys: resourceKeySet) else {
                return nil
            }
            let size = FileSizeReader.size(from: values)
            guard size >= minimumSizeBytes else {
                return nil
            }
            return LargeFileItem(
                url: url,
                sizeBytes: size,
                modificationDate: values.contentModificationDate ?? .distantPast
            )
        }
        .sorted { lhs, rhs in
            if lhs.sizeBytes == rhs.sizeBytes {
                return lhs.name.localizedStandardCompare(rhs.name) == .orderedAscending
            }
            return lhs.sizeBytes > rhs.sizeBytes
        }
    }

    private static func performStorageAnalysis(validator: SafetyValidator) async throws -> [FolderUsage] {
        let fileManager = FileManager.default
        let homeItems = try safeHomeItems(fileManager: fileManager, validator: validator)

        return try await withThrowingTaskGroup(of: FolderUsage?.self) { group in
            for item in homeItems {
                group.addTask {
                    try Task.checkCancellation()
                    let size = try totalSize(of: item, validator: validator)
                    guard size > 0 else {
                        return nil
                    }
                    return FolderUsage(url: item, sizeBytes: size)
                }
            }

            var usages: [FolderUsage] = []
            for try await usage in group {
                if let usage {
                    usages.append(usage)
                }
            }

            return usages.sorted { lhs, rhs in
                if lhs.sizeBytes == rhs.sizeBytes {
                    return lhs.name.localizedStandardCompare(rhs.name) == .orderedAscending
                }
                return lhs.sizeBytes > rhs.sizeBytes
            }
        }
    }

    private static func cacheTargetDirectories(
        fileManager: FileManager,
        validator: SafetyValidator
    ) -> [URL] {
        let home = validator.homeDirectory
        var targets: [URL] = []

        appendIfSafeDirectory(
            home.appendingPathComponent("Library/Caches"),
            to: &targets,
            validator: validator
        )
        appendIfSafeDirectory(
            home.appendingPathComponent("Library/Logs"),
            to: &targets,
            validator: validator
        )

        let appSupport = home.appendingPathComponent("Library/Application Support")
        guard validator.isSafeUserDirectory(appSupport),
              let applicationDirectories = try? fileManager.contentsOfDirectory(
                at: appSupport,
                includingPropertiesForKeys: resourceKeys,
                options: []
              )
        else {
            return targets
        }

        for applicationDirectory in applicationDirectories {
            guard validator.isSafeUserDirectory(applicationDirectory),
                  let cacheCandidates = try? fileManager.contentsOfDirectory(
                    at: applicationDirectory,
                    includingPropertiesForKeys: resourceKeys,
                    options: []
                  )
            else {
                continue
            }

            for candidate in cacheCandidates {
                let name = candidate.lastPathComponent.lowercased()
                guard name.hasPrefix("cache"),
                      validator.isSafeUserDirectory(candidate)
                else {
                    continue
                }
                targets.append(candidate)
            }
        }

        return targets
    }

    private static func appendIfSafeDirectory(
        _ url: URL,
        to targets: inout [URL],
        validator: SafetyValidator
    ) {
        guard validator.isSafeUserDirectory(url) else {
            return
        }
        targets.append(url)
    }

    private static func safeHomeItems(
        fileManager: FileManager,
        validator: SafetyValidator
    ) throws -> [URL] {
        try fileManager.contentsOfDirectory(
            at: validator.homeDirectory,
            includingPropertiesForKeys: resourceKeys,
            options: []
        )
        .filter { url in
            guard let values = try? url.resourceValues(forKeys: resourceKeySet) else {
                return false
            }
            if validator.shouldSkipDuringHomeScan(url, resourceValues: values) {
                return false
            }
            return values.isDirectory == true || values.isRegularFile == true
        }
    }

    private static func scanFilesRecursively(
        startingAt root: URL,
        validator: SafetyValidator,
        fileManager: FileManager,
        skipTrash: Bool
    ) throws -> (files: [URL], totalBytes: Int64) {
        guard validator.isSafeUserPath(root) else {
            throw ScanError.unreadableDirectory(root.path)
        }

        var files: [URL] = []
        var totalBytes: Int64 = 0

        guard let enumerator = fileManager.enumerator(
            at: root,
            includingPropertiesForKeys: resourceKeys,
            options: [.skipsPackageDescendants],
            errorHandler: { _, _ in true }
        ) else {
            throw ScanError.unreadableDirectory(root.path)
        }

        for case let url as URL in enumerator {
            try Task.checkCancellation()

            guard let values = try? url.resourceValues(forKeys: resourceKeySet) else {
                continue
            }

            if skipTrash, validator.shouldSkipDuringHomeScan(url, resourceValues: values) {
                if values.isDirectory == true {
                    enumerator.skipDescendants()
                }
                continue
            }

            if values.isSymbolicLink == true {
                if values.isDirectory == true {
                    enumerator.skipDescendants()
                }
                continue
            }

            if values.isDirectory == true {
                if !validator.isSafeUserPath(url) {
                    enumerator.skipDescendants()
                }
                continue
            }

            guard values.isRegularFile == true,
                  validator.isSafeRegularFile(url)
            else {
                continue
            }

            files.append(url)
            totalBytes += FileSizeReader.size(from: values)
        }

        return (files, totalBytes)
    }

    private static func totalSize(of root: URL, validator: SafetyValidator) throws -> Int64 {
        let fileManager = FileManager.default
        guard let values = try? root.resourceValues(forKeys: resourceKeySet),
              !validator.shouldSkipDuringHomeScan(root, resourceValues: values)
        else {
            return 0
        }

        if values.isRegularFile == true {
            return FileSizeReader.size(from: values)
        }

        guard values.isDirectory == true else {
            return 0
        }

        let result = try scanFilesRecursively(
            startingAt: root,
            validator: validator,
            fileManager: fileManager,
            skipTrash: true
        )
        return result.totalBytes
    }

    private static var resourceKeys: [URLResourceKey] {
        [
            .isDirectoryKey,
            .isRegularFileKey,
            .isSymbolicLinkKey,
            .fileSizeKey,
            .fileAllocatedSizeKey,
            .totalFileAllocatedSizeKey,
            .contentModificationDateKey
        ]
    }

    private static var resourceKeySet: Set<URLResourceKey> {
        Set(resourceKeys)
    }
}
