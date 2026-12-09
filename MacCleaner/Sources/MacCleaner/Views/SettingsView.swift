import SwiftUI

struct SettingsView: View {
    @ObservedObject var viewModel: SettingsViewModel

    var body: some View {
        Form {
            Section("Darstellung") {
                Picker("Erscheinungsbild", selection: $viewModel.appearance) {
                    ForEach(AppearancePreference.allCases) { preference in
                        Text(preference.title)
                            .tag(preference)
                    }
                }
                .pickerStyle(.segmented)
            }

            Section("Scans") {
                Toggle("Automatische Scans", isOn: $viewModel.automaticScansEnabled)
            }

            Section("Bereinigung") {
                Toggle("Papierkorb nach Cache Cleanup leeren", isOn: $viewModel.emptyTrashAfterCleaning)
            }
        }
        .formStyle(.grouped)
        .padding(24)
    }
}
