import Hummingbird
import HummingbirdWebSocket
import ServiceLifecycle
import NIOCore
import Foundation

extension AuthorizationDTO: ResponseCodable {}
extension ChatDTO: ResponseCodable {}
extension MessageDTO: ResponseCodable {}
extension MessagePageDTO: ResponseCodable {}
extension ChatContextDTO: ResponseCodable {}
extension ChatDetailsDTO: ResponseCodable {}
extension ChatParticipantDTO: ResponseCodable {}
extension CRMCatalogDTO: ResponseCodable {}
extension TaskDTO: ResponseCodable {}
extension FileProgressDTO: ResponseCodable {}
extension MentionFeedItemDTO: ResponseCodable {}
extension ClientAccessDTO: ResponseCodable {}
extension UsefulLinkDTO: ResponseCodable {}
extension FocusLinkDTO: ResponseCodable {}
extension SecretValueDTO: ResponseCodable {}
extension ReactionOptionDTO: ResponseCodable {}
extension FocusDTO: ResponseCodable {}
extension FocusNoteDTO: ResponseCodable {}
extension CalendarSnapshotDTO: ResponseCodable {}
extension CalendarInfoDTO: ResponseCodable {}
extension CalendarAgendaDTO: ResponseCodable {}
extension CalendarEventDTO: ResponseCodable {}
extension BotInfoDTO: ResponseCodable {}
extension PinnedMessagesDTO: ResponseCodable {}
extension SharedPageDTO: ResponseCodable {}
extension SharedCountsDTO: ResponseCodable {}
extension CommonGroupsDTO: ResponseCodable {}
extension CallbackAnswerDTO: ResponseCodable {}
extension WebAppLaunchDTO: ResponseCodable {}
extension ProjectAccessDTO: ResponseCodable {}
extension ProjectAccessImportResultDTO: ResponseCodable {}
extension MeetingLinkSettingsDTO: ResponseCodable {}
extension HealthDTO: ResponseCodable {}
extension AgentOverviewDTO: ResponseCodable {}
extension AgentEntryDTO: ResponseCodable {}
extension AgentProjectDTO: ResponseCodable {}
extension AgentFileDTO: ResponseCodable {}
extension AgentBridgeDTO: ResponseCodable {}
extension AgentTrashDTO: ResponseCodable {}
extension AgentReferencesDTO: ResponseCodable {}
extension AgentRenameDTO: ResponseCodable {}
extension AgentMergePreviewDTO: ResponseCodable {}
extension AgentMergeDTO: ResponseCodable {}
extension AgentJobDTO: ResponseCodable {}
extension SystemSnapshotDTO: ResponseCodable {}
extension HistoryDiagnosticsDTO: ResponseCodable {}

