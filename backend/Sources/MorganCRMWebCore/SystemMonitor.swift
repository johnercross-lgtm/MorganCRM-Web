import Foundation
import Darwin

struct SystemSnapshotDTO: Codable, Sendable {
    let cpuPercent: Double?
    let memoryUsed: UInt64
    let memoryTotal: UInt64
    let thermalState: String
}

actor SystemMonitor {
    private var previousCPU: [UInt32]?

    func snapshot() -> SystemSnapshotDTO {
        let total = ProcessInfo.processInfo.physicalMemory
        return SystemSnapshotDTO(
            cpuPercent: readCPU(),
            memoryUsed: readMemory(total: total),
            memoryTotal: total,
            thermalState: readThermalState()
        )
    }

    private func readCPU() -> Double? {
        var info = host_cpu_load_info()
        var count = mach_msg_type_number_t(
            MemoryLayout<host_cpu_load_info>.stride /
            MemoryLayout<integer_t>.stride
        )
        let result = withUnsafeMutablePointer(to: &info) { pointer in
            pointer.withMemoryRebound(
                to: integer_t.self,
                capacity: Int(count)
            ) {
                host_statistics(mach_host_self(), HOST_CPU_LOAD_INFO, $0, &count)
            }
        }
        guard result == KERN_SUCCESS else { return nil }

        let ticks = [
            info.cpu_ticks.0, info.cpu_ticks.1,
            info.cpu_ticks.2, info.cpu_ticks.3
        ]
        defer { previousCPU = ticks }

        guard let previousCPU else { return nil }
        let delta = zip(ticks, previousCPU).map {
            UInt64($0.0 &- $0.1)
        }
        let total = delta.reduce(0, +)
        guard total > 0 else { return nil }

        return Double(total - delta[2]) / Double(total) * 100
    }

    private func readMemory(total: UInt64) -> UInt64 {
        var info = vm_statistics64()
        var count = mach_msg_type_number_t(
            MemoryLayout<vm_statistics64>.stride /
            MemoryLayout<integer_t>.stride
        )
        let result = withUnsafeMutablePointer(to: &info) { pointer in
            pointer.withMemoryRebound(
                to: integer_t.self,
                capacity: Int(count)
            ) {
                host_statistics64(mach_host_self(), HOST_VM_INFO64, $0, &count)
            }
        }
        guard result == KERN_SUCCESS else { return 0 }

        let available = (
            UInt64(info.free_count) + UInt64(info.inactive_count)
        ) * UInt64(vm_page_size)
        return total - min(total, available)
    }

    private func readThermalState() -> String {
        switch ProcessInfo.processInfo.thermalState {
        case .nominal: return "normal"
        case .fair: return "warm"
        case .serious: return "hot"
        case .critical: return "critical"
        @unknown default: return "unknown"
        }
    }
}
