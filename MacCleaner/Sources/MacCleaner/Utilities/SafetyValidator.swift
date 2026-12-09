import Foundation

struct SafetyValidator: Sendable {
    let homeDirectory: URL

    private let criticalPrefixes: [String] = [
        "/System",
        "/Library",
        "/Applications",
        "/usr",
        "/bin",
        "/sbin",
        "/private"
    ]

    init(homeDirectory: URL = FileManager.default.homeDirectoryForCurrentUser) {
        self.homeDirectory = homeDirectory.standardizedFileURL.resolvingSymlinksInPath()
    }

    func isInsideHome(_ url: URL) -> Bool {
        let path = normalizedPath(for: url)
        let homePath = homeDirectory.path
        return path == homePath || path.hasPrefix(homePath + "/")
    }

    func isCriticalPath(_ url: URL) -> Bool {
        let path = normalizedPath(for: url)
        return criticalPrefixes.contains { prefix in
            path == prefix || path.hasPrefix(prefix + "/")
        }
    }

    func isSafeUserPath(_ url: URL) -> Bool {
        isInsideHome(url) && !isCriticalPath(url)
    }

    func isSafeUserDirectory(_ url: URL) -> Bool {
        guard isSafeUserPath(url), !isTrashPath(url) else { return false }
        guard let values = try? url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey]) else {
            return false
        }
        return values.isDirectory == true && values.isSymbolicLink != true
    }

    func isSafeRegularFile(_ url: URL) -> Bool {
        guard isSafeUserPath(url) else { return false }
        guard let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]) else {
            return false
        }
        return values.isRegularFile == true && values.isSymbolicLink != true
    }

    func validateRegularFileForCleanup(_ url: URL) throws -> URL {
        let normalized = normalizedURL(for: url)
        guard isSafeRegularFile(normalized) else {
            throw CleanupError.unsafePath(url.path)
        }
        return normalized
    }

    func validateTrashRoot(_ url: URL) throws -> URL {
        let normalized = normalizedURL(for: url)
        let expectedTrash = homeDirectory.appendingPathComponent(".Trash").path
        guard normalized.path == expectedTrash, isInsideHome(normalized), !isCriticalPath(normalized) else {
            throw CleanupError.unsafePath(url.path)
        }
        return normalized
    }

    func shouldSkipDuringHomeScan(_ url: URL, resourceValues: URLResourceValues) -> Bool {
        if url.lastPathComponent == ".Trash" {
            return true
        }
        if resourceValues.isSymbolicLink == true {
            return true
        }
        if !isSafeUserPath(url) {
            return true
        }
        return false
    }

    private func isTrashPath(_ url: URL) -> Bool {
        let path = normalizedPath(for: url)
        let trashPath = homeDirectory.appendingPathComponent(".Trash").path
        return path == trashPath || path.hasPrefix(trashPath + "/")
    }

    private func normalizedURL(for url: URL) -> URL {
        url.standardizedFileURL.resolvingSymlinksInPath()
    }

    private func normalizedPath(for url: URL) -> String {
        normalizedURL(for: url).path
    }
}
