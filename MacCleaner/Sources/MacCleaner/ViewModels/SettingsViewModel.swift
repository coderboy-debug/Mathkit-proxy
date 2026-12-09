import Combine
import Foundation
import SwiftUI

@MainActor
final class SettingsViewModel: ObservableObject {
    @Published var appearance: AppearancePreference {
        didSet {
            defaults.set(appearance.rawValue, forKey: Keys.appearance)
        }
    }

    @Published var automaticScansEnabled: Bool {
        didSet {
            defaults.set(automaticScansEnabled, forKey: Keys.automaticScansEnabled)
        }
    }

    @Published var emptyTrashAfterCleaning: Bool {
        didSet {
            defaults.set(emptyTrashAfterCleaning, forKey: Keys.emptyTrashAfterCleaning)
        }
    }

    @Published var lastSelectedSection: AppSection {
        didSet {
            defaults.set(lastSelectedSection.rawValue, forKey: Keys.lastSelectedSection)
        }
    }

    private let defaults: UserDefaults

    var colorScheme: ColorScheme? {
        appearance.colorScheme
    }

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults

        let savedAppearance = defaults.string(forKey: Keys.appearance)
        self.appearance = AppearancePreference(rawValue: savedAppearance ?? "")
            ?? CleanerSettings.defaults.appearance
        self.automaticScansEnabled = defaults.object(forKey: Keys.automaticScansEnabled) as? Bool
            ?? CleanerSettings.defaults.automaticScansEnabled
        self.emptyTrashAfterCleaning = defaults.object(forKey: Keys.emptyTrashAfterCleaning) as? Bool
            ?? CleanerSettings.defaults.emptyTrashAfterCleaning
        self.lastSelectedSection = AppSection(rawValue: defaults.string(forKey: Keys.lastSelectedSection) ?? "")
            ?? CleanerSettings.defaults.lastSelectedSection
    }

    private enum Keys {
        static let appearance = "appearance"
        static let automaticScansEnabled = "automaticScansEnabled"
        static let emptyTrashAfterCleaning = "emptyTrashAfterCleaning"
        static let lastSelectedSection = "lastSelectedSection"
    }
}
