import CoreBluetooth
import Foundation

/// Standalone CoreBluetooth driver for HealthWear / Yucheng Life Band on iOS.
/// Mirrors `LifeBandBleManager.kt` so `src/health/lifeBand.ts` works identically on Android and iOS.
final class LifeBandBleManager: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {

  struct LinkSnapshot {
    let connected: Bool
    let connecting: Bool
    let address: String?
    let name: String?
    let batteryPct: Int?
    let firmware: String?
  }

  private static let serviceUUID = CBUUID(string: LifeBandProtocol.serviceUUID)
  private static let commandUUID = CBUUID(string: LifeBandProtocol.commandUUID)
  private static let streamUUID = CBUUID(string: LifeBandProtocol.streamUUID)
  private static let batteryServiceUUID = CBUUID(string: "180F")
  private static let batteryLevelUUID = CBUUID(string: "2A19")

  private static let historyQueries: [(cmd: UInt8, label: String)] = [
    (0x02, "steps"),
    (0x04, "sleep"),
    (0x06, "heart rate"),
    (0x08, "blood pressure"),
    (0x09, "combined vitals"),
    (0x1A, "SpO₂"),
    (0x1E, "temperature"),
    (0x33, "HRV & stress"),
  ]

  private static let lastDeviceKey = "pulse.lifeband.ios.lastUUID"

  var onFound: ((String, String, Int) -> Void)?
  var onScanState: ((Bool) -> Void)?
  var onLinkState: ((LinkSnapshot) -> Void)?
  var onLive: (([String: Any?]) -> Void)?
  var onMeasurementStatus: ((String?, String?) -> Void)?
  var onHistoryStatus: ((Bool, String) -> Void)?

  private var central: CBCentralManager!
  private var peripheral: CBPeripheral?
  private var commandChar: CBCharacteristic?
  private var streamChar: CBCharacteristic?
  private var batteryChar: CBCharacteristic?
  private var seenPeripherals: [String: CBPeripheral] = [:]

  private var pendingAddress: String?
  private var pendingName: String?
  private var connectedAddress: String?
  private var connectedName: String?
  private var batteryPct: Int?
  private var firmwareVersion: String?
  private var streaming = false
  private var stopping = false
  private var scanning = false
  private var intentionallyStopped = false
  private var reconnectAttempts = 0
  private var reconnectWork: DispatchWorkItem?

  // Serialized GATT write queue
  private var writeQueue: [Data] = []
  private var writeInFlight = false
  private var writeWatchdog: DispatchWorkItem?

  // Live polling & measurement
  private var foregroundLive = true
  private var livePollCount = 0
  private var livePollWork: DispatchWorkItem?
  private var measureStopWork: DispatchWorkItem?
  private var activeMeasurement: LifeBandProtocol.MeasurementType?
  private var lastKnownSteps = 0
  private var lastStepsDay = Calendar.current.ordinality(of: .day, in: .year, for: Date()) ?? 0

  // History sync state
  private var historyQueryIndex = -1
  private var historyQueryCount: Int?
  private var historyRecordsReceived = 0
  private var historyTimer: DispatchWorkItem?
  private var historySyncRecords = 0
  private var historyBlockBuffer = Data()
  private var historyCallbacks: [(Result<[String: Any], Error>) -> Void] = []

  private var syncedHr: [[String: Any]] = []
  private var syncedHrv: [[String: Any]] = []
  private var syncedSteps: [Int64: LifeBandProtocol.StepHistoryRecord] = [:]
  private var syncedSleeps: [String: [String: Any]] = [:]
  private var syncedBp: [[String: Any]] = []
  private var syncedSpo2: [[String: Any]] = []
  private var syncedTemp: [[String: Any]] = []
  private var syncedResp: [[String: Any]] = []
  private var syncedStress: [[String: Any]] = []

  override init() {
    super.init()
    self.central = CBCentralManager(delegate: self, queue: .main)
  }

  // MARK: - Public API

