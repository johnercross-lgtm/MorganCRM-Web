import CryptoKit
import Foundation

/// Saves manually pasted credentials to project folders and selected chat cards.
/// Passwords are kept in Keychain; SQLite contains login and import metadata only.
actor ProjectAccessImportService {
    private static let sourceName = "Ручной импорт"
    private static let maximumRows = 1_000

    private let repository: CRMRepository
    private var isImporting = false

    init(repository: CRMRepository) {
        self.repository = repository
    }

    static func passwordAccount(_ id: String) -> String { "crm.project-access.\(id).password" }

    static func removeStoredSecret(for id: String) throws {
        try KeychainStore.delete(passwordAccount(id))
        try? KeychainStore.delete("crm.project-access.\(id).sheets.login.ignored-sha256")
        try? KeychainStore.delete("crm.project-access.\(id).sheets.password.ignored-sha256")
    }

    /// Clears only credentials and metadata that belonged to the retired
    /// Sheets integration. Google Calendar's separate OAuth credentials stay intact.
    static func removeLegacyGoogleSheetsConfiguration() {
        [
            "google.sheets.project-access.tokens",
            "google.sheets.project-access.oauth-state",
            "google.sheets.project-access.spreadsheet-id",
            "google.sheets.project-access.sheet-id",
            "google.sheets.project-access.sheet-name",
            "google.sheets.project-access.last-successful-sync",
        ].forEach { try? KeychainStore.delete($0) }
    }

    func importRows(_ rows: [ProjectAccessImportRowInput]) async throws -> ProjectAccessImportResultDTO {
        guard !isImporting else { throw ImportError.operationInProgress }
        guard !rows.isEmpty else { throw ImportError.emptyBatch }
        guard rows.count <= Self.maximumRows else { throw ImportError.tooManyRows }

        isImporting = true
        defer { isImporting = false }

        let folderIDs = Set(try await repository.folders().map(\.id))
        var seenKeys = Set<String>()
        var created = 0
        var updated = 0
        var unchanged = 0
        var issues: [ProjectAccessImportIssueDTO] = []

        for (index, row) in rows.enumerated() {
            do {
                let projectID = row.projectID?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                let chatIDText = row.chatID?.trimmingCharacters(in: .whitespacesAndNewlines)
                let login = row.login.trimmingCharacters(in: .whitespacesAndNewlines)
                let title = row.title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                let chatTitle = row.chatTitle?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                let password = row.password ?? ""
                guard projectID.isEmpty || folderIDs.contains(projectID) else { throw ImportError.projectNotFound }
                guard !login.isEmpty else { throw ImportError.loginMissing }
                guard login.count <= 512 else { throw ImportError.loginTooLong }
                guard title.count <= 160 else { throw ImportError.titleTooLong }
                guard chatTitle.count <= 160 else { throw ImportError.titleTooLong }
                guard password.count <= 4_096 else { throw ImportError.passwordTooLong }

                let chatID: Int64?
                if let chatIDText, !chatIDText.isEmpty {
                    guard let parsedChatID = Int64(chatIDText), try await repository.chat(telegramID: parsedChatID) != nil else {
                        throw ImportError.chatNotFound
                    }
                    chatID = parsedChatID
                } else {
                    chatID = nil
                }

                guard !projectID.isEmpty || chatID != nil else { throw ImportError.targetMissing }

                let batchKey = "\(projectID)\u{0}\(chatIDText ?? "")\u{0}\(Self.normalized(title))\u{0}\(Self.normalized(login))"
                guard seenKeys.insert(batchKey).inserted else { throw ImportError.duplicateRow }

                var outcome: Outcome = .unchanged
                if !projectID.isEmpty {
                    let sourceKey = Self.makeSourceKey(projectID: projectID, title: title, login: login)
                    outcome = try await importRow(row, sourceKey: sourceKey, folderIDs: folderIDs)
                }
                if let chatID {
                    let chatOutcome = try await importChatAccess(row, chatID: chatID)
                    outcome = Self.combined(outcome, chatOutcome)
                }
                switch outcome {
                case .created: created += 1
                case .updated: updated += 1
                case .unchanged: unchanged += 1
                }
            } catch let error as ImportError {
                issues.append(ProjectAccessImportIssueDTO(rowNumber: index + 1, reason: error.errorDescription ?? "Строка пропущена."))
            } catch {
                // Never return an underlying Keychain, SQLite, or input value in the response.
                issues.append(ProjectAccessImportIssueDTO(rowNumber: index + 1, reason: "Не удалось сохранить строку в локальной CRM."))
            }
        }

        return ProjectAccessImportResultDTO(
            created: created,
            updated: updated,
            unchanged: unchanged,
            failed: issues.count,
            issues: issues
        )
    }

    func projectAccesses(projectID: String) async throws -> [ProjectAccessDTO] {
        let records = try await repository.projectAccesses(projectID: projectID)
        return try records.map { record in
            let password = try KeychainStore.read(Self.passwordAccount(record.id))
            return ProjectAccessDTO(record, hasPassword: password?.isEmpty == false)
        }
    }

    func projectAccessPassword(id: String) async throws -> SecretValueDTO {
        guard try await repository.projectAccess(id: id) != nil else { throw ImportError.accessNotFound }
        guard let password = try KeychainStore.read(Self.passwordAccount(id)), !password.isEmpty else {
            throw ImportError.passwordUnavailable
        }
        return SecretValueDTO(value: password)
    }

    func deleteProjectAccess(id: String) async throws {
        guard try await repository.projectAccess(id: id) != nil else { throw ImportError.accessNotFound }
        try await repository.deleteProjectAccess(id: id)
        try Self.removeStoredSecret(for: id)
    }

    private enum Outcome { case created, updated, unchanged }

    private static func chatAccessPasswordAccount(_ id: String) -> String { "crm.client-access.\(id).password" }

    private static func combined(_ first: Outcome, _ second: Outcome) -> Outcome {
        if case .created = first { return .created }
        if case .created = second { return .created }
        if case .updated = first { return .updated }
        if case .updated = second { return .updated }
        return .unchanged
    }

    private func importRow(
        _ input: ProjectAccessImportRowInput,
        sourceKey: String,
        folderIDs: Set<String>
    ) async throws -> Outcome {
        let projectID = input.projectID?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let login = input.login.trimmingCharacters(in: .whitespacesAndNewlines)
        let title = input.title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let password = input.password ?? ""

        guard folderIDs.contains(projectID) else { throw ImportError.projectNotFound }
        guard !login.isEmpty else { throw ImportError.loginMissing }
        guard login.count <= 512 else { throw ImportError.loginTooLong }
        guard title.count <= 160 else { throw ImportError.titleTooLong }
        guard password.count <= 4_096 else { throw ImportError.passwordTooLong }

        var existing = try await repository.projectAccess(sourceKey: sourceKey)
        if existing == nil {
            existing = try await matchingExistingAccess(projectID: projectID, title: title, login: login)
        }

        let displayTitle = title.isEmpty ? String(login.prefix(120)) : title
        let oldLogin = existing?.login
        let oldTitle = existing?.title
        let oldPassword = try existing.flatMap { record in
            try KeychainStore.read(Self.passwordAccount(record.id))
        }

        let record: CRMProjectAccessRecord
        let isNew = existing == nil
        if let existing {
            if existing.sourceKey != sourceKey {
                record = try await repository.remapProjectAccess(
                    id: existing.id,
                    projectID: projectID,
                    sourceKey: sourceKey,
                    sourceName: Self.sourceName,
                    title: displayTitle
                )
            } else {
                record = existing
            }
        } else {
            record = try await repository.createProjectAccess(
                projectID: projectID,
                sourceKey: sourceKey,
                sourceName: Self.sourceName,
                title: displayTitle
            )
        }

        _ = try await repository.updateProjectAccessMetadata(
            id: record.id,
            sourceName: Self.sourceName,
            title: displayTitle
        )
        _ = try await repository.updateProjectAccessLogin(
            id: record.id,
            login: login,
            syncState: "active",
            syncedAt: Date()
        )

        let passwordChanged = !password.isEmpty && oldPassword != password
        if passwordChanged {
            try KeychainStore.save(password, account: Self.passwordAccount(record.id))
            _ = try await repository.updateProjectAccessPasswordState(id: record.id, syncState: "active", syncedAt: Date())
        }

        guard isNew == false else { return .created }
        return oldLogin != login || oldTitle != displayTitle || passwordChanged ? .updated : .unchanged
    }

    private func importChatAccess(_ input: ProjectAccessImportRowInput, chatID: Int64) async throws -> Outcome {
        guard let chat = try await repository.chat(telegramID: chatID) else { throw ImportError.chatNotFound }
        let suppliedTitle = input.chatTitle?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let title = suppliedTitle.isEmpty ? chat.title : suppliedTitle
        let login = input.login.trimmingCharacters(in: .whitespacesAndNewlines)
        let password = input.password ?? ""
        guard !title.isEmpty else { throw ImportError.titleTooLong }
        guard title.count <= 160 else { throw ImportError.titleTooLong }
        guard !login.isEmpty else { throw ImportError.loginMissing }

        let existingRecords = try await repository.clientAccesses(telegramID: chatID)
        let normalizedTitle = Self.normalized(title)
        let normalizedLogin = Self.normalized(login)
        let matches = existingRecords.filter {
            Self.normalized($0.title) == normalizedTitle && Self.normalized($0.login) == normalizedLogin
        }
        guard matches.count <= 1 else { throw ImportError.ambiguousExistingAccess }

        if let existing = matches.first {
            let oldPassword = try KeychainStore.read(Self.chatAccessPasswordAccount(existing.id))
            _ = try await repository.updateClientAccess(id: existing.id, title: title, login: login, url: nil, note: nil)
            let passwordChanged = !password.isEmpty && oldPassword != password
            if passwordChanged { try KeychainStore.save(password, account: Self.chatAccessPasswordAccount(existing.id)) }
            return existing.title != title || existing.login != login || passwordChanged ? .updated : .unchanged
        }

        let record = try await repository.createClientAccess(
            telegramID: chatID,
            title: title,
            login: login,
            url: "",
            note: ""
        )
        do {
            if !password.isEmpty { try KeychainStore.save(password, account: Self.chatAccessPasswordAccount(record.id)) }
        } catch {
            try? await repository.deleteClientAccess(id: record.id)
            throw error
        }
        return .created
    }

    private func matchingExistingAccess(projectID: String, title: String, login: String) async throws -> CRMProjectAccessRecord? {
        let projectRecords = try await repository.projectAccesses(projectID: projectID)
        if !title.isEmpty {
            let normalizedTitle = Self.normalized(title)
            let titled = projectRecords.filter { Self.normalized($0.title) == normalizedTitle }
            if titled.count == 1 { return titled[0] }
            if titled.count > 1 { throw ImportError.ambiguousExistingAccess }
        }

        let normalizedLogin = Self.normalized(login)
        let records = projectRecords.filter {
            Self.normalized($0.login) == normalizedLogin
        }
        guard !records.isEmpty else { return nil }
        if title.isEmpty, records.count == 1 { return records[0] }

        let normalizedTitle = Self.normalized(title)
        let titled = records.filter { Self.normalized($0.title) == normalizedTitle }
        if titled.count == 1 { return titled[0] }
        if title.isEmpty, records.count > 1 { throw ImportError.ambiguousExistingAccess }
        if titled.count > 1 { throw ImportError.ambiguousExistingAccess }
        return nil
    }

    private static func makeSourceKey(projectID: String, title: String, login: String) -> String {
        let identity = "\(projectID)\u{0}\(Self.normalized(title))\u{0}\(Self.normalized(login))"
        let digest = SHA256.hash(data: Data(identity.utf8)).map { String(format: "%02x", $0) }.joined()
        return "manual-import:\(digest)"
    }

    private static func normalized(_ value: String) -> String {
        value.folding(options: [.diacriticInsensitive, .caseInsensitive, .widthInsensitive], locale: Locale(identifier: "ru_RU"))
            .unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) }
            .map(String.init)
            .joined()
    }

    private enum ImportError: LocalizedError {
        case operationInProgress
        case emptyBatch
        case tooManyRows
        case targetMissing
        case projectNotFound
        case chatNotFound
        case loginMissing
        case loginTooLong
        case titleTooLong
        case passwordTooLong
        case duplicateRow
        case ambiguousExistingAccess
        case accessNotFound
        case passwordUnavailable

        var errorDescription: String? {
            switch self {
            case .operationInProgress: "Импорт уже выполняется. Подождите и повторите действие."
            case .emptyBatch: "Не найдено строк для импорта."
            case .tooManyRows: "За один раз можно импортировать не более 1000 строк."
            case .targetMissing: "Выберите папку проекта или диалог Morgan CRM для этой строки."
            case .projectNotFound: "Выбранный проект больше не существует. Обновите страницу и сопоставьте строку заново."
            case .chatNotFound: "Выбранный диалог больше не существует. Обновите страницу и назначьте диалог заново."
            case .loginMissing: "В строке не указан логин."
            case .loginTooLong: "Логин слишком длинный. Максимальная длина — 512 символов."
            case .titleTooLong: "Название доступа слишком длинное. Максимальная длина — 160 символов."
            case .passwordTooLong: "Пароль слишком длинный. Максимальная длина — 4096 символов."
            case .duplicateRow: "Такая же строка уже есть в текущем импорте. Удалите дубликат перед сохранением."
            case .ambiguousExistingAccess: "Найдено несколько похожих доступов. Уточните назначение и логин перед импортом."
            case .accessNotFound: "Доступ проекта не найден."
            case .passwordUnavailable: "Пароль для этого доступа не найден в Keychain."
            }
        }
    }
}
