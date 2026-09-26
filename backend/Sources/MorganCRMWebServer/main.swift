import MorganCRMWebCore
import Darwin

@main
enum MorganCRMWebServerMain {
    static func main() async throws {
        umask(0o077)
        try await WebApplication.run()
    }
}
