import Foundation

/// A scope that limits file operations to one or more user home directories.
///
/// - `currentUser`: scopes to the user running the app (no admin required).
/// - `user(name:home:)`: scopes to a single specific user (admin required to read/delete
///   their files when not running as that user).
/// - `allUsers`: scopes to every user enumerated on the system (admin required).
struct UserScope: Sendable, Equatable, Hashable, Codable {
    enum Kind: String, Sendable, Codable {
        case currentUser
        case user
        case allUsers
    }

    let kind: Kind
    let username: String
    let homePath: String

    init(kind: Kind, username: String, homePath: String) {
        self.kind = kind
        self.username = username
        self.homePath = homePath
    }

    static let currentUser = UserScope(
        kind: .currentUser,
        username: NSUserName(),
        homePath: FileManager.default.homeDirectoryForCurrentUser.path
    )

    static func user(username: String, home: URL) -> UserScope {
        UserScope(kind: .user, username: username, homePath: home.path)
    }

    static let allUsers = UserScope(
        kind: .allUsers,
        username: "",
        homePath: ""
    )

    var home: URL? {
        guard !homePath.isEmpty else { return nil }
        return URL(fileURLWithPath: homePath)
    }

    var displayName: String {
        switch kind {
        case .currentUser:
            "Aktueller Benutzer (\(username))"
        case .user:
            "\(username) (anderer Benutzer)"
        case .allUsers:
            "Alle Benutzer"
        }
    }

    var shortName: String {
        switch kind {
        case .currentUser, .user:
            username
        case .allUsers:
            "Alle"
        }
    }

    /// The trash root that files in this scope should be moved to.
    /// `.allUsers` has no single root — the router must iterate per-user.
    var trashRoot: URL? {
        guard let home else { return nil }
        return home.appendingPathComponent(".Trash")
    }

    /// The home directories this scope is allowed to touch.
    /// `.currentUser` and `.user` have a single home; `.allUsers` is resolved at runtime
    /// by the caller (UserEnumerationService).
    func allowedHomes(resolvedAllUsers: [URL] = []) -> [URL] {
        switch kind {
        case .currentUser, .user:
            guard let home else { return [] }
            return [home]
        case .allUsers:
            return resolvedAllUsers
        }
    }

    /// Sub-paths of each allowed home that cache scanning should walk.
    /// Each home contributes its Library/Caches, Library/Logs, and per-app Application
    /// Support cache subdirectories. Expressed as a list of (home, subpath) pairs so
    /// the scanner can attribute every file to its owning user.
    func cacheTargets(resolvedAllUsers: [URL] = []) -> [CacheTarget] {
        allowedHomes(resolvedAllUsers: resolvedAllUsers).map { home in
            CacheTarget(
                home: home,
                caches: home.appendingPathComponent("Library/Caches"),
                logs: home.appendingPathComponent("Library/Logs"),
                applicationSupport: home.appendingPathComponent("Library/Application Support")
            )
        }
    }
}

struct CacheTarget: Sendable, Equatable, Hashable {
    let home: URL
    let caches: URL
    let logs: URL
    let applicationSupport: URL
}
