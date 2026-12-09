import Foundation
import SwiftUI

enum AppearancePreference: String, CaseIterable, Identifiable, Sendable {
    case system
    case light
    case dark

    var id: String { rawValue }

    var title: String {
        switch self {
        case .system:
            "System"
        case .light:
            "Light"
        case .dark:
            "Dark"
        }
    }

    var colorScheme: ColorScheme? {
        switch self {
        case .system:
            nil
        case .light:
            .light
        case .dark:
            .dark
        }
    }
}

struct CleanerSettings: Equatable, Sendable {
    var appearance: AppearancePreference
    var automaticScansEnabled: Bool
    var emptyTrashAfterCleaning: Bool
    var lastSelectedSection: AppSection

    static let defaults = CleanerSettings(
        appearance: .system,
        automaticScansEnabled: false,
        emptyTrashAfterCleaning: false,
        lastSelectedSection: .dashboard
    )
}
