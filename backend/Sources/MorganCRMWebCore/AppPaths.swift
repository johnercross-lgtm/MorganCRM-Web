import Foundation

enum AppPaths {
    static func applicationSupportDirectory() throws -> URL {
        let base = try FileManager.default.url(
            for: .applicationSupportDirectory,
            in: .userDomainMask,
            appropriateFor: nil,
            create: true
        )
        let root = base.appendingPathComponent("MorganCRMWeb", isDirectory: true)
        try createPrivateDirectory(root)
        return root
    }

    static func telegramDirectory() throws -> (database: URL, files: URL) {
        let root = try applicationSupportDirectory().appendingPathComponent("Telegram", isDirectory: true)
        let database = root.appendingPathComponent("database", isDirectory: true)
        let files = root.appendingPathComponent("files", isDirectory: true)
        try createPrivateDirectory(database)
        try createPrivateDirectory(files)
        try secureDirectoryTree(root)
        try secureRegularFiles(in: database)
        return (database, files)
    }

    /// Files the web client uploads for sending. TDLib keeps referring to
    /// these paths as the local copy of outgoing media, so `/api/media`
    /// must be allowed to serve them.
    static func uploadsDirectory() throws -> URL {
        let root = try applicationSupportDirectory().appendingPathComponent("Uploads", isDirectory: true)
        try createPrivateDirectory(root)
        return root
    }

    static func crmDatabase() throws -> URL {
        try applicationSupportDirectory().appendingPathComponent("CRM.sqlite", isDirectory: false)
    }

    static func createPrivateDirectory(_ url: URL) throws {
        try FileManager.default.createDirectory(
            at: url,
            withIntermediateDirectories: true,
            attributes: [.posixPermissions: NSNumber(value: 0o700)]
        )
        try FileManager.default.setAttributes([.posixPermissions: NSNumber(value: 0o700)], ofItemAtPath: url.path)
    }

    private static func secureDirectoryTree(_ root: URL) throws {
        try setPrivateDirectoryPermissions(root)
        let children = try FileManager.default.contentsOfDirectory(
            at: root,
            includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey],
            options: []
        )
        for child in children {
            let values = try child.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
            guard values.isSymbolicLink != true, values.isDirectory == true else { continue }
            try secureDirectoryTree(child)
        }
    }

    private static func setPrivateDirectoryPermissions(_ url: URL) throws {
        try FileManager.default.setAttributes(
            [.posixPermissions: NSNumber(value: 0o700)],
            ofItemAtPath: url.path
        )
    }

    private static func secureRegularFiles(in directory: URL) throws {
        let children = try FileManager.default.contentsOfDirectory(
            at: directory,
            includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey],
            options: []
        )
        for child in children {
            let values = try child.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
            guard values.isSymbolicLink != true, values.isDirectory != true else { continue }
            try FileManager.default.setAttributes(
                [.posixPermissions: NSNumber(value: 0o600)],
                ofItemAtPath: child.path
            )
        }
    }
}
