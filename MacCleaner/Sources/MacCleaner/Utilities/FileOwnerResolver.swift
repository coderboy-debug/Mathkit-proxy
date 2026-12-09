import Darwin
import Foundation

/// Resolves the owning user of a file and that user's home directory.
///
/// Uses the reentrant `getpwuid_r` from `<pwd.h>` (Darwin module) so it is safe to call
/// from any thread. A single `NSLock` serializes the underlying libc lookup because the
/// reentrant variant still touches a shared passwd database buffer.
enum FileOwnerResolver {
    private static let lock = NSLock()

    /// Reads the file's owner UID via FileManager. Returns nil for files we cannot
    /// stat (vanished, sandboxed, etc.) or for daemon-owned files (`uid == 0` or
    /// `uid < 500`).
    static func uid(of url: URL) -> uid_t? {
        let values: [FileAttributeKey: Any]?
        do {
            values = try FileManager.default.attributesOfItem(atPath: url.path)
        } catch {
            return nil
        }
        guard let values,
              let ownerNumber = values[.ownerAccountID] as? NSNumber
        else {
            return nil
        }
        let uid = uid_t(ownerNumber.intValue)
        guard isHumanUID(uid) else { return nil }
        return uid
    }

    /// Returns the home directory of the file's owning user, or nil if the owner is a
    /// daemon, the file has no stat-able owner, or the passwd database has no entry.
    static func homeURL(for url: URL) -> URL? {
        guard let uid = uid(of: url) else { return nil }
        return homeURL(for: uid)
    }

    /// Looks up a user's home by UID via `getpwuid_r`. Returns nil for unknown UIDs
    /// or for entries with no home directory.
    static func homeURL(for uid: uid_t) -> URL? {
        lock.lock()
        defer { lock.unlock() }

        var pwd = passwd()
        var result: passwd?
        let bufferSize = sysconf(_SC_GETPW_R_SIZE_MAX)
        let capacity = bufferSize > 0 ? Int(bufferSize) : 1024
        var buffer = [CChar](repeating: 0, count: capacity)
        let status = buffer.withUnsafeMutableBufferPointer { buf -> Int32 in
            getpwuid_r(uid, &pwd, buf.baseAddress, buf.count, &result)
        }
        guard status == 0, let entry = result else { return nil }
        guard let homePtr = entry.pointee.pw_dir else { return nil }
        let path = String(cString: homePtr)
        guard !path.isEmpty else { return nil }
        return URL(fileURLWithPath: path)
    }

    /// Resolves the short username for a UID. Returns nil if the UID is not in
    /// the passwd database or is a daemon.
    static func username(for uid: uid_t) -> String? {
        lock.lock()
        defer { lock.unlock() }

        var pwd = passwd()
        var result: passwd?
        let bufferSize = sysconf(_SC_GETPW_R_SIZE_MAX)
        let capacity = bufferSize > 0 ? Int(bufferSize) : 1024
        var buffer = [CChar](repeating: 0, count: capacity)
        let status = buffer.withUnsafeMutableBufferPointer { buf -> Int32 in
            getpwuid_r(uid, &pwd, buf.baseAddress, buf.count, &result)
        }
        guard status == 0, let entry = result else { return nil }
        guard let namePtr = entry.pointee.pw_name else { return nil }
        return String(cString: namePtr)
    }

    private static func isHumanUID(_ uid: uid_t) -> Bool {
        // Skip root and system/daemon accounts. On macOS, regular human users start at 501.
        uid >= 500
    }
}