public enum WebApplication {
    public static func run() async throws {
        let repository = try CRMRepository(databaseURL: AppPaths.crmDatabase())
        try await repository.initialize()
        let eventHub = EventHub()
        let telegram = TelegramEngine(repository: repository, eventHub: eventHub)
        let calendarService = CalendarService()
        ProjectAccessImportService.removeLegacyGoogleSheetsConfiguration()
        let projectAccessImport = ProjectAccessImportService(repository: repository)
        let meetingLink = MeetingLinkService()
        let systemMonitor = SystemMonitor()
        await telegram.start()
        let whatsapp = WhatsAppBridge(repository: repository, eventHub: eventHub)
        await whatsapp.start()

        let router = Router(context: MorganRequestContext.self)
        router.get("/health") { _, _ -> HealthDTO in HealthDTO(status: "ok") }
        router.get("/api/system/monitor") { _, _ async -> SystemSnapshotDTO in
            await systemMonitor.snapshot()
        }
        // Agents: the project shell over ~/AI_Workspace/Agents. The web proxy keeps these local-only.
        let agents = AgentWorkspace.standard()
        router.get("/api/agents/overview") { _, _ async throws -> AgentOverviewDTO in
            do { return try agents.overview() } catch { throw httpError(error) }
        }
        router.get("/api/agents/list") { request, _ async throws -> [AgentEntryDTO] in
            do { return try agents.list(path: queryValue(request, named: "p") ?? "") } catch { throw httpError(error) }
        }
        router.get("/api/agents/search") { request, _ async throws -> [AgentEntryDTO] in
            agents.search(query: queryValue(request, named: "q") ?? "")
        }
        router.get("/api/agents/file") { request, _ async throws -> AgentFileDTO in
            do { return try agents.read(path: queryValue(request, named: "p") ?? "") } catch { throw httpError(error) }
        }
        router.get("/api/agents/bridge") { request, _ async throws -> AgentBridgeDTO in
            do { return try agents.bridge(project: queryValue(request, named: "p") ?? "") } catch { throw httpError(error) }
        }
        router.get("/api/agents/raw") { request, _ async throws -> Response in
            let file: (url: URL, mimeType: String)
            do { file = try agents.raw(path: queryValue(request, named: "p") ?? "") } catch { throw httpError(error) }
            let data = try Data(contentsOf: file.url, options: .mappedIfSafe)
            var headers = HTTPFields()
            headers[.contentType] = file.mimeType
            headers[.cacheControl] = "no-store, private"
            headers[.acceptRanges] = "bytes"
            if request.uri.queryParameters["download"] != nil {
                let encoded = file.url.lastPathComponent.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "file"
                headers[.contentDisposition] = "attachment; filename*=UTF-8''\(encoded)"
            }
            if let rangeHeader = request.headers[.range], let range = Self.mediaByteRange(rangeHeader, totalSize: data.count) {
                headers[.contentRange] = "bytes \(range.lowerBound)-\(range.upperBound - 1)/\(data.count)"
                headers[.contentLength] = String(range.count)
                return Response(status: .partialContent, headers: headers, body: .init(byteBuffer: ByteBuffer(data: data.subdata(in: range))))
            }
            headers[.contentLength] = String(data.count)
            return Response(status: .ok, headers: headers, body: .init(byteBuffer: ByteBuffer(data: data)))
        }
        router.put("/api/agents/file") { request, context async throws -> AgentFileDTO in
            let input = try await request.decode(as: AgentWriteInput.self, context: context)
            do { return try agents.write(path: input.path, content: input.content) } catch { throw httpError(error) }
        }
        router.post("/api/agents/file") { request, context async throws -> AgentFileDTO in
            let input = try await request.decode(as: AgentPathInput.self, context: context)
            do { return try agents.createFile(path: input.path) } catch { throw httpError(error) }
        }
        router.post("/api/agents/folder") { request, context async throws -> HealthDTO in
            let input = try await request.decode(as: AgentPathInput.self, context: context)
            do { try agents.makeFolder(path: input.path) } catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.post("/api/agents/project") { request, context async throws -> AgentProjectDTO in
            let input = try await request.decode(as: AgentProjectInput.self, context: context)
            do { return try agents.createProject(name: input.name) } catch { throw httpError(error) }
        }
        router.post("/api/agents/move") { request, context async throws -> HealthDTO in
            let input = try await request.decode(as: AgentMoveInput.self, context: context)
            do { try agents.move(from: input.from, to: input.to) } catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.get("/api/agents/references") { request, _ async throws -> AgentReferencesDTO in
            do { return try agents.references(project: queryValue(request, named: "p") ?? "") } catch { throw httpError(error) }
        }
        router.post("/api/agents/rename-project") { request, context async throws -> AgentRenameDTO in
            let input = try await request.decode(as: AgentRenameInput.self, context: context)
            do {
                let result = try agents.renameProject(from: input.from, toTitle: input.title)
                try await repository.renameAgentProject(from: input.from, to: result.name)
                return result
            } catch { throw httpError(error) }
        }
        router.get("/api/agents/merge-preview") { request, _ async throws -> AgentMergePreviewDTO in
            do {
                return try agents.mergePreview(
                    from: queryValue(request, named: "from") ?? "", to: queryValue(request, named: "to") ?? "",
                    mode: queryValue(request, named: "mode") ?? "merge"
                )
            } catch { throw httpError(error) }
        }
        let agentJobs = AgentJobCenter()
        router.post("/api/agents/merge") { request, context async throws -> AgentJobDTO in
            let input = try await request.decode(as: AgentMergeInput.self, context: context)
            return agentJobs.startMerge(title: "Объединяю «\(input.from)» → «\(input.to)»") { handle in
                let result = try agents.merge(from: input.from, to: input.to, mode: input.mode, handle: handle)
                try await repository.renameAgentProject(from: input.from, to: input.to)
                return result
            }
        }
        router.get("/api/agents/jobs/{jobID}") { _, context async throws -> AgentJobDTO in
            guard let job = agentJobs.snapshot(id: try context.parameters.require("jobID")) else {
                throw HTTPError(.notFound, message: "Задача не найдена или уже забыта.")
            }
            return job
        }
        router.post("/api/agents/jobs/{jobID}/cancel") { _, context async throws -> AgentJobDTO in
            guard let job = agentJobs.cancel(id: try context.parameters.require("jobID")) else {
                throw HTTPError(.notFound, message: "Задача не найдена или уже забыта.")
            }
            return job
        }
        router.post("/api/agents/trash") { request, context async throws -> AgentTrashDTO in
            let input = try await request.decode(as: AgentPathInput.self, context: context)
            do { return AgentTrashDTO(quarantinePath: try agents.trash(path: input.path)) } catch { throw httpError(error) }
        }
        router.post("/api/agents/upload") { request, context async throws -> AgentEntryDTO in
            let input = try await request.decode(as: AgentUploadInput.self, context: context)
            guard let data = Data(base64Encoded: input.dataBase64) else { throw HTTPError(.badRequest, message: "Файл повреждён при передаче.") }
            do { return try agents.upload(directory: input.path, fileName: input.fileName, data: data) } catch { throw httpError(error) }
        }
        router.post("/api/agents/reveal") { request, context async throws -> HealthDTO in
            let input = try await request.decode(as: AgentPathInput.self, context: context)
            do { try agents.reveal(path: input.path) } catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.get("/api/status") { _, _ -> AuthorizationDTO in await telegram.status() }
        router.post("/api/telegram/credentials") { request, context async throws -> AuthorizationDTO in
            let input = try await request.decode(as: TelegramCredentialsInput.self, context: context)
            do { return try await telegram.configure(apiID: input.apiID, apiHash: input.apiHash) }
            catch { throw httpError(error) }
        }
        router.post("/api/telegram/authorization") { request, context async throws -> AuthorizationDTO in
            let input = try await request.decode(as: AuthorizationInput.self, context: context)
            do { return try await telegram.submitAuthorization(input) }
            catch { throw httpError(error) }
        }
        router.get("/api/chats") { request, _ async throws -> [ChatDTO] in
            do {
                return try await telegram.chats(
                    search: queryValue(request, named: "q"),
                    lane: queryValue(request, named: "lane")
                )
            } catch { throw httpError(error) }
        }
        router.get("/api/catalog") { _, _ async throws -> CRMCatalogDTO in
            do { return try await telegram.catalog() }
            catch { throw httpError(error) }
        }
        router.post("/api/catalog/folders") { request, context async throws -> CRMCatalogDTO in
            let input = try await request.decode(as: FolderInput.self, context: context)
            do { return try await telegram.createFolder(input) }
            catch { throw httpError(error) }
        }
        router.patch("/api/catalog/folders/{id}") { request, context async throws -> CRMCatalogDTO in
            let id = try context.parameters.require("id")
            let input = try await request.decode(as: FolderInput.self, context: context)
            do { return try await telegram.updateFolder(id: id, input: input) }
            catch { throw httpError(error) }
        }
        router.delete("/api/catalog/folders/{id}") { _, context async throws -> CRMCatalogDTO in
            let id = try context.parameters.require("id")
            do { return try await telegram.deleteFolder(id: id) }
            catch { throw httpError(error) }
        }
        router.post("/api/catalog/folders/reorder") { request, context async throws -> CRMCatalogDTO in
            let input = try await request.decode(as: ReorderInput.self, context: context)
            do { return try await telegram.reorderFolders(ids: input.ids) }
            catch { throw httpError(error) }
        }
        router.post("/api/catalog/statuses") { request, context async throws -> CRMCatalogDTO in
            let input = try await request.decode(as: StatusInput.self, context: context)
            do { return try await telegram.createStatus(input) }
            catch { throw httpError(error) }
        }
        router.patch("/api/catalog/statuses/{id}") { request, context async throws -> CRMCatalogDTO in
            let id = try context.parameters.require("id")
            let input = try await request.decode(as: StatusInput.self, context: context)
            do { return try await telegram.updateStatus(id: id, input: input) }
            catch { throw httpError(error) }
        }
        router.delete("/api/catalog/statuses/{id}") { request, context async throws -> CRMCatalogDTO in
            let id = try context.parameters.require("id")
            do { return try await telegram.deleteStatus(id: id, replacementID: queryValue(request, named: "replacement")) }
            catch { throw httpError(error) }
        }
        router.post("/api/catalog/statuses/reorder") { request, context async throws -> CRMCatalogDTO in
            let input = try await request.decode(as: ReorderInput.self, context: context)
            do { return try await telegram.reorderStatuses(ids: input.ids) }
            catch { throw httpError(error) }
        }
        router.post("/api/catalog/{kind}") { request, context async throws -> CRMCatalogDTO in
            let kind = try requireVocabulary(context)
            let input = try await request.decode(as: VocabularyInput.self, context: context)
            do { return try await telegram.createVocabulary(kind: kind, input: input) }
            catch { throw httpError(error) }
        }
        router.patch("/api/catalog/{kind}/{id}") { request, context async throws -> CRMCatalogDTO in
            let kind = try requireVocabulary(context)
            let id = try context.parameters.require("id")
            let input = try await request.decode(as: VocabularyInput.self, context: context)
            do { return try await telegram.updateVocabulary(kind: kind, id: id, input: input) }
            catch { throw httpError(error) }
        }
        router.delete("/api/catalog/{kind}/{id}") { _, context async throws -> CRMCatalogDTO in
            let kind = try requireVocabulary(context)
            let id = try context.parameters.require("id")
            do { return try await telegram.deleteVocabulary(kind: kind, id: id) }
            catch { throw httpError(error) }
        }
        router.post("/api/chats/visibility") { request, context async throws -> [ChatDTO] in
            let input = try await request.decode(as: VisibilityInput.self, context: context)
            do { return try await telegram.setVisibility(input) }
            catch { throw httpError(error) }
        }
        router.get("/api/chats/{chatID}") { _, context async throws -> ChatContextDTO in
            let chatID = try requireChatID(context)
            do { return try await telegram.chatContext(chatID: chatID) }
            catch { throw httpError(error) }
        }
        router.post("/api/chats/{chatID}/open") { _, context async throws -> MessagePageDTO in
            let chatID = try requireChatID(context)
            do { return try await telegram.openChat(chatID) }
            catch { throw httpError(error) }
        }
        router.post("/api/chats/{chatID}/close") { _, context async throws -> HealthDTO in
            let chatID = try requireChatID(context)
            await telegram.closeChat(chatID)
            return HealthDTO(status: "ok")
        }
        router.get("/api/chats/{chatID}/messages") { request, context async throws -> MessagePageDTO in
            let chatID = try requireChatID(context)
            let before = queryValue(request, named: "before").flatMap(Int64.init)
            let after = queryValue(request, named: "after").flatMap(Int64.init)
            do {
                return try await telegram.history(chatID: chatID, cursor: before ?? after, direction: after == nil ? "older" : "newer")
            } catch { throw httpError(error) }
        }
        router.get("/api/chats/{chatID}/history-diagnostics") { _, context async throws -> HistoryDiagnosticsDTO in
            let chatID = try requireChatID(context)
            return await telegram.historyDiagnostics(chatID: chatID)
        }

        router.get("/api/chats/{chatID}/scheduled-messages") { _, context async throws -> [ScheduledMessageDTO] in
            let chatID = try requireChatID(context)
            return await telegram.scheduledMessages(chatID: chatID)
        }
        router.put("/api/chats/{chatID}/draft") { request, context async throws -> HealthDTO in
            let chatID = try requireChatID(context)
            let input = try await request.decode(
                as: DraftInput.self,
                context: context
            )

            do {
                try await telegram.setDraft(
                    chatID: chatID,
                    text: input.text,
                    replyTo: input.replyToMessageID.flatMap(Int64.init)
                )

                return HealthDTO(status: "ok")
            } catch {
                throw httpError(error)
            }
        }

        router.post("/api/chats/{chatID}/messages") { request, context async throws -> MessageDTO in
            let chatID = try requireChatID(context)
            let input = try await request.decode(as: SendMessageInput.self, context: context)
            let scheduledFor: Date?
            if let rawDate = input.scheduledFor {
                let formatter = ISO8601DateFormatter()
                formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
                guard let date = formatter.date(from: rawDate) else {
                    throw HTTPError(.badRequest, message: "Некорректное время отложенной отправки.")
                }
                scheduledFor = date
            } else {
                scheduledFor = nil
            }
            do {
                return try await telegram.sendText(
                    chatID: chatID,
                    text: input.text,
                    replyTo: input.replyToMessageID.flatMap(Int64.init),
                    scheduledFor: scheduledFor,
                    mentions: input.mentions ?? [],
                    quote: input.replyQuote,
                    quotePosition: input.replyQuotePosition
                )
            }
            catch { throw httpError(error) }
        }
        router.post("/api/chats/{chatID}/media") { request, context async throws -> MessageDTO in
            let chatID = try requireChatID(context)
            let input = try await request.decode(as: SendMediaInput.self, context: context)
            do { return try await telegram.sendMedia(chatID: chatID, input: input) }
            catch { throw httpError(error) }
        }
        // A large file travels as the raw request body (not base64 inside JSON) and is written to disk piece by piece, so a
        // video of a gigabyte never sits in memory. Details ride in the query string.
        router.post("/api/chats/{chatID}/media/upload") { request, context async throws -> MessageDTO in
            let chatID = try requireChatID(context)
            let query = request.uri.queryParameters
            let rawName = String(query["fileName"] ?? "")
            let safeName = URL(fileURLWithPath: rawName).lastPathComponent
            guard !safeName.isEmpty, safeName != ".", safeName != ".." else { throw HTTPError(.badRequest, message: "Нет имени файла.") }
            let root = try AppPaths.uploadsDirectory()
            let fileURL = root.appendingPathComponent(UUID().uuidString).appendingPathComponent(safeName)
            try AppPaths.createPrivateDirectory(fileURL.deletingLastPathComponent())
            guard FileManager.default.createFile(atPath: fileURL.path, contents: nil, attributes: [.posixPermissions: NSNumber(value: 0o600)]) else {
                throw HTTPError(.internalServerError, message: "Не удалось создать файл для загрузки.")
            }
            var total: Int64 = 0
            do {
                let handle = try FileHandle(forWritingTo: fileURL)
                defer { try? handle.close() }
                for try await buffer in request.body {
                    total += Int64(buffer.readableBytes)
                    guard total <= TelegramEngine.maxStreamedUploadBytes else { throw HTTPError(.contentTooLarge, message: "Файл больше 2 ГБ: Telegram такой не принимает.") }
                    try handle.write(contentsOf: Data(buffer: buffer))
                }
            } catch {
                try? FileManager.default.removeItem(at: fileURL.deletingLastPathComponent())
                throw error
            }
            guard total > 0 else {
                try? FileManager.default.removeItem(at: fileURL.deletingLastPathComponent())
                throw HTTPError(.badRequest, message: "Файл пустой.")
            }
            let flag = { (name: String) -> Bool in query[Substring(name)].map { String($0) == "1" } ?? false }
            let input = SendMediaInput(
                fileName: safeName, mimeType: String(query["mimeType"] ?? "application/octet-stream"), dataBase64: "",
                caption: query["caption"].map(String.init), replyToMessageID: query["replyTo"].map(String.init),
                asVideoNote: flag("asVideoNote"), duration: query["duration"].flatMap { Int(String($0)) },
                asFile: flag("asFile"), asVoice: flag("asVoice")
            )
            do { return try await telegram.sendMediaFile(chatID: chatID, fileURL: fileURL, byteCount: Int(total), input: input) }
            catch { throw httpError(error) }
        }
        router.post("/api/chats/{chatID}/media/album") { request, context async throws -> [MessageDTO] in
            let chatID = try requireChatID(context)
            let input = try await request.decode(as: SendAlbumInput.self, context: context)
            do { return try await telegram.sendAlbum(chatID: chatID, input: input) }
            catch { throw httpError(error) }
        }
        router.get("/api/chats/{chatID}/details") { _, context async throws -> ChatDetailsDTO in
            let chatID = try requireChatID(context)
            guard let details = await telegram.details(chatID: chatID) else {
                throw HTTPError(.notFound, message: "Telegram пока не дал сведения об этом чате.")
            }
            return details
        }
        router.get("/api/chats/{chatID}/participants") { _, context async throws -> [ChatParticipantDTO] in
            let chatID = try requireChatID(context)
            do { return try await telegram.participants(chatID: chatID) }
            catch { throw httpError(error) }
        }
        router.get("/api/chats/{chatID}/shared") { request, context async throws -> SharedPageDTO in
            let chatID = try requireChatID(context)
            guard let kind = queryValue(request, named: "kind") else { throw HTTPError(.badRequest, message: "Укажите тип материалов.") }
            let cursor = queryValue(request, named: "from").flatMap { Int64($0) }
            let limit = queryValue(request, named: "limit").flatMap { Int($0) } ?? 30
            do { return try await telegram.sharedMessages(chatID: chatID, kind: kind, cursor: cursor, limit: limit) } catch { throw httpError(error) }
        }
        router.get("/api/chats/{chatID}/shared/counts") { _, context async throws -> SharedCountsDTO in
            let chatID = try requireChatID(context)
            do { return try await telegram.sharedCounts(chatID: chatID) } catch { throw httpError(error) }
        }
        router.get("/api/chats/{chatID}/common-groups") { _, context async throws -> CommonGroupsDTO in
            let chatID = try requireChatID(context)
            do { return try await telegram.commonGroups(chatID: chatID) } catch { throw httpError(error) }
        }
        router.get("/api/chats/{chatID}/pinned") { _, context async throws -> PinnedMessagesDTO in
            let chatID = try requireChatID(context)
            do { return try await telegram.pinnedMessages(chatID: chatID) } catch { throw httpError(error) }
        }
        router.get("/api/chats/{chatID}/bot") { _, context async throws -> BotInfoDTO in
            let chatID = try requireChatID(context)
            do { return try await telegram.botInfo(chatID: chatID) } catch { throw httpError(error) }
        }
        router.post("/api/chats/{chatID}/messages/{messageID}/callback") { request, context async throws -> CallbackAnswerDTO in
            var chatID = try requireChatID(context)
            var messageID = try requireMessageID(context)
            (chatID, messageID) = await telegram.resolveLegacy(chatID: chatID, messageID: messageID)
            let input = try await request.decode(as: CallbackInput.self, context: context)
            do { return try await telegram.callbackAnswer(chatID: chatID, messageID: messageID, data: input.data) } catch { throw httpError(error) }
        }
        router.post("/api/chats/{chatID}/webapp") { request, context async throws -> WebAppLaunchDTO in
            let chatID = try requireChatID(context)
            let input = try await request.decode(as: WebAppInput.self, context: context)
            do { return try await telegram.openWebApp(chatID: chatID, input: input) } catch { throw httpError(error) }
        }
        router.post("/api/webapp/{launchID}/close") { _, context async throws -> HealthDTO in
            if let launch = Int64(try context.parameters.require("launchID")) { await telegram.closeWebApp(launchID: launch) }
            return HealthDTO(status: "ok")
        }
        router.get("/api/chats/{chatID}/messages/{messageID}/actions") { _, context async throws -> MessageDTO in
            var chatID = try requireChatID(context)
            var messageID = try requireMessageID(context)
            (chatID, messageID) = await telegram.resolveLegacy(chatID: chatID, messageID: messageID)
            do { return try await telegram.messageCapabilities(chatID: chatID, messageID: messageID) }
            catch { throw httpError(error) }
        }
        router.get("/api/chats/{chatID}/messages/{messageID}/context") { _, context async throws -> MessagePageDTO in
            var chatID = try requireChatID(context)
            var messageID = try requireMessageID(context)
            (chatID, messageID) = await telegram.resolveLegacy(chatID: chatID, messageID: messageID)
            do { return try await telegram.messageContext(chatID: chatID, messageID: messageID) }
            catch { throw httpError(error) }
        }
        router.get("/api/chats/{chatID}/messages/{messageID}/available-reactions") { _, context async throws -> [ReactionOptionDTO] in
            var chatID = try requireChatID(context)
            var messageID = try requireMessageID(context)
            (chatID, messageID) = await telegram.resolveLegacy(chatID: chatID, messageID: messageID)
            do { return try await telegram.availableReactions(chatID: chatID, messageID: messageID) }
            catch { throw httpError(error) }
        }
        router.patch("/api/chats/{chatID}/messages/{messageID}") { request, context async throws -> MessageDTO in
            var chatID = try requireChatID(context)
            var messageID = try requireMessageID(context)
            (chatID, messageID) = await telegram.resolveLegacy(chatID: chatID, messageID: messageID)
            let input = try await request.decode(as: EditMessageInput.self, context: context)
            do { return try await telegram.editMessage(chatID: chatID, messageID: messageID, text: input.text) }
            catch { throw httpError(error) }
        }
        router.patch("/api/chats/{chatID}/scheduled-messages/{messageID}") { request, context async throws -> HealthDTO in
            var chatID = try requireChatID(context)
            var messageID = try requireMessageID(context)
            (chatID, messageID) = await telegram.resolveLegacy(chatID: chatID, messageID: messageID)
            let input = try await request.decode(as: EditScheduledMessageInput.self, context: context)

            let formatter = ISO8601DateFormatter()
            formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]

            guard let scheduledFor = formatter.date(from: input.scheduledFor) else {
                throw HTTPError(.badRequest, message: "Некорректное время отложенной отправки.")
            }

            do {
                try await telegram.editScheduledMessageTime(
                    chatID: chatID,
                    messageID: messageID,
                    scheduledFor: scheduledFor
                )
            } catch {
                throw httpError(error)
            }

            return HealthDTO(status: "ok")
        }

        router.delete("/api/chats/{chatID}/messages/{messageID}") { request, context async throws -> HealthDTO in
            var chatID = try requireChatID(context)
            var messageID = try requireMessageID(context)
            (chatID, messageID) = await telegram.resolveLegacy(chatID: chatID, messageID: messageID)
            let revoke = queryValue(request, named: "revoke") == "true"
            do { try await telegram.deleteMessage(chatID: chatID, messageID: messageID, revoke: revoke) }
            catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.get("/api/business") { _, _ async throws -> BusinessStateDTO in
            do { return try await telegram.businessState() } catch { throw httpError(error) }
        }
        router.put("/api/business/away") { request, context async throws -> HealthDTO in
            let input = try await request.decode(as: BusinessAwayDTO.self, context: context)
            do { try await telegram.saveAway(input) } catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.put("/api/business/greeting") { request, context async throws -> HealthDTO in
            let input = try await request.decode(as: BusinessGreetingDTO.self, context: context)
            do { try await telegram.saveGreeting(input) } catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.put("/api/business/opening-hours") { request, context async throws -> HealthDTO in
            let input = try await request.decode(as: BusinessHoursDTO.self, context: context)
            do { try await telegram.saveOpeningHours(input) } catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.post("/api/business/shortcuts") { request, context async throws -> HealthDTO in
            let input = try await request.decode(as: QuickReplyInput.self, context: context)
            do { try await telegram.addQuickReply(name: input.name, text: input.text) } catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.delete("/api/business/shortcuts/{shortcutID}") { _, context async throws -> HealthDTO in
            guard let id = context.parameters.get("shortcutID").flatMap(Int.init) else { throw HTTPError(.badRequest) }
            do { try await telegram.deleteQuickReply(id: id) } catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.post("/api/chats/{chatID}/quick-reply/{shortcutID}") { _, context async throws -> HealthDTO in
            let chatID = try requireChatID(context)
            guard let id = context.parameters.get("shortcutID").flatMap(Int.init) else { throw HTTPError(.badRequest) }
            do { try await telegram.sendQuickReply(chatID: chatID, shortcutID: id) } catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.post("/api/chats/{chatID}/messages/{messageID}/transcribe") { _, context async throws -> HealthDTO in
            var chatID = try requireChatID(context)
            var messageID = try requireMessageID(context)
            (chatID, messageID) = await telegram.resolveLegacy(chatID: chatID, messageID: messageID)
            do { try await telegram.transcribeMessage(chatID: chatID, messageID: messageID) }
            catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.post("/api/chats/{chatID}/messages/{messageID}/pin") { _, context async throws -> HealthDTO in
            var chatID = try requireChatID(context)
            var messageID = try requireMessageID(context)
            (chatID, messageID) = await telegram.resolveLegacy(chatID: chatID, messageID: messageID)
            do { try await telegram.pinMessage(chatID: chatID, messageID: messageID) }
            catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.post("/api/chats/{chatID}/messages/delete") { request, context async throws -> HealthDTO in
            let chatID = try requireChatID(context)
            let input = try await request.decode(as: DeleteMessagesInput.self, context: context)
            let messageIDs = input.messageIDs.compactMap(Int64.init)
            guard messageIDs.count == input.messageIDs.count, !messageIDs.isEmpty else {
                throw HTTPError(.badRequest, message: "Некорректные сообщения для удаления.")
            }
            do { try await telegram.deleteMessages(chatID: chatID, messageIDs: messageIDs, revoke: input.revoke ?? false) }
            catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.post("/api/chats/{chatID}/messages/forward") { request, context async throws -> HealthDTO in
            let chatID = try requireChatID(context)
            let input = try await request.decode(as: ForwardMessagesInput.self, context: context)
            let messageIDs = input.messageIDs.compactMap(Int64.init)
            guard let destinationChatID = Int64(input.destinationChatID),
                  messageIDs.count == input.messageIDs.count, !messageIDs.isEmpty else {
                throw HTTPError(.badRequest, message: "Некорректные сообщения для пересылки.")
            }
            do { try await telegram.forwardMessages(
                chatID: chatID, destinationChatID: destinationChatID, messageIDs: messageIDs,
                comment: input.comment, sendCopy: input.hideAuthor ?? false) }
            catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.post("/api/chats/{chatID}/messages/{messageID}/reactions") { request, context async throws -> HealthDTO in
            let chatID = try requireChatID(context)
            let rawMessageID = try context.parameters.require("messageID")
            guard let messageID = Int64(rawMessageID) else {
                throw HTTPError(.badRequest, message: "Некорректный идентификатор сообщения.")
            }
            let input = try await request.decode(as: ReactionInput.self, context: context)
            do { try await telegram.toggleReaction(chatID: chatID, messageID: messageID, input: input) }
            catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.post("/api/messages/{messageID}/reply") { request, context async throws -> MessageDTO in
            let rawMessageID = try context.parameters.require("messageID")
            guard let messageID = Int64(rawMessageID) else {
                throw HTTPError(.badRequest, message: "Некорректный идентификатор сообщения.")
            }
            let input = try await request.decode(as: ReplyInput.self, context: context)
            guard let chatID = Int64(input.chatID) else { throw HTTPError(.badRequest, message: "Некорректный идентификатор чата.") }
            do { return try await telegram.sendText(chatID: chatID, text: input.text, replyTo: messageID) }
            catch { throw httpError(error) }
        }
        router.patch("/api/chats/{chatID}/crm") { request, context async throws -> ChatContextDTO in
            let chatID = try requireChatID(context)
            let input = try await request.decode(as: CRMUpdateInput.self, context: context)
            do { return try await telegram.updateCRM(chatID: chatID, input: input) }
            catch { throw httpError(error) }
        }
        router.post("/api/chats/{chatID}/tasks") { request, context async throws -> TaskDTO in
            let chatID = try requireChatID(context)
            let input = try await request.decode(as: CreateTaskInput.self, context: context)
            do { return try await telegram.createTask(chatID: chatID, input: input) }
            catch { throw httpError(error) }
        }
        router.patch("/api/tasks/{taskID}") { request, context async throws -> TaskDTO in
            let taskID = try context.parameters.require("taskID")
            // A bodyless PATCH keeps meaning "toggle", which is what the
            // checkbox in the inspector and in Focus sends.
            let input = (try? await request.decode(as: UpdateTaskInput.self, context: context))
                ?? UpdateTaskInput(title: nil, dueDate: nil, clearDueDate: nil, toggle: true)
            do { return try await telegram.updateTask(id: taskID, input: input) }
            catch { throw httpError(error) }
        }
        router.delete("/api/tasks/{taskID}") { _, context async throws -> HealthDTO in
            let taskID = try context.parameters.require("taskID")
            do { try await telegram.deleteTask(id: taskID) }
            catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.get("/api/chats/{chatID}/accesses") { _, context async throws -> [ClientAccessDTO] in
            let chatID = try requireChatID(context)
            do { return try await telegram.clientAccesses(chatID: chatID) }
            catch { throw httpError(error) }
        }
        router.post("/api/chats/{chatID}/accesses") { request, context async throws -> ClientAccessDTO in
            let chatID = try requireChatID(context)
            let input = try await request.decode(as: ClientAccessInput.self, context: context)
            do { return try await telegram.createClientAccess(chatID: chatID, input: input) }
            catch { throw httpError(error) }
        }
        router.patch("/api/accesses/{id}") { request, context async throws -> ClientAccessDTO in
            let id = try context.parameters.require("id")
            let input = try await request.decode(as: ClientAccessInput.self, context: context)
            do { return try await telegram.updateClientAccess(id: id, input: input) }
            catch { throw httpError(error) }
        }
        router.get("/api/accesses/{id}/password") { _, context async throws -> SecretValueDTO in
            let id = try context.parameters.require("id")
            do { return try await telegram.clientAccessPassword(id: id) }
            catch { throw httpError(error) }
        }
        router.delete("/api/accesses/{id}") { _, context async throws -> HealthDTO in
            let id = try context.parameters.require("id")
            do { try await telegram.deleteClientAccess(id: id) }
            catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.get("/api/chats/{chatID}/links") { _, context async throws -> [UsefulLinkDTO] in
            let chatID = try requireChatID(context)
            do { return try await telegram.usefulLinks(chatID: chatID) }
            catch { throw httpError(error) }
        }
        router.post("/api/chats/{chatID}/links") { request, context async throws -> UsefulLinkDTO in
            let chatID = try requireChatID(context)
            let input = try await request.decode(as: UsefulLinkInput.self, context: context)
            do { return try await telegram.createUsefulLink(chatID: chatID, input: input) }
            catch { throw httpError(error) }
        }
        router.patch("/api/links/{id}") { request, context async throws -> UsefulLinkDTO in
            let id = try context.parameters.require("id")
            let input = try await request.decode(as: UsefulLinkInput.self, context: context)
            do { return try await telegram.updateUsefulLink(id: id, input: input) }
            catch { throw httpError(error) }
        }
        router.delete("/api/links/{id}") { _, context async throws -> HealthDTO in
            let id = try context.parameters.require("id")
            do { try await telegram.deleteUsefulLink(id: id) }
            catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.get("/api/focus") { _, _ async throws -> FocusDTO in
            do { return try await telegram.focusSnapshot() }
            catch { throw httpError(error) }
        }
        router.get("/api/calendar") { _, _ async -> CalendarSnapshotDTO in
            await calendarService.snapshot()
        }
        router.post("/api/project-accesses/import") { request, context async throws -> ProjectAccessImportResultDTO in
            let input = try await request.decode(as: ProjectAccessImportInput.self, context: context)
            do { return try await projectAccessImport.importRows(input.rows) }
            catch { throw httpError(error) }
        }
        router.get("/api/projects/{projectID}/accesses") { _, context async throws -> [ProjectAccessDTO] in
            let projectID = try context.parameters.require("projectID")
            do { return try await projectAccessImport.projectAccesses(projectID: projectID) }
            catch { throw httpError(error) }
        }
        router.get("/api/project-accesses/{id}/password") { _, context async throws -> SecretValueDTO in
            let id = try context.parameters.require("id")
            do { return try await projectAccessImport.projectAccessPassword(id: id) }
            catch { throw httpError(error) }
        }
        router.delete("/api/project-accesses/{id}") { _, context async throws -> HealthDTO in
            let id = try context.parameters.require("id")
            do {
                try await projectAccessImport.deleteProjectAccess(id: id)
                return HealthDTO(status: "ok")
            } catch { throw httpError(error) }
        }
        router.get("/api/calendar/calendars") { _, _ async throws -> [CalendarInfoDTO] in
            do { return try await calendarService.calendars() }
            catch { throw httpError(error) }
        }
        router.get("/api/calendar/events") { request, _ async throws -> CalendarAgendaDTO in
            guard let date = queryValue(request, named: "date"),
                  let calendarID = queryValue(request, named: "calendarID"), !calendarID.isEmpty else {
                throw HTTPError(.badRequest, message: "Укажите дату и календарь.")
            }
            do { return try await calendarService.events(date: date, calendarID: calendarID) }
            catch { throw httpError(error) }
        }
        router.get("/api/settings/meeting-link") { _, _ async -> MeetingLinkSettingsDTO in
            await meetingLink.snapshot()
        }
        router.put("/api/settings/meeting-link") { request, context async throws -> MeetingLinkSettingsDTO in
            let input = try await request.decode(as: MeetingLinkSettingsInput.self, context: context)
            do { return try await meetingLink.configure(input) }
            catch { throw httpError(error) }
        }
        router.post("/api/calendar/event") { request, context async throws -> CalendarEventDTO in
            let input = try await request.decode(as: CalendarEventInput.self, context: context)
            do { return try await calendarService.createEvent(input) } catch { throw httpError(error) }
        }
        router.post("/api/calendar/event/update") { request, context async throws -> CalendarEventDTO in
            let input = try await request.decode(as: CalendarEventInput.self, context: context)
            do { return try await calendarService.updateEvent(input) } catch { throw httpError(error) }
        }
        router.post("/api/calendar/event/delete") { request, context async throws -> HealthDTO in
            let input = try await request.decode(as: CalendarEventInput.self, context: context)
            do { try await calendarService.deleteEvent(input); return HealthDTO(status: "ok") } catch { throw httpError(error) }
        }
        router.post("/api/calendar/connect") { _, _ async -> CalendarSnapshotDTO in
            await calendarService.requestAccess()
        }
        router.post("/api/focus/notes") { request, context async throws -> FocusNoteDTO in
            let input = try await request.decode(as: FocusNoteInput.self, context: context)
            do {
                let note = try await repository.createFocusWorkspaceNote(
                    title: input.title,
                    text: input.text
                )
                await eventHub.publish(ServerEvent(type: "crm.updated"))
                return FocusNoteDTO(note)
            } catch { throw httpError(error) }
        }
        router.patch("/api/focus/notes/{id}") { request, context async throws -> FocusNoteDTO in
            let id = try context.parameters.require("id")
            let input = try await request.decode(as: FocusNoteInput.self, context: context)
            do {
                let note = try await repository.updateFocusWorkspaceNote(
                    id: id,
                    title: input.title,
                    text: input.text
                )
                await eventHub.publish(ServerEvent(type: "crm.updated"))
                return FocusNoteDTO(note)
            } catch { throw httpError(error) }
        }
        router.delete("/api/focus/notes/{id}") { _, context async throws -> HealthDTO in
            let id = try context.parameters.require("id")
            do {
                try await repository.deleteFocusWorkspaceNote(id: id)
                await eventHub.publish(ServerEvent(type: "crm.updated"))
            } catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.get("/api/focus/links") { _, _ async throws -> [FocusLinkDTO] in
            do { return try await telegram.focusLinks() }
            catch { throw httpError(error) }
        }
        router.post("/api/focus/links") { request, context async throws -> FocusLinkDTO in
            let input = try await request.decode(as: FocusLinkInput.self, context: context)
            do {
                let link = try await telegram.createFocusLink(input: input)
                await eventHub.publish(ServerEvent(type: "focus.links"))
                return link
            } catch { throw httpError(error) }
        }
        router.patch("/api/focus/links/{id}") { request, context async throws -> FocusLinkDTO in
            let id = try context.parameters.require("id")
            let input = try await request.decode(as: FocusLinkInput.self, context: context)
            do {
                let link = try await telegram.updateFocusLink(id: id, input: input)
                await eventHub.publish(ServerEvent(type: "focus.links"))
                return link
            } catch { throw httpError(error) }
        }
        router.delete("/api/focus/links/{id}") { _, context async throws -> HealthDTO in
            let id = try context.parameters.require("id")
            do {
                try await telegram.deleteFocusLink(id: id)
                await eventHub.publish(ServerEvent(type: "focus.links"))
            } catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.get("/api/focus/mentions") { _, _ async throws -> [MentionFeedItemDTO] in
            do { return try await telegram.mentionFeed() }
            catch { throw httpError(error) }
        }
        router.post("/api/chats/{chatID}/mentions/read") { _, context async throws -> HealthDTO in
            let chatID = try requireChatID(context)
            do { try await telegram.readMentions(chatID: chatID) }
            catch { throw httpError(error) }
            return HealthDTO(status: "ok")
        }
        router.post("/api/users/{userID}/chat") { _, context async throws -> ChatDTO in
            let raw = try context.parameters.require("userID")
            guard let userID = Int64(raw), userID > 0 else {
                throw HTTPError(.badRequest, message: "Некорректный идентификатор пользователя.")
            }
            do { return try await telegram.openPrivateChat(userID: userID) }
            catch { throw httpError(error) }
        }
        router.post("/api/usernames/{username}/chat") { _, context async throws -> ChatDTO in
            let username = try context.parameters.require("username")
            guard username.range(of: "^@?[A-Za-z0-9_]{3,32}$", options: .regularExpression) != nil else {
                throw HTTPError(.badRequest, message: "Некорректное имя пользователя.")
            }
            do { return try await telegram.openPublicChat(username: username) }
            catch { throw httpError(error) }
        }
        router.get("/api/media/{fileID}/status") { _, context async throws -> FileProgressDTO in
            let fileID = try requireFileID(context)
            do { return try await telegram.fileStatus(fileID: fileID) }
            catch { throw httpError(error) }
        }
        router.post("/api/media/{fileID}/download") { _, context async throws -> FileProgressDTO in
            let fileID = try requireFileID(context)
            do { return try await telegram.startDownload(fileID: fileID) }
            catch { throw httpError(error) }
        }
        router.delete("/api/media/{fileID}/download") { _, context async throws -> FileProgressDTO in
            let fileID = try requireFileID(context)
            do { return try await telegram.cancelDownload(fileID: fileID) }
            catch { throw httpError(error) }
        }
        // History export: start a job, poll it, then download the file.
        let chatExport = ChatExportService(telegram: telegram)
        router.post("/api/chats/{chatID}/export") { request, context async throws -> ChatExportJobDTO in
            let chatID = try requireChatID(context)
            let input = try await request.decode(as: ChatExportInput.self, context: context)
            do { return try await chatExport.start(chatID: chatID, input: input) }
            catch { throw httpError(error) }
        }
        router.get("/api/exports/{exportID}") { _, context async throws -> ChatExportJobDTO in
            let exportID = try context.parameters.require("exportID")
            do { return try await chatExport.status(id: exportID) }
            catch { throw HTTPError(.notFound, message: error.localizedDescription) }
        }
        router.delete("/api/exports/{exportID}") { _, context async throws -> HealthDTO in
            await chatExport.cancel(id: try context.parameters.require("exportID"))
            return HealthDTO(status: "ok")
        }
        router.get("/api/exports/{exportID}/file") { _, context async throws -> Response in
            let exportID = try context.parameters.require("exportID")
            let file: (url: URL, fileName: String, mimeType: String)
            do { file = try await chatExport.output(id: exportID) }
            catch { throw HTTPError(.notFound, message: error.localizedDescription) }
            let data = try Data(contentsOf: file.url, options: .mappedIfSafe)
            var headers = HTTPFields()
            headers[.contentType] = file.mimeType
            headers[.contentLength] = String(data.count)
            headers[.cacheControl] = "no-store, private"
            let encodedName = file.fileName.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "export"
            headers[.contentDisposition] = "attachment; filename*=UTF-8''\(encodedName)"
            return Response(status: .ok, headers: headers, body: .init(byteBuffer: ByteBuffer(data: data)))
        }
        router.get("/api/system/folders") { _, _ async throws -> FolderListDTO in
            FolderListDTO(folders: SystemFolders.common())
        }
        router.post("/api/system/choose-folder") { _, _ async throws -> PickedFolderDTO in
            PickedFolderDTO(path: await SystemFolders.choose())
        }
        router.post("/api/system/reveal") { request, context async throws -> HealthDTO in
            let input = try await request.decode(as: RevealInput.self, context: context)
            do { try SystemFolders.reveal(path: input.path) }
            catch { throw HTTPError(.badRequest, message: error.localizedDescription) }
            return HealthDTO(status: "ok")
        }
        let translation = TranslationService()
        router.post("/api/translate") { request, context async throws -> TranslationDTO in
            let input = try await request.decode(as: TranslateInput.self, context: context)
            do { return try await translation.translate(input.text, target: input.target ?? "ru") }
            catch { throw httpError(error) }
        }
        router.get("/api/media/{fileID}") { request, context async throws -> Response in
            let rawFileID = try context.parameters.require("fileID")

            guard let fileID = Int64(rawFileID) else {
                throw HTTPError(
                    .badRequest,
                    message: "Некорректный идентификатор файла."
                )
            }

            do {
                let file = try await telegram.media(fileID: fileID)
                let totalSize = file.data.count

                var headers = HTTPFields()
                headers[.contentType] = file.mimeType
                headers[.cacheControl] = "private, max-age=300"
                headers[.acceptRanges] = "bytes"

                if let rangeHeader = request.headers[.range],
                   let range = Self.mediaByteRange(
                       rangeHeader,
                       totalSize: totalSize
                   ) {
                    let chunk = file.data.subdata(in: range)

                    headers[.contentRange] =
                        "bytes \(range.lowerBound)-\(range.upperBound - 1)/\(totalSize)"

                    headers[.contentLength] = String(chunk.count)

                    return Response(
                        status: .partialContent,
                        headers: headers,
                        body: .init(
                            byteBuffer: ByteBuffer(data: chunk)
                        )
                    )
                }

                headers[.contentLength] = String(totalSize)

                return Response(
                    status: .ok,
                    headers: headers,
                    body: .init(
                        byteBuffer: ByteBuffer(data: file.data)
                    )
                )
            } catch {
                throw httpError(error)
            }
        }

        // Same events as the WebSocket, as Server-Sent Events. A phone on the
        // network cannot reach this loopback socket, but it can reach this route
        // through the web app's own /api proxy.
        router.get("/api/events/stream") { _, _ async throws -> Response in
            let (subscriptionID, events) = await eventHub.subscribe()
            var headers = HTTPFields()
            headers[.contentType] = "text/event-stream; charset=utf-8"
            headers[.cacheControl] = "no-cache, no-transform"
            return Response(status: .ok, headers: headers, body: .init { writer in
                let (frames, sink) = AsyncStream<ByteBuffer>.makeStream(bufferingPolicy: .bufferingNewest(512))
                let encoder = WebSocketEventEncoder.make()
                let pump = Task {
                    for await event in events {
                        guard let data = try? encoder.encode(event),
                              let text = String(data: data, encoding: .utf8) else { continue }
                        sink.yield(ByteBuffer(string: "data: \(text)\n\n"))
                    }
                    sink.finish()
                }
                // Keeps proxies and the phone's radio from idling the stream out.
                let ping = Task {
                    sink.yield(ByteBuffer(string: "retry: 1500\n\n"))
                    while !Task.isCancelled {
                        try? await Task.sleep(for: .seconds(15))
                        sink.yield(ByteBuffer(string: ": ping\n\n"))
                    }
                }
                // Graceful shutdown waits for open connections; end this one with it.
                let shutdown = Task {
                    _ = try? await cancelWhenGracefulShutdown { try await Task.sleep(for: .seconds(86_400 * 365)) }
                    sink.finish()
                }
                defer { pump.cancel(); ping.cancel(); shutdown.cancel() }
                do { for await frame in frames { try await writer.write(frame) } } catch { }
                await eventHub.unsubscribe(subscriptionID)
                try await writer.finish(nil)
            })
        }

        let webSocketRouter = Router(context: BasicWebSocketRequestContext.self)
        webSocketRouter.ws("/api/events") { request, _ in
            let origin = request.headers[.origin] ?? ""
            let allowedOrigins = [
                "http://localhost:3000",
                "http://127.0.0.1:3000",
                "http://localhost:3001",
                "http://127.0.0.1:3001",
            ]
            guard allowedOrigins.contains(origin) else { return .dontUpgrade }
            return .upgrade()
        } onUpgrade: { inbound, outbound, _ in
            let (subscriptionID, stream) = await eventHub.subscribe()
            let sender = Task {
                let encoder = WebSocketEventEncoder.make()
                for await event in stream {
                    guard let data = try? encoder.encode(event),
                          let text = String(data: data, encoding: .utf8) else { continue }
                    try await outbound.write(.text(text))
                }
            }
            // A browser keeps this socket open for as long as the page lives.
            // Graceful shutdown waits for every open connection, so without
            // this the server would stop listening yet never get to closing
            // TDLib — and the next launch would find the database still locked.
            _ = try? await cancelWhenGracefulShutdown {
                for try await _ in inbound { }
            }
            sender.cancel()
            await eventHub.unsubscribe(subscriptionID)
        }

        let port = Int(ProcessInfo.processInfo.environment["MORGANCRM_WEB_API_PORT"] ?? "8081") ?? 8081
        let app = Application(
            router: router,
            server: .http1WebSocketUpgrade(webSocketRouter: webSocketRouter),
            configuration: .init(address: .hostname("127.0.0.1", port: port))
        )
        do { try await app.runService() }
        catch { await telegram.shutdown(); throw error }
        await telegram.shutdown()
    }

    private static func requireFileID(_ context: MorganRequestContext) throws -> Int64 {
        let raw = try context.parameters.require("fileID")
        guard let value = Int64(raw), value > 0 else {
            throw HTTPError(.badRequest, message: "Некорректный идентификатор файла.")
        }
        return value
    }

    private static func requireMessageID(_ context: MorganRequestContext) throws -> Int64 {
        let raw = try context.parameters.require("messageID")
        guard let value = Int64(raw) else { throw HTTPError(.badRequest, message: "Некорректный идентификатор сообщения.") }
        return value
    }

    /// Only the two editable vocabularies are routable; anything else is a
    /// bad request rather than a table name reaching the repository.
    private static func requireVocabulary(_ context: MorganRequestContext) throws -> String {
        let kind = try context.parameters.require("kind")
        guard kind == "tags" || kind == "labels" else {
            throw HTTPError(.notFound, message: "Неизвестный раздел каталога.")
        }
        return kind
    }

    private static func requireChatID(_ context: MorganRequestContext) throws -> Int64 {
        let raw = try context.parameters.require("chatID")
        guard let value = Int64(raw) else { throw HTTPError(.badRequest, message: "Некорректный идентификатор чата.") }
        return value
    }

    private static func mediaByteRange(
        _ header: String,
        totalSize: Int
    ) -> Range<Int>? {
        guard totalSize > 0 else {
            return nil
        }

        let value = header
            .trimmingCharacters(in: .whitespacesAndNewlines)

        guard value.lowercased().hasPrefix("bytes=") else {
            return nil
        }

        let specification = String(value.dropFirst(6))
            .split(separator: ",", maxSplits: 1)
            .first
            .map(String.init)?
            .trimmingCharacters(in: .whitespacesAndNewlines)

        guard let specification,
              !specification.isEmpty else {
            return nil
        }

        let parts = specification.split(
            separator: "-",
            maxSplits: 1,
            omittingEmptySubsequences: false
        )

        guard parts.count == 2 else {
            return nil
        }

        let startText = String(parts[0])
        let endText = String(parts[1])

        // bytes=-500 → последние 500 байт
        if startText.isEmpty {
            guard let suffixLength = Int(endText),
                  suffixLength > 0 else {
                return nil
            }

            let length = min(suffixLength, totalSize)
            return (totalSize - length)..<totalSize
        }

        guard let start = Int(startText),
              start >= 0,
              start < totalSize else {
            return nil
        }

        // bytes=1000- → от 1000 до конца
        if endText.isEmpty {
            return start..<totalSize
        }

        guard let requestedEnd = Int(endText),
              requestedEnd >= start else {
            return nil
        }

        let end = min(requestedEnd, totalSize - 1)

        return start..<(end + 1)
    }

    private static func queryValue(_ request: Request, named name: String) -> String? {
        // Form-style encoders (the web proxy among them) write a space as `+`;
        // a literal plus always arrives as %2B, so this never eats a real one.
        guard let query = request.uri.query?.replacingOccurrences(of: "+", with: "%20"),
              let components = URLComponents(string: "http://localhost/?\(query)") else { return nil }
        return components.queryItems?.first(where: { $0.name == name })?.value
    }

    private static func httpError(_ error: Error) -> HTTPError {
        HTTPError(.badRequest, message: error.localizedDescription)
    }
}