  func currentState() -> [String: Any?] {
    [
      "connected": streaming && !stopping,
      "connecting": !streaming && pendingAddress != nil,
      "address": connectedAddress ?? pendingAddress,
      "name": connectedName ?? pendingName,
      "batteryPct": batteryPct,
      "firmware": firmwareVersion,
      "scanning": scanning,
      "syncing": historyQueryIndex >= 0,
    ]
  }

  func startScan() -> Bool {
    guard central.state == .poweredOn else { return false }
    seenPeripherals.removeAll()
    scanning = true
    onScanState?(true)
    central.scanForPeripherals(
      withServices: nil,
      options: [CBCentralManagerScanOptionAllowDuplicatesKey: false]
    )
    DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in
      guard let self, self.scanning else { return }
      self.stopScan()
    }
    return true
  }

  func stopScan() {
    if scanning {
      central.stopScan()
      scanning = false
      onScanState?(false)
    }
  }

  func connect(address: String, name: String?) {
    stopScan()
    intentionallyStopped = false
    pendingAddress = address
    pendingName = name
    connectedAddress = address
    connectedName = name
    UserDefaults.standard.set(address, forKey: Self.lastDeviceKey)
    emitLinkState()

    guard central.state == .poweredOn else { return }
    attemptConnect(address: address)
  }

  private func attemptConnect(address: String) {
    if let cached = seenPeripherals[address] {
      peripheral = cached
      cached.delegate = self
      central.connect(cached, options: nil)
      return
    }
    if let uuid = UUID(uuidString: address) {
      let retrieved = central.retrievePeripherals(withIdentifiers: [uuid])
      if let found = retrieved.first {
        seenPeripherals[address] = found
        peripheral = found
        found.delegate = self
        central.connect(found, options: nil)
        return
      }
    }
    // Fall back to a brief scan so CoreBluetooth discovers the peripheral by UUID or name
    central.scanForPeripherals(withServices: nil, options: nil)
  }

  func disconnect() {
    intentionallyStopped = true
    reconnectWork?.cancel()
    reconnectWork = nil
    livePollWork?.cancel()
    livePollWork = nil
    measureStopWork?.cancel()
    measureStopWork = nil
    historyTimer?.cancel()
    historyTimer = nil
    pendingAddress = nil

    if let p = peripheral {
      if streaming {
        stopping = true
        if let active = activeMeasurement {
          enqueueWrite(LifeBandProtocol.measurementControl(type: active, start: false))
          activeMeasurement = nil
        }
        enqueueWrite(LifeBandProtocol.realtimeControl(start: false, type: 0))
        enqueueWrite(LifeBandProtocol.realtimeControl(start: false, type: 1))
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
          guard let self else { return }
          self.central.cancelPeripheralConnection(p)
          self.teardown()
        }
      } else {
        central.cancelPeripheralConnection(p)
        teardown()
      }
    } else {
      teardown()
    }
  }

  private func teardown() {
    peripheral = nil
    commandChar = nil
    streamChar = nil
    batteryChar = nil
    streaming = false
    stopping = false
    activeMeasurement = nil
    writeQueue.removeAll()
    writeInFlight = false
    writeWatchdog?.cancel()
    finishPendingHistory(with: .failure(NSError(domain: "PulseBt", code: -1, userInfo: [NSLocalizedDescriptionKey: "Band disconnected"])))
    emitLinkState()
  }

  func startLive() {
    foregroundLive = true
    guard streaming, !stopping else { return }
    enqueueWrite(LifeBandProtocol.realtimeControl(start: true, type: 0, intervalSec: 2))
    enqueueWrite(LifeBandProtocol.realtimeControl(start: true, type: 1, intervalSec: 2))
    enqueueWrite(LifeBandProtocol.getNowStep())
    scheduleLivePoll()
  }

  func stopLive() {
    foregroundLive = false
    livePollWork?.cancel()
    livePollWork = nil
    stopMeasurement()
    guard streaming, !stopping else { return }
    enqueueWrite(LifeBandProtocol.realtimeControl(start: false, type: 0, intervalSec: 2))
    enqueueWrite(LifeBandProtocol.realtimeControl(start: false, type: 1, intervalSec: 2))
  }

  func pollStepsNow() {
    guard streaming, !stopping else { return }
    enqueueWrite(LifeBandProtocol.getNowStep())
  }

  func silenceReminders() {
    guard streaming, !stopping else { return }
    enqueueWrite(LifeBandProtocol.settingSedentaryOff())
    enqueueWrite(LifeBandProtocol.settingAntiLoseOff())
    enqueueWrite(LifeBandProtocol.settingHeartAlarmOff())
    enqueueWrite(LifeBandProtocol.settingTemperatureAlarmOff())
    enqueueWrite(LifeBandProtocol.settingBraceletStatusAlertOff())
    enqueueWrite(LifeBandProtocol.settingEventReminderOff())
    enqueueWrite(LifeBandProtocol.settingSpo2AlarmOff())
    enqueueWrite(LifeBandProtocol.settingRegularReminderOff())
  }

  func setVibrationConfig(
    masterEnabled: Bool,
    sedentaryEnabled: Bool,
    sedentaryIntervalMin: Int,
    sedentaryStartHour: Int,
    sedentaryEndHour: Int,
    antiLoseEnabled: Bool,
    hrAlarmEnabled: Bool,
    hrAlarmBpm: Int
  ) {
    guard streaming, !stopping else { return }
    if !masterEnabled {
      silenceReminders()
      return
    }
    enqueueWrite(
      LifeBandProtocol.settingSedentary(
        enable: sedentaryEnabled,
        intervalMin: sedentaryIntervalMin,
        startHour: sedentaryStartHour,
        endHour: sedentaryEndHour
      )
    )
    enqueueWrite(LifeBandProtocol.settingAntiLose(enable: antiLoseEnabled))
    enqueueWrite(LifeBandProtocol.settingHeartAlarm(enable: hrAlarmEnabled, maxBpm: hrAlarmBpm))
    enqueueWrite(LifeBandProtocol.settingTemperatureAlarmOff())
    enqueueWrite(LifeBandProtocol.settingBraceletStatusAlertOff())
    enqueueWrite(LifeBandProtocol.settingEventReminderOff())
    enqueueWrite(LifeBandProtocol.settingSpo2AlarmOff())
    enqueueWrite(LifeBandProtocol.settingRegularReminderOff())
  }

  func findBand(enable: Bool, count: Int) {
    guard streaming, !stopping else { return }
    enqueueWrite(LifeBandProtocol.findDevice(enable: enable, count: max(1, min(20, count)), intervalSec: 1))
  }

  func setAlarm(enable: Bool, hour: Int, min: Int) {
    guard streaming, !stopping else { return }
    if enable {
      enqueueWrite(LifeBandProtocol.settingAddAlarm(hour: hour, minVal: min))
    } else {
      enqueueWrite(LifeBandProtocol.settingDeleteAlarm(hour: hour, minVal: min))
    }
  }

  func setDoNotDisturb(enable: Bool, startHour: Int, startMin: Int, endHour: Int, endMin: Int) {
    guard streaming, !stopping else { return }
    enqueueWrite(
      LifeBandProtocol.settingNotDisturb(
        enable: enable,
        startHour: startHour,
        startMin: startMin,
        endHour: endHour,
        endMin: endMin
      )
    )
  }

  func setStepGoal(steps: Int) {
    guard streaming, !stopping else { return }
    enqueueWrite(LifeBandProtocol.settingStepGoal(steps: steps))
  }

  func startMeasurement(_ typeStr: String) {
    let type: LifeBandProtocol.MeasurementType?
    switch typeStr.lowercased() {
    case "hr": type = .heartRate
    case "bp": type = .bloodPressure
    case "spo2": type = .spo2
    case "resp": type = .respiration
    case "temp": type = .temperature
    case "stress": type = .stress
    default: type = nil
    }
    guard let mType = type else {
      onMeasurementStatus?("Unknown measurement type.", nil)
      return
    }
    guard streaming, !stopping else {
      onMeasurementStatus?("Connect the band before measuring \(mType.label).", nil)
      return
    }
    stopMeasurement()
    enqueueWrite(LifeBandProtocol.measurementControl(type: mType, start: true))
    activeMeasurement = mType
    onMeasurementStatus?("Measuring \(mType.label)…", typeStr.lowercased())

    let work = DispatchWorkItem { [weak self] in
      self?.stopMeasurement()
    }
    measureStopWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 45, execute: work)
  }

  func stopMeasurement() {
    measureStopWork?.cancel()
    measureStopWork = nil
    if let active = activeMeasurement, streaming, !stopping {
      enqueueWrite(LifeBandProtocol.measurementControl(type: active, start: false))
    }
    activeMeasurement = nil
    onMeasurementStatus?(nil, nil)
  }

  func syncHistory(completion: @escaping (Result<[String: Any], Error>) -> Void) {
    guard streaming, !stopping else {
      completion(.failure(NSError(domain: "PulseBt", code: -2, userInfo: [NSLocalizedDescriptionKey: "Band not connected"])))
      return
    }
    historyCallbacks.append(completion)
    if historyQueryIndex >= 0 { return }

    syncedHr.removeAll()
    syncedHrv.removeAll()
    syncedSteps.removeAll()
    syncedSleeps.removeAll()
    syncedBp.removeAll()
    syncedSpo2.removeAll()
    syncedTemp.removeAll()
    syncedResp.removeAll()
    syncedStress.removeAll()
    historySyncRecords = 0
    historyBlockBuffer.removeAll()
    historyQueryIndex = 0
    onHistoryStatus?(true, "Starting band sync…")
    sendNextHistoryQuery()
  }

  // MARK: - CBCentralManagerDelegate

  func centralManagerDidUpdateState(_ central: CBCentralManager) {
    if central.state == .poweredOn, let pending = pendingAddress, !streaming, !intentionallyStopped {
      attemptConnect(address: pending)
    } else if central.state != .poweredOn {
      scanning = false
      onScanState?(false)
      emitLinkState()
    }
  }

  func centralManager(
    _ central: CBCentralManager,
    didDiscover peripheral: CBPeripheral,
    advertisementData: [String: Any],
    rssi RSSI: NSNumber
  ) {
    let advName = (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? peripheral.name ?? ""
    let lower = advName.lowercased()
    let idStr = peripheral.identifier.uuidString
    seenPeripherals[idStr] = peripheral

    if let pending = pendingAddress, pending == idStr, !streaming, !intentionallyStopped {
      central.stopScan()
      self.peripheral = peripheral
      peripheral.delegate = self
      central.connect(peripheral, options: nil)
      return
    }

    let isBand = lower.contains("life band")
      || lower.contains("lifeband")
      || lower.contains("healthwear")
      || lower.contains("8b24")
      || (advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID])?.contains(Self.serviceUUID) == true
    guard scanning, isBand || !advName.isEmpty else { return }
    onFound?(idStr, advName.isEmpty ? "Life Band" : advName, RSSI.intValue)
  }

  func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
    reconnectAttempts = 0
    self.peripheral = peripheral
    peripheral.delegate = self
    connectedAddress = peripheral.identifier.uuidString
    connectedName = peripheral.name ?? pendingName ?? "Life Band"
    pendingAddress = nil
    emitLinkState()
    peripheral.discoverServices([Self.serviceUUID, Self.batteryServiceUUID])
  }

  func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
    scheduleReconnect()
  }

  func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
    let shouldReconnect = !intentionallyStopped && connectedAddress != nil
    let lastAddr = connectedAddress
    let lastName = connectedName
    teardown()
    if shouldReconnect, let addr = lastAddr {
      pendingAddress = addr
      pendingName = lastName
      scheduleReconnect()
    }
  }

  private func scheduleReconnect() {
    guard !intentionallyStopped, let addr = pendingAddress ?? connectedAddress else { return }
    reconnectWork?.cancel()
    reconnectAttempts += 1
    let delay = min(30.0, pow(2.0, Double(min(reconnectAttempts, 5))))
    let work = DispatchWorkItem { [weak self] in
      guard let self, !self.intentionallyStopped, self.central.state == .poweredOn else { return }
      self.attemptConnect(address: addr)
    }
    reconnectWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
  }

  // MARK: - CBPeripheralDelegate

  func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
    guard error == nil, let services = peripheral.services else { return }
    for svc in services {
      if svc.uuid == Self.serviceUUID {
        peripheral.discoverCharacteristics([Self.commandUUID, Self.streamUUID], for: svc)
      } else if svc.uuid == Self.batteryServiceUUID {
        peripheral.discoverCharacteristics([Self.batteryLevelUUID], for: svc)
      }
    }
  }

  func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
    guard error == nil, let chars = service.characteristics else { return }
    for ch in chars {
      if ch.uuid == Self.commandUUID {
        commandChar = ch
        peripheral.setNotifyValue(true, for: ch)
      } else if ch.uuid == Self.streamUUID {
        streamChar = ch
        peripheral.setNotifyValue(true, for: ch)
      } else if ch.uuid == Self.batteryLevelUUID {
        batteryChar = ch
        peripheral.readValue(for: ch)
        peripheral.setNotifyValue(true, for: ch)
      }
    }
  }

  func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
    guard error == nil else { return }
    if let cmd = commandChar, let stm = streamChar, cmd.isNotifying, stm.isNotifying, !streaming {
      streaming = true
      stopping = false
      emitLinkState()
      runHandshake()
    }
  }

  func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
    writeWatchdog?.cancel()
    writeInFlight = false
    drainWriteQueue()
  }

  func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
    guard error == nil, let data = characteristic.value, !data.isEmpty else { return }
    if characteristic.uuid == Self.batteryLevelUUID {
      let pct = Int(data[0])
      if pct >= 0 && pct <= 100 {
        batteryPct = pct
        emitLinkState()
        onLive?(["ts": Int(Date().timeIntervalSince1970), "batteryPct": pct])
      }
      return
    }
    handleIncomingFrame(data)
  }

  // MARK: - Handshake & Write Queue

  private func runHandshake() {
    enqueueWrite(LifeBandProtocol.settingTime())
    enqueueWrite(LifeBandProtocol.settingTimeZone())
    enqueueWrite(LifeBandProtocol.settingHeartMonitor(enable: true, intervalMin: 5))
    enqueueWrite(LifeBandProtocol.getDeviceInfo())
    enqueueWrite(LifeBandProtocol.getSupportFunctions())
    enqueueWrite(LifeBandProtocol.getNowStep())
    if foregroundLive {
      enqueueWrite(LifeBandProtocol.realtimeControl(start: true, type: 0, intervalSec: 2))
      enqueueWrite(LifeBandProtocol.realtimeControl(start: true, type: 1, intervalSec: 2))
      scheduleLivePoll()
    }
  }

  private func scheduleLivePoll() {
    livePollWork?.cancel()
    let work = DispatchWorkItem { [weak self] in
      guard let self, self.streaming, !self.stopping, self.foregroundLive else { return }
      if self.historyQueryIndex < 0 {
        self.enqueueWrite(LifeBandProtocol.getNowStep())
        if self.livePollCount % 12 == 0 {
          self.enqueueWrite(LifeBandProtocol.getDeviceInfo())
        }
        self.livePollCount += 1
      }
      self.scheduleLivePoll()
    }
    livePollWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 5, execute: work)
  }

  private func enqueueWrite(_ frame: Data) {
    writeQueue.append(frame)
    drainWriteQueue()
  }

  private func drainWriteQueue() {
    guard !writeInFlight, !writeQueue.isEmpty, let p = peripheral, let ch = commandChar else { return }
    let frame = writeQueue.removeFirst()
    writeInFlight = true
    let writeType: CBCharacteristicWriteType = ch.properties.contains(.write) ? .withResponse : .withoutResponse
    p.writeValue(frame, for: ch, type: writeType)
    if writeType == .withoutResponse {
      writeInFlight = false
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.04) { [weak self] in
        self?.drainWriteQueue()
      }
    } else {
      writeWatchdog?.cancel()
      let wd = DispatchWorkItem { [weak self] in
        guard let self, self.writeInFlight else { return }
        self.writeInFlight = false
        self.drainWriteQueue()
      }
      writeWatchdog = wd
      DispatchQueue.main.asyncAfter(deadline: .now() + 1.5, execute: wd)
    }
  }

  // MARK: - Frame Handling

  private func handleIncomingFrame(_ data: Data) {
    guard data.count >= 6 else { return }
    let group = data[0]
    let cmd = data[1]

    if group == LifeBandProtocol.historyGroup {
      handleHistoryFrame(cmd: cmd, frame: data)
      return
    }

    let nowTs = Int(Date().timeIntervalSince1970)
    var live: [String: Any?] = ["ts": nowTs]
    var emitLive = false

    if group == LifeBandProtocol.getGroup && cmd == LifeBandProtocol.getDeviceInfoCmd {
      if let info = LifeBandProtocol.deviceInfo(data) {
        batteryPct = info.batteryPct
        firmwareVersion = info.firmwareVersion
        emitLinkState()
        live["batteryPct"] = info.batteryPct
        emitLive = true
      }
    } else if group == LifeBandProtocol.getGroup && cmd == LifeBandProtocol.getNowStepCmd {
      if let act = LifeBandProtocol.activitySnapshot(data) {
        let today = Calendar.current.ordinality(of: .day, in: .year, for: Date()) ?? 0
        if today != lastStepsDay {
          lastStepsDay = today
          lastKnownSteps = 0
        }
        if act.steps >= lastKnownSteps { lastKnownSteps = act.steps }
        live["steps"] = act.steps
        live["distanceM"] = act.distanceMeters
        live["caloriesKcal"] = act.caloriesKcal
        emitLive = true
      }
    } else if group == LifeBandProtocol.uploadGroup {
      switch cmd {
      case LifeBandProtocol.uploadBatteryCmd:
        if let pct = LifeBandProtocol.realBattery(data) {
          batteryPct = pct
          emitLinkState()
          live["batteryPct"] = pct
          emitLive = true
        }
      case LifeBandProtocol.uploadHeartRateCmd:
        if let hr = LifeBandProtocol.heartRate(data) {
          live["hr"] = hr
          emitLive = true
        }
      case LifeBandProtocol.uploadSpo2Cmd:
        if let spo2 = LifeBandProtocol.realSpo2(data) {
          live["spo2"] = spo2
          emitLive = true
        }
      case LifeBandProtocol.uploadRespirationCmd:
        if let resp = LifeBandProtocol.realRespiration(data) {
          live["respBpm"] = resp
          emitLive = true
        }
      case LifeBandProtocol.uploadBloodPressureCmd:
        if let snap = LifeBandProtocol.realBloodPressure(data) {
          if let s = snap.systolicBp { live["systolicBp"] = s; emitLive = true }
          if let d = snap.diastolicBp { live["diastolicBp"] = d; emitLive = true }
        }
      case LifeBandProtocol.uploadPpiCmd:
        if let rr = LifeBandProtocol.realPpi(data) {
          live["rrMs"] = rr
          emitLive = true
        }
      case LifeBandProtocol.uploadActivityCmd:
        if let act = LifeBandProtocol.activitySnapshot(data) {
          live["steps"] = act.steps
          live["distanceM"] = act.distanceMeters
          live["caloriesKcal"] = act.caloriesKcal
          emitLive = true
        }
      case LifeBandProtocol.uploadComprehensiveCmd:
        if let snap = LifeBandProtocol.realComprehensive(data) {
          if let v = snap.heartRate { live["hr"] = v; emitLive = true }
          if let v = snap.systolicBp { live["systolicBp"] = v; emitLive = true }
          if let v = snap.diastolicBp { live["diastolicBp"] = v; emitLive = true }
          if let v = snap.spo2Pct { live["spo2"] = v; emitLive = true }
          if let v = snap.temperatureC { live["tempC"] = v; emitLive = true }
          if let v = snap.respirationBpm { live["respBpm"] = v; emitLive = true }
          if let v = snap.hrvMs { live["hrvMs"] = v; emitLive = true }
          if let v = snap.stressScore { live["stress"] = v; emitLive = true }
          if let v = snap.steps { live["steps"] = v; emitLive = true }
          if let v = snap.batteryPct { batteryPct = v; live["batteryPct"] = v; emitLinkState(); emitLive = true }
        }
      case LifeBandProtocol.uploadBodyDataCmd:
        if let body = LifeBandProtocol.realBodyData(data) {
          if body.rmssd > 0 { live["hrvMs"] = body.rmssd; emitLive = true }
          if body.pressureIndex > 0 { live["stress"] = body.pressureIndex; emitLive = true }
        }
      default:
        break
      }
    }

    if emitLive {
      onLive?(live)
    }
  }

  // MARK: - History Sync

  private func sendNextHistoryQuery() {
    historyTimer?.cancel()
    guard historyQueryIndex >= 0 && historyQueryIndex < Self.historyQueries.count else {
      let payload = buildHistoryPayload()
      historyQueryIndex = -1
      onHistoryStatus?(false, "Synced \(historySyncRecords) records")
      finishPendingHistory(with: .success(payload))
      return
    }

    let q = Self.historyQueries[historyQueryIndex]
    historyQueryCount = nil
    historyRecordsReceived = 0
    historyBlockBuffer.removeAll()
    onHistoryStatus?(true, "Syncing \(q.label)…")

    if let cmdData = LifeBandProtocol.historyQuery(command: q.cmd) {
      enqueueWrite(cmdData)
    }
    resetHistoryTimer(seconds: 6.0)
  }

  private func resetHistoryTimer(seconds: Double) {
    historyTimer?.cancel()
    let work = DispatchWorkItem { [weak self] in
      guard let self, self.historyQueryIndex >= 0 else { return }
      self.flushHistoryBlockIfNeeded(expectedCrc: nil)
      self.historyQueryIndex += 1
      self.sendNextHistoryQuery()
    }
    historyTimer = work
    DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
  }

  private func handleHistoryFrame(cmd: UInt8, frame: Data) {
    guard historyQueryIndex >= 0 && historyQueryIndex < Self.historyQueries.count else { return }
    let q = Self.historyQueries[historyQueryIndex]
    resetHistoryTimer(seconds: 3.5)

    if cmd == LifeBandProtocol.historyBlockSyncCmd {
      if let summary = LifeBandProtocol.historyBlockSummary(frame) {
        let ok = LifeBandProtocol.verifyBlockCrc(historyBlockBuffer, expectedCrc: summary.crc16)
        if ok || !historyBlockBuffer.isEmpty {
          decodeHistoryBlock(cmd: q.cmd, data: historyBlockBuffer)
        }
        historyBlockBuffer.removeAll()
        enqueueWrite(LifeBandProtocol.historyBlockAcknowledge(ok: ok))
        historyQueryIndex += 1
        sendNextHistoryQuery()
      }
      return
    }

    if let count = LifeBandProtocol.historyRecordCount(frame, command: q.cmd) {
      historyQueryCount = count
      if count == 0 {
        historyQueryIndex += 1
        sendNextHistoryQuery()
      }
      return
    }

    if let payload = LifeBandProtocol.payloadOf(frame) {
      historyBlockBuffer.append(payload)
      historyRecordsReceived += 1
    }
  }

  private func flushHistoryBlockIfNeeded(expectedCrc: Int?) {
    guard historyQueryIndex >= 0 && historyQueryIndex < Self.historyQueries.count, !historyBlockBuffer.isEmpty else { return }
    let q = Self.historyQueries[historyQueryIndex]
    decodeHistoryBlock(cmd: q.cmd, data: historyBlockBuffer)
    historyBlockBuffer.removeAll()
  }

  private func decodeHistoryBlock(cmd: UInt8, data: Data) {
    switch cmd {
    case 0x02:
      let rows = LifeBandProtocol.decodeStepBlock(data)
      for r in rows { syncedSteps[r.startTs] = r }
      historySyncRecords += rows.count
    case 0x04:
      let rows = LifeBandProtocol.decodeSleepBlock(data)
      for r in rows {
        let key = "\(r.startTs)-\(r.endTs)"
        let stages = r.stages.map { ["stage": $0.stage, "startTs": Int($0.startTs), "endTs": Int($0.endTs)] }
        syncedSleeps[key] = [
          "startTs": Int(r.startTs),
          "endTs": Int(r.endTs),
          "deepMin": r.deepSec / 60,
          "lightMin": r.lightSec / 60,
          "remMin": r.remSec / 60,
          "awakeMin": r.wakeSec / 60,
          "stages": stages,
        ]
      }
      historySyncRecords += rows.count
    case 0x06:
      let rows = LifeBandProtocol.decodeHeartRateBlock(data)
      for s in rows {
        if let hr = s.heartRate { syncedHr.append(["ts": Int(s.timestampSec), "bpm": hr]) }
      }
      historySyncRecords += rows.count
    case 0x08:
      let rows = LifeBandProtocol.decodeBloodPressureBlock(data)
      for s in rows {
        if let sys = s.systolicBp, let dia = s.diastolicBp {
          syncedBp.append(["ts": Int(s.timestampSec), "systolic": sys, "diastolic": dia])
        }
      }
      historySyncRecords += rows.count
    case 0x09:
      let rows = LifeBandProtocol.decodeCombinedHealthBlock(data)
      for s in rows {
        let ts = Int(s.timestampSec)
        if let v = s.heartRate { syncedHr.append(["ts": ts, "bpm": v]) }
        if let v = s.hrvMs { syncedHrv.append(["ts": ts, "ms": v]) }
        if let v = s.spo2Pct { syncedSpo2.append(["ts": ts, "value": v]) }
        if let v = s.temperatureC { syncedTemp.append(["ts": ts, "valueC": v]) }
        if let v = s.respirationBpm { syncedResp.append(["ts": ts, "bpm": v]) }
        if let v = s.stressScore { syncedStress.append(["ts": ts, "value": v]) }
        if let sys = s.systolicBp, let dia = s.diastolicBp {
          syncedBp.append(["ts": ts, "systolic": sys, "diastolic": dia])
        }
      }
      historySyncRecords += rows.count
    case 0x1A:
      let rows = LifeBandProtocol.decodeSpo2Block(data)
      for s in rows {
        if let v = s.spo2Pct { syncedSpo2.append(["ts": Int(s.timestampSec), "value": v]) }
      }
      historySyncRecords += rows.count
    case 0x1E:
      let rows = LifeBandProtocol.decodeTemperatureBlock(data)
      for s in rows {
        if let v = s.temperatureC { syncedTemp.append(["ts": Int(s.timestampSec), "valueC": v]) }
      }
      historySyncRecords += rows.count
    case 0x33:
      let rows = LifeBandProtocol.decodeBodyHealthBlock(data)
      for r in rows {
        let ts = Int(r.timestampSec)
        if r.rmssd > 0 { syncedHrv.append(["ts": ts, "ms": r.rmssd]) }
        if r.pressureIndex > 0 { syncedStress.append(["ts": ts, "value": r.pressureIndex]) }
      }
      historySyncRecords += rows.count
    default:
      break
    }
  }

  private func buildHistoryPayload() -> [String: Any] {
    let stepRecords: [[String: Any]] = syncedSteps.values.sorted { $0.startTs < $1.startTs }.map {
      [
        "startTs": Int($0.startTs),
        "endTs": Int($0.endTs),
        "steps": $0.steps,
        "distanceM": $0.distanceMeters,
        "caloriesKcal": $0.caloriesKcal,
      ]
    }
    let sleepSessions = Array(syncedSleeps.values)
    return [
      "records": historySyncRecords,
      "hrSamples": syncedHr,
      "hrvSamples": syncedHrv,
      "stepRecords": stepRecords,
      "sleepSessions": sleepSessions,
      "bpReadings": syncedBp,
      "spo2Readings": syncedSpo2,
      "tempReadings": syncedTemp,
      "respReadings": syncedResp,
      "stressReadings": syncedStress,
    ]
  }

  private func finishPendingHistory(with result: Result<[String: Any], Error>) {
    let cbs = historyCallbacks
    historyCallbacks.removeAll()
    for cb in cbs { cb(result) }
  }

  private func emitLinkState() {
    onLinkState?(
      LinkSnapshot(
        connected: streaming && !stopping,
        connecting: !streaming && pendingAddress != nil,
        address: connectedAddress ?? pendingAddress,
        name: connectedName ?? pendingName,
        batteryPct: batteryPct,
        firmware: firmwareVersion
      )
    )
  }
}
