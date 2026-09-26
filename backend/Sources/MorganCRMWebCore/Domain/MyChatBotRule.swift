import Foundation

enum MyChatBotRule {
    private static let prefix = "AI("
    private static let suffix = ")MyChatBot"

    static func projectName(fromTitle title: String) -> String? {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix(prefix), trimmed.hasSuffix(suffix) else { return nil }
        let inner = trimmed.dropFirst(prefix.count).dropLast(suffix.count)
        let projectName = inner.trimmingCharacters(in: .whitespacesAndNewlines)
        return projectName.isEmpty ? nil : projectName
    }
}
