import Foundation

/// Enumerates user accounts on the system by reading `/Users`.
///
/// When running as a non-root user, the directory is not world-readable, so this
/// service returns only `.currentUser`. When running as root, it lists every regular
/// user (skipping hidden entries, `Shared`, and anything that is not a directory).
struct UserEnumerationService: Sendable {
    private let fileManager: FileManager

    init(fileManager: FileManager = .default) {
        self.fileManager = fileManager
    }

    /// Returns the list of available `UserScope`s the UI should offer.
    /// Always includes `.currentUser`; adds `.allUsers` last. If we are not root,
    /// only `.currentUser` is returned.
    func availableUsers() async throws -> [UserScope] {
        let current = UserScope.currentUser
        let isRoot = PrivilegeManager.isRunningAsRoot()
        guard isRoot else {
            return [current]
        }

        let usersURL = URL(fileURLWithPath: "/Users")
        let contents: [URL]
        do {
            contents = try fileManager.contentsOfDirectory(
                at: usersURL,
                includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey],
                options: [.skipsHiddenFiles, .skipsSubdirectoryDescendants]
            )
        } catch {
            return [current]
        }

        var scopes: [UserScope] = [current]

        for url in contents {
            guard let isDir = try? url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey]).isDirectory,
                  isDir
            else {
                continue
            }
            let name = url.lastPathComponent
            if name == "Shared" || name == "." || name == ".." {
                continue
            }
            // Skip the current user — already added at index 0.
            if name == current.username {
                continue
            }
            scopes.append(.user(username: name, home: url))
        }

        scopes.append(.allUsers)
        return scopes
    }
}
