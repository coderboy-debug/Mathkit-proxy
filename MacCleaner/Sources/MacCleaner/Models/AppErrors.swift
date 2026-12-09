import Foundation

enum ScanError: LocalizedError, Sendable {
    case unreadableDirectory(String)
    case cancelled
    case invalidHomeDirectory
    case failed(String)

    var errorDescription: String? {
        switch self {
        case .unreadableDirectory(let path):
            "Der Ordner konnte nicht gelesen werden: \(path)"
        case .cancelled:
            "Der Scan wurde abgebrochen."
        case .invalidHomeDirectory:
            "Der Benutzerordner konnte nicht sicher bestimmt werden."
        case .failed(let message):
            message
        }
    }
}

enum CleanupError: LocalizedError, Sendable {
    case noScannedFiles
    case unsafePath(String)
    case moveToTrashFailed(String)
    case emptyTrashFailed(String)

    var errorDescription: String? {
        switch self {
        case .noScannedFiles:
            "Es gibt keine gescannten Dateien zum Bereinigen."
        case .unsafePath(let path):
            "Der Pfad wurde aus Sicherheitsgründen blockiert: \(path)"
        case .moveToTrashFailed(let message):
            "Dateien konnten nicht in den Papierkorb verschoben werden: \(message)"
        case .emptyTrashFailed(let message):
            "Der Papierkorb konnte nicht geleert werden: \(message)"
        }
    }
}
