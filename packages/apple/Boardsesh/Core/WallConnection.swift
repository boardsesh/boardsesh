import CoreBluetooth
import os
import SwiftUI

@MainActor @Observable
final class WallConnection {
    private let owner = UUID()
    private var manager: BoardBleManager { .shared }
    private var generation = UUID()
    private var scannedKey: String?
    private let lightingID = OSAllocatedUnfairLock(initialState: UUID())
    private var write: Task<Void, Never>?
    private(set) var nearby: [String: BoardBleScanResult] = [:]
    private(set) var device: BoardBleScanResult?
    private(set) var board: BoardConfig?
    private(set) var scanning = false
    private(set) var connecting = false
    private(set) var message: String?
    var connected: Bool { device != nil }

    func scan(for board: BoardConfig) {
        guard !connected, !scanning, !connecting else { return }
        generation = UUID()
        let scanID = generation
        scannedKey = board.hardwareKey
        nearby.removeAll()
        message = nil
        scanning = true
        manager.setEventHandlers(owner: owner, onScanResult: { [weak self] result in
            guard let name = result.name else { return }
            let family = name.lowercased().hasPrefix("moonboard") ? "moonboard" :
                BoardBleEncoding.parseBoardTypeFromDeviceName(deviceName: name)
            Task { @MainActor in
                guard let self, self.scanning, self.generation == scanID, family == board.boardName else { return }
                self.nearby[result.deviceId] = result
            }
        }, onDisconnect: { [weak self] id, _ in
            Task { @MainActor in
                guard let self, self.device?.deviceId == id, self.generation == scanID else { return }
                self.disconnect()
                self.message = String(localized: "The board disconnected.")
            }
        })
        manager.requestAuthorization { [weak self] status in
            Task { @MainActor in
                guard let self, self.scanning, self.generation == scanID else { return }
                guard status == .allowedAlways else {
                    self.message = String(localized: "Allow Bluetooth access in Settings to find boards.")
                    self.stopScan()
                    return
                }
                self.manager.startScan(serviceUuids: []) { [weak self] result in
                    Task { @MainActor in
                        guard let self, self.generation == scanID else { return }
                        if case .failure(let error) = result {
                            self.message = error.localizedDescription
                            self.stopScan()
                        }
                    }
                }
                try? await Task.sleep(for: .seconds(15))
                if self.generation == scanID { self.stopScan() }
            }
        }
    }

    func stopScan() {
        guard scanning else { return }
        scanning = false
        manager.stopScan()
        if nearby.isEmpty && message == nil { message = String(localized: "No boards found nearby.") }
    }

    func connect(_ result: BoardBleScanResult, to board: BoardConfig) {
        guard scannedKey == board.hardwareKey, !connecting, !connected, nearby[result.deviceId] != nil else { return }
        stopScan()
        connecting = true
        let attempt = generation
        let config = BoardBleConfiguration(
            boardName: board.boardName, layoutId: board.layoutId, sizeId: board.sizeId,
            apiLevel: BoardBleEncoding.parseApiLevel(deviceName: result.name),
            deviceName: result.name, colorOverrides: [:],
            numRows: board.boardName == "moonboard" ? BoardGeometry(board: board).holds.map { ($0.id + 10) / 11 }.max() : nil
        )
        manager.prepareBoardConnection(config, configKey: board.hardwareKey) { [weak self] preparation in
            Task { @MainActor in
                guard let self, self.generation == attempt else { return }
                do {
                    let token = try preparation.get()
                    self.manager.connectPreparedBoard(deviceId: result.deviceId, preparationToken: token) { [weak self] outcome in
                        Task { @MainActor in
                            guard let self, self.generation == attempt else { return }
                            self.connecting = false
                            switch outcome {
                            case .success:
                                self.board = board
                                self.device = result
                                self.message = nil
                            case .failure(let error):
                                self.message = error.localizedDescription
                            }
                        }
                    }
                } catch {
                    self.connecting = false
                    self.message = error.localizedDescription
                }
            }
        }
    }

