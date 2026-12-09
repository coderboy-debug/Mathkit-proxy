import Foundation

enum AppSection: String, CaseIterable, Identifiable, Sendable {
    case dashboard
    case cacheCleanup
    case largeFiles
    case storageAnalysis
    case settings

    var id: String { rawValue }

    var title: String {
        switch self {
        case .dashboard:
            "Dashboard"
        case .cacheCleanup:
            "Cache Cleanup"
        case .largeFiles:
            "Large Files"
        case .storageAnalysis:
            "Storage Analysis"
        case .settings:
            "Settings"
        }
    }

    var systemImage: String {
        switch self {
        case .dashboard:
            "gauge.with.dots.needle.bottom.50percent"
        case .cacheCleanup:
            "trash"
        case .largeFiles:
            "doc.on.doc"
        case .storageAnalysis:
            "chart.bar.xaxis"
        case .settings:
            "gearshape"
        }
    }
}
