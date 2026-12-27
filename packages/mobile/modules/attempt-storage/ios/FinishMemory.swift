import Darwin

/// A single reading of this process, only requested during the tester's timing run.
/// The ledger peak covers the lifetime of the app. It isn't a peak for a new batch.
enum FinishMemory {
    static func read() -> [String: Double]? {
        var info = task_vm_info_data_t()
        let capacity = MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<integer_t>.stride
        var count = mach_msg_type_number_t(capacity)
        let result = withUnsafeMutablePointer(to: &info) { pointer in
            pointer.withMemoryRebound(to: integer_t.self, capacity: capacity) { words in
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), words, &count)
            }
        }
        // Older kernels may leave newer fields at their initial zero.
        guard result == KERN_SUCCESS, info.phys_footprint > 0 else { return nil }
        let current = Double(info.phys_footprint)
        var reading = ["currentBytes": current]
        let lifetime = Double(info.ledger_phys_footprint_peak)
        if lifetime >= current { reading["lifetimePeakBytes"] = lifetime }
        return reading
    }
}