    func disconnect() {
        stopScan()
        generation = UUID()
        invalidateLighting()
        if connected || connecting {
            manager.cancelWrites()
            manager.disconnect()
        }
        if !nearby.isEmpty || connecting || connected { manager.clearEventHandlers(owner: owner) }
        connecting = false
        board = nil
        device = nil
        nearby.removeAll()
        message = nil
    }

    func invalidateLighting() {
        lightingID.withLock { $0 = UUID() }
        write?.cancel()
        if connected { SharedQueueState.publish(nil) }
    }

    func light(_ climb: Climb) {
        guard connected else { return }
        invalidateLighting()
        let request = lightingID.withLock { $0 }
        guard board?.hardwareKey == climb.board.hardwareKey else {
            message = String(localized: "Choose a climb for the connected board.")
            return
        }
        let geometry = BoardGeometry(board: climb.board)
        let frames = BoardFrames.decode(climb.frames)
        let placements = Set(geometry.holds.filter {
            climb.board.boardName == "moonboard" || $0.ledPosition != nil
        }.map(\.id))
        guard frames.count == 1, let holds = frames.first, !holds.isEmpty,
              !climb.mirrored || geometry.canMirror,
              holds.allSatisfy({ placements.contains($0.key) && BoardRole(code: $0.value, board: climb.board) != nil })
        else {
            message = String(localized: "This climb can’t be lit on this layout.")
            return
        }
        let item = SharedQueueItem(climbUuid: climb.uuid, frames: BoardFrames.encode(holds), mirrored: climb.mirrored)
        SharedQueueState.publish(item)
        message = nil
        write = Task {
            guard !Task.isCancelled else { return }
            let sent = await manager.displayCurrentItemAwaitingReady(items: [item], currentIndex: 0, readyTimeout: 1,
                stillCurrent: { [lightingID] in lightingID.withLock { $0 == request } }
            )
            guard !Task.isCancelled else { return }
            if !sent { message = String(localized: "Couldn’t light this climb. Check the board connection.") }
        }
    }
}

struct BoardControlView: View {
    var climb: Climb? = nil
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let wall = store.wall
        let board = climb?.board ?? store.board
        NavigationStack {
            List {
                Section(Catalog.title(for: wall.board ?? board)) {
                    let target = wall.board ?? board
                    LabeledContent("Size", value: CatalogLayout.all.first { $0.matches(target) }?.sizes.first { $0.id == target.sizeId }?.name ?? String(target.sizeId))
                    LabeledContent("Hold sets", value: target.setIds.map(String.init).joined(separator: ", "))
                    if let device = wall.device {
                        Label(device.name ?? device.deviceId, systemImage: "lightbulb.fill")
                        if let climb = climb ?? store.current, climb.board.hardwareKey == target.hardwareKey {
                            Button("Light \(climb.name)") { wall.light(climb) }
                        }
                        Button("Disconnect", role: .destructive) { wall.disconnect() }
                    } else if wall.connecting {
                        ProgressView("Connecting…")
                        Button("Cancel", role: .cancel) { wall.disconnect() }
                    } else {
                        if wall.scanning {
                            ProgressView("Looking for boards…")
                            Button("Stop scanning") { wall.stopScan() }
                        } else {
                            Button("Find nearby boards", systemImage: "antenna.radiowaves.left.and.right") {
                                wall.scan(for: board)
                            }
                        }
                        ForEach(wall.nearby.values.sorted { $0.rssi > $1.rssi }, id: \.deviceId) { device in
                            Button { wall.connect(device, to: board) } label: {
                                LabeledContent(device.name ?? device.deviceId, value: "\(device.rssi) dBm")
                            }
                        }
                    }
                    if let message = wall.message { Text(message).foregroundStyle(.secondary) }
                }
            }
            .navigationTitle("Board connection")
            .toolbar { Button("Done") { dismiss() } }
        }
        .onDisappear { if !wall.connected && !wall.connecting { wall.disconnect() } }
    }
}
