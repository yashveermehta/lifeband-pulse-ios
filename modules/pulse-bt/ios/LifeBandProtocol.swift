import Foundation

/// Full clean-room implementation of the HealthWear / Yucheng (ycbtsdk) Life Band BLE wire protocol.
///
/// Frame layout:
///   [0]      group (u8)
///   [1]      command (u8)
///   [2..3]   total frame length (u16 LE, includes 4-byte header + payload + 2-byte CRC)
///   [4..N-3] payload
///   [N-2..N-1] CRC-16/CCITT-FALSE (init=0xFFFF, poly=0x1021) in little-endian over bytes [0..N-3]
public enum LifeBandProtocol {
    public static let serviceUUID = "be940000-7333-be46-b7ae-689e71722bd5"
    public static let commandUUID = "be940001-7333-be46-b7ae-689e71722bd5"
    public static let secondaryWriteUUID = "be940002-7333-be46-b7ae-689e71722bd5"
    public static let streamUUID = "be940003-7333-be46-b7ae-689e71722bd5"

    public static let settingGroup: UInt8 = 0x01
    public static let settingTimeCmd: UInt8 = 0x00
    public static let settingAlarmCmd: UInt8 = 0x01
    public static let settingGoalCmd: UInt8 = 0x02
    public static let settingSedentaryCmd: UInt8 = 0x05
    public static let settingAntiLoseCmd: UInt8 = 0x06
    public static let settingHeartAlarmCmd: UInt8 = 0x0B
    public static let settingHeartMonitorCmd: UInt8 = 0x0C
    public static let settingNotDisturbCmd: UInt8 = 0x0F
    public static let settingTempAlarmCmd: UInt8 = 0x1F
    public static let settingBraceletStatusAlertCmd: UInt8 = 0x25
    public static let settingEventReminderSwitchCmd: UInt8 = 0x30
    public static let settingSpo2AlarmCmd: UInt8 = 0x39
    public static let settingRegularReminderCmd: UInt8 = 0x3D
    public static let settingTimeZoneCmd: UInt8 = 0x44

    public static let getGroup: UInt8 = 0x02
    public static let getDeviceInfoCmd: UInt8 = 0x00
    public static let getSupportFunctionCmd: UInt8 = 0x01
    public static let getNowStepCmd: UInt8 = 0x0C

    public static let appControlGroup: UInt8 = 0x03
    public static let appControlFindDeviceCmd: UInt8 = 0x00
    public static let appControlRealtimeCmd: UInt8 = 0x09
    public static let appControlEcgStartCmd: UInt8 = 0x0A
    public static let appControlEcgStopCmd: UInt8 = 0x0B
    public static let appControlWaveUploadCmd: UInt8 = 0x0E
    public static let appControlMeasurementCmd: UInt8 = 0x2F

    public static let historyGroup: UInt8 = 0x05
    public static let historyBlockSyncCmd: UInt8 = 0x80

    public static let uploadGroup: UInt8 = 0x06
    public static let uploadActivityCmd: UInt8 = 0x00
    public static let uploadHeartRateCmd: UInt8 = 0x01
    public static let uploadSpo2Cmd: UInt8 = 0x02
    public static let uploadBloodPressureCmd: UInt8 = 0x03
    public static let uploadPpgCmd: UInt8 = 0x04
    public static let uploadEcgCmd: UInt8 = 0x05
    public static let uploadRespirationCmd: UInt8 = 0x07
    public static let uploadComprehensiveCmd: UInt8 = 0x0A
    public static let uploadBodyDataCmd: UInt8 = 0x10
    public static let uploadBatteryCmd: UInt8 = 0x15
    public static let uploadPpiCmd: UInt8 = 0x16

    public enum MeasurementType: UInt8, CaseIterable, Sendable {
        case heartRate = 0
        case bloodPressure = 1
        case spo2 = 2
        case respiration = 3
        case temperature = 4
        case bloodSugar = 5
        case stress = 12

        public var label: String {
            switch self {
            case .heartRate: return "Heart Rate"
            case .bloodPressure: return "Blood Pressure"
            case .spo2: return "SpO2"
            case .respiration: return "Respiration"
            case .temperature: return "Temperature"
            case .bloodSugar: return "Blood Sugar"
            case .stress: return "Stress / HRV"
            }
        }
    }

    public struct DeviceInfo: Sendable, Equatable {
        public let deviceId: Int
        public let firmwareVersion: String
        public let batteryState: Int
        public let batteryPct: Int
        public let bindState: Int
        public let syncState: Int
        public let hardwareType: Int
    }

    public struct StepHistoryRecord: Sendable, Equatable {
        public let startTs: Int64
        public let endTs: Int64
        public let steps: Int
        public let distanceMeters: Int
        public let caloriesKcal: Int
    }

    public struct SleepStageRecord: Sendable, Equatable {
        public let stage: String
        public let startTs: Int64
        public let endTs: Int64
    }

    public struct SleepHistoryRecord: Sendable, Equatable {
        public let startTs: Int64
        public let endTs: Int64
        public let deepSec: Int
        public let lightSec: Int
        public let remSec: Int
        public let wakeSec: Int
        public let stages: [SleepStageRecord]

        public var efficiency: Double {
            let total = Double(endTs - startTs)
            guard total > 0 else { return 0.0 }
            let asleep = Double(deepSec + lightSec + remSec)
            return min(max(asleep / total, 0.0), 1.0)
        }
    }

    public struct HealthSnapshot: Sendable, Equatable {
        public let timestampSec: Int64
        public var steps: Int?
        public var heartRate: Int?
        public var systolicBp: Int?
        public var diastolicBp: Int?
        public var spo2Pct: Int?
        public var respirationBpm: Int?
        public var hrvMs: Int?
        public var temperatureC: Double?
        public var bloodSugarMmol: Double?
        public var stressScore: Double?
        public var vo2Max: Int?
        public var rmssdMs: Int?
        public var sdnnMs: Int?
        public var pnn50Pct: Int?
        public var batteryPct: Int?
        public var wearing: Bool?

        public init(
            timestampSec: Int64,
            steps: Int? = nil,
            heartRate: Int? = nil,
            systolicBp: Int? = nil,
            diastolicBp: Int? = nil,
            spo2Pct: Int? = nil,
            respirationBpm: Int? = nil,
            hrvMs: Int? = nil,
            temperatureC: Double? = nil,
            bloodSugarMmol: Double? = nil,
            stressScore: Double? = nil,
            vo2Max: Int? = nil,
            rmssdMs: Int? = nil,
            sdnnMs: Int? = nil,
            pnn50Pct: Int? = nil,
            batteryPct: Int? = nil,
            wearing: Bool? = nil
        ) {
            self.timestampSec = timestampSec
            self.steps = steps
            self.heartRate = heartRate
            self.systolicBp = systolicBp
            self.diastolicBp = diastolicBp
            self.spo2Pct = spo2Pct
            self.respirationBpm = respirationBpm
            self.hrvMs = hrvMs
            self.temperatureC = temperatureC
            self.bloodSugarMmol = bloodSugarMmol
            self.stressScore = stressScore
            self.vo2Max = vo2Max
            self.rmssdMs = rmssdMs
            self.sdnnMs = sdnnMs
            self.pnn50Pct = pnn50Pct
            self.batteryPct = batteryPct
            self.wearing = wearing
        }
    }

    public struct BodyHealthRecord: Sendable, Equatable {
        public let timestampSec: Int64
        public let loadIndex: Double
        public let hrvIndex: Double
        public let pressureIndex: Double
        public let bodyIndex: Double
        public let sympatheticIndex: Double
        public let sdnnRaw: Int
        public let vo2MaxRaw: Int
        public let pnn50: Int
        public let rmssd: Int
        public let lf: Int
        public let hf: Int
        public let lfHfRatio: Double
    }

    public struct ActivitySnapshot: Sendable, Equatable {
        public let steps: Int
        public let distanceMeters: Int
        public let caloriesKcal: Int
    }

    // MARK: - Outgoing Commands

    public static func settingTime(now: Date = Date()) -> Data {
        let cal = Calendar.current
        let comps = cal.dateComponents([.year, .month, .day, .hour, .minute, .second, .weekday], from: now)
        let year = comps.year ?? 2026
        let month = comps.month ?? 1
        let day = comps.day ?? 1
        let dow = comps.weekday ?? 1
        let ycDow = (dow == 1) ? 6 : (dow - 2)
        let payload: [UInt8] = [
            UInt8(year & 0xff),
            UInt8((year >> 8) & 0xff),
            UInt8(month & 0xff),
            UInt8(day & 0xff),
            UInt8((comps.hour ?? 0) & 0xff),
            UInt8((comps.minute ?? 0) & 0xff),
            UInt8((comps.second ?? 0) & 0xff),
            UInt8(ycDow & 0xff),
        ]
        return frame(group: settingGroup, command: settingTimeCmd, payload: payload)
    }

    public static func settingSedentary(
        enable: Bool,
        intervalMin: Int = 45,
        startHour: Int = 9,
        endHour: Int = 21
    ) -> Data {
        guard enable else {
            return frame(group: settingGroup, command: settingSedentaryCmd, payload: [UInt8](repeating: 0, count: 10))
        }
        let sH = min(max(startHour, 0), 22)
        let eH = min(max(endHour, sH + 1), 23)
        let interval = min(max(intervalMin, 15), 180)
        return frame(group: settingGroup, command: settingSedentaryCmd, payload: [
            UInt8(sH), 0x00, UInt8(eH), 0x00, 0x00, 0x00, 0x00, 0x00, UInt8(interval), 0xFF
        ])
    }

    public static func settingSedentaryOff() -> Data { settingSedentary(enable: false) }

    public static func settingAntiLose(enable: Bool) -> Data {
        frame(group: settingGroup, command: settingAntiLoseCmd, payload: [enable ? 0x01 : 0x00])
    }

    public static func settingAntiLoseOff() -> Data { settingAntiLose(enable: false) }

    public static func settingHeartAlarm(enable: Bool, maxBpm: Int = 160, minBpm: Int = 40) -> Data {
        let payload: [UInt8] = enable
            ? [0x01, UInt8(min(max(maxBpm, 100), 220)), UInt8(min(max(minBpm, 30), 80))]
            : [0x00, 0x00, 0x00]
        return frame(group: settingGroup, command: settingHeartAlarmCmd, payload: payload)
    }

    public static func settingHeartAlarmOff() -> Data { settingHeartAlarm(enable: false) }
    public static func settingTemperatureAlarmOff() -> Data {
        frame(group: settingGroup, command: settingTempAlarmCmd, payload: [0x00, 0x00, 0x00])
    }
    public static func settingBraceletStatusAlertOff() -> Data {
        frame(group: settingGroup, command: settingBraceletStatusAlertCmd, payload: [0x00, 0x00])
    }
    public static func settingEventReminderOff() -> Data {
        frame(group: settingGroup, command: settingEventReminderSwitchCmd, payload: [0x00])
    }
    public static func settingSpo2AlarmOff() -> Data {
        frame(group: settingGroup, command: settingSpo2AlarmCmd, payload: [0x00, 0x00, 0x00])
    }
    public static func settingRegularReminderOff() -> Data {
        frame(group: settingGroup, command: settingRegularReminderCmd, payload: [UInt8](repeating: 0, count: 7))
    }

    public static func findDevice(enable: Bool = true, count: Int = 5, intervalSec: Int = 1) -> Data {
        frame(group: appControlGroup, command: appControlFindDeviceCmd, payload: [
            enable ? 0x01 : 0x00,
            UInt8(min(max(count, 1), 20)),
            UInt8(min(max(intervalSec, 1), 10)),
        ])
    }

    public static func settingAddAlarm(hour: Int, minVal: Int, repeatMask: Int = 0xFF, snoozeMin: Int = 5) -> Data {
        frame(group: settingGroup, command: settingAlarmCmd, payload: [
            0x01, 0x00,
            UInt8(min(max(hour, 0), 23)),
            UInt8(min(max(minVal, 0), 59)),
            UInt8(repeatMask & 0xff),
            UInt8(min(max(snoozeMin, 0), 30)),
        ])
    }

    public static func settingDeleteAlarm(hour: Int, minVal: Int) -> Data {
        frame(group: settingGroup, command: settingAlarmCmd, payload: [
            0x02,
            UInt8(min(max(hour, 0), 23)),
            UInt8(min(max(minVal, 0), 59)),
        ])
    }

    public static func settingNotDisturb(
        enable: Bool,
        startHour: Int = 23,
        startMin: Int = 0,
        endHour: Int = 7,
        endMin: Int = 0
    ) -> Data {
        frame(group: settingGroup, command: settingNotDisturbCmd, payload: [
            enable ? 0x01 : 0x00,
            UInt8(min(max(startHour, 0), 23)),
            UInt8(min(max(startMin, 0), 59)),
            UInt8(min(max(endHour, 0), 23)),
            UInt8(min(max(endMin, 0), 59)),
        ])
    }

    public static func settingStepGoal(steps: Int, sleepHours: Int = 8) -> Data {
        let s = UInt32(max(0, steps))
        return frame(group: settingGroup, command: settingGoalCmd, payload: [
            0x00,
            UInt8(s & 0xff),
            UInt8((s >> 8) & 0xff),
            UInt8((s >> 16) & 0xff),
            UInt8((s >> 24) & 0xff),
            UInt8(min(max(sleepHours, 4), 12)),
            0x00,
        ])
    }

    public static func settingHeartMonitor(enable: Bool = true, intervalMin: Int = 5) -> Data {
        frame(group: settingGroup, command: settingHeartMonitorCmd, payload: [
            enable ? 0x01 : 0x00,
            UInt8(min(max(intervalMin, 1), 60)),
        ])
    }

    public static func settingTimeZone(now: Date = Date()) -> Data {
        let utcSec = UInt64(now.timeIntervalSince1970)
        let offsetHours = Int64(TimeZone.current.secondsFromGMT(for: now) / 3600)
        var payload = [UInt8](repeating: 0, count: 9)
        for i in 0..<8 {
            payload[i] = UInt8((utcSec >> (8 * i)) & 0xff)
        }
        payload[8] = UInt8(truncatingIfNeeded: offsetHours)
        return frame(group: settingGroup, command: settingTimeZoneCmd, payload: payload)
    }

    public static func getDeviceInfo() -> Data {
        frame(group: getGroup, command: getDeviceInfoCmd, payload: [0x47, 0x43])
    }

    public static func getSupportFunctions() -> Data {
        frame(group: getGroup, command: getSupportFunctionCmd, payload: [])
    }

    public static func getNowStep() -> Data {
        frame(group: getGroup, command: getNowStepCmd, payload: [])
    }

    public static func realtimeControl(start: Bool, type: UInt8 = 0, intervalSec: UInt8 = 2) -> Data {
        frame(group: appControlGroup, command: appControlRealtimeCmd, payload: [
            start ? 0x01 : 0x00,
            type,
            intervalSec,
        ])
    }

    public static func measurementControl(type: MeasurementType, start: Bool) -> Data {
        frame(group: appControlGroup, command: appControlMeasurementCmd, payload: [
            start ? 0x01 : 0x00,
            type.rawValue,
        ])
    }

    // MARK: - Frame Validation

    public static func isValidFrame(_ frame: Data) -> Bool {
        guard frame.count >= 6 else { return false }
        let declaredSize = u16le(frame, offset: 2)
        guard declaredSize == frame.count else { return false }
        let payloadEnd = frame.count - 2
        let expectedCrc = crc16CcittFalse(frame, offset: 0, length: payloadEnd)
        let actualCrc = u16le(frame, offset: payloadEnd)
        return expectedCrc == actualCrc
    }

    public static func payloadOf(_ frame: Data) -> Data? {
        guard isValidFrame(frame), frame.count >= 6 else { return nil }
        return frame.subdata(in: 4..<(frame.count - 2))
    }

    // MARK: - Realtime & Device Decoders

    public static func deviceInfo(_ frame: Data) -> DeviceInfo? {
        guard isValidFrame(frame), frame.count >= 12 else { return nil }
        guard frame[0] == getGroup, frame[1] == getDeviceInfoCmd else { return nil }
        guard let p = payloadOf(frame), p.count >= 6 else { return nil }
        let devId = u16le(p, offset: 0)
        let sub = Int(p[2])
        let main = Int(p[3])
        let fw = sub < 10 ? "\(main).0\(sub)" : "\(main).\(sub)"
        let batteryState = Int(p[4])
        let batteryPct = min(max(Int(p[5]), 0), 100)
        let bindState = p.count > 6 ? Int(p[6]) : 0
        let syncState = p.count > 7 ? Int(p[7]) : 0
        let hwType = p.count >= 19 ? Int(p[18]) : 0
        return DeviceInfo(
            deviceId: devId,
            firmwareVersion: fw,
            batteryState: batteryState,
            batteryPct: batteryPct,
            bindState: bindState,
            syncState: syncState,
            hardwareType: hwType
        )
    }

    public static func realBattery(_ frame: Data) -> Int? {
        guard isValidFrame(frame), frame.count >= 7 else { return nil }
        guard frame[0] == uploadGroup, frame[1] == uploadBatteryCmd else { return nil }
        let pct = Int(frame[4])
        return (0...100).contains(pct) ? pct : nil
    }

    public static func heartRate(_ frame: Data) -> Int? {
        guard frame.count == 7, isValidFrame(frame) else { return nil }
        guard frame[0] == uploadGroup, frame[1] == uploadHeartRateCmd else { return nil }
        return Int(frame[4])
    }

    public static func realSpo2(_ frame: Data) -> Int? {
        guard frame.count >= 7, isValidFrame(frame) else { return nil }
        guard frame[0] == uploadGroup, frame[1] == uploadSpo2Cmd else { return nil }
        let val = Int(frame[4])
        return (70...100).contains(val) ? val : nil
    }

    public static func realRespiration(_ frame: Data) -> Int? {
        guard frame.count >= 7, isValidFrame(frame) else { return nil }
        guard frame[0] == uploadGroup, frame[1] == uploadRespirationCmd else { return nil }
        let val = Int(frame[4])
        return (4...60).contains(val) ? val : nil
    }

    public static func realBloodPressure(_ frame: Data) -> HealthSnapshot? {
        guard isValidFrame(frame) else { return nil }
        guard frame[0] == uploadGroup, frame[1] == uploadBloodPressureCmd else { return nil }
        guard let p = payloadOf(frame), p.count >= 3 else { return nil }
        let sbp = Int(p[0])
        let dbp = Int(p[1])
        let hr = Int(p[2])
        let hrv = p.count > 3 ? Int(p[3]) : nil
        let spo2 = p.count > 4 ? Int(p[4]) : nil
        var temp: Double? = nil
        if p.count > 6 {
            let whole = Int(p[5])
            let dec = Int(p[6])
            if (30...45).contains(whole), dec <= 9 {
                temp = Double(whole) + Double(dec) / 10.0
            }
        }
        return HealthSnapshot(
            timestampSec: Int64(Date().timeIntervalSince1970),
            heartRate: (30...220).contains(hr) ? hr : nil,
            systolicBp: (50...250).contains(sbp) ? sbp : nil,
            diastolicBp: (30...160).contains(dbp) ? dbp : nil,
            spo2Pct: spo2.flatMap { (70...100).contains($0) ? $0 : nil },
            hrvMs: hrv.flatMap { (5...500).contains($0) ? $0 : nil },
            temperatureC: temp
        )
    }

    public static func realComprehensive(_ frame: Data) -> HealthSnapshot? {
        guard isValidFrame(frame) else { return nil }
        guard frame[0] == uploadGroup, frame[1] == uploadComprehensiveCmd else { return nil }
        guard let p = payloadOf(frame), p.count >= 20 else { return nil }
        let steps = Int(p[0]) | (Int(p[1]) << 8) | (Int(p[2]) << 16)
        let hr = Int(p[7])
        let sbp = Int(p[8])
        let dbp = Int(p[9])
        let spo2 = Int(p[10])
        let resp = Int(p[11])
        let tempWhole = Int(p[12])
        let tempDec = Int(p[13])
        let wear = Int(p[14])
        let batt = Int(p[15])
        let sugar = p.count > 20 ? Double(p[20]) / 10.0 : nil
        return HealthSnapshot(
            timestampSec: Int64(Date().timeIntervalSince1970),
            steps: (0...100_000).contains(steps) ? steps : nil,
            heartRate: (30...220).contains(hr) ? hr : nil,
            systolicBp: (50...250).contains(sbp) ? sbp : nil,
            diastolicBp: (30...160).contains(dbp) ? dbp : nil,
            spo2Pct: (70...100).contains(spo2) ? spo2 : nil,
            respirationBpm: (4...60).contains(resp) ? resp : nil,
            temperatureC: ((30...45).contains(tempWhole) && tempDec <= 9) ? Double(tempWhole) + Double(tempDec) / 10.0 : nil,
            bloodSugarMmol: sugar.flatMap { (1.5...30.0).contains($0) ? $0 : nil },
            batteryPct: (0...100).contains(batt) ? batt : nil,
            wearing: wear == 1
        )
    }

    public static func realBodyData(_ frame: Data) -> BodyHealthRecord? {
        guard isValidFrame(frame) else { return nil }
        guard frame[0] == uploadGroup, frame[1] == uploadBodyDataCmd else { return nil }
        guard let p = payloadOf(frame) else { return nil }
        return decodeBodyPayload(p, offset: 0, ts: Int64(Date().timeIntervalSince1970))
    }

    public static func realPpi(_ frame: Data) -> Int? {
        guard isValidFrame(frame), frame.count >= 10 else { return nil }
        guard frame[0] == uploadGroup, frame[1] == uploadPpiCmd else { return nil }
        let ppi = Int(u32le(frame, offset: 4))
        return (250...2500).contains(ppi) ? ppi : nil
    }

    public static func activitySnapshot(_ frame: Data) -> ActivitySnapshot? {
        guard isValidFrame(frame) else { return nil }
        let group = frame[0]
        let cmd = frame[1]
        if group == getGroup, cmd == getNowStepCmd {
            guard let p = payloadOf(frame), p.count >= 7 else { return nil }
            let steps = Int(p[0]) | (Int(p[1]) << 8) | (Int(p[2]) << 16)
            let kcal = u16le(p, offset: 3)
            let dist = u16le(p, offset: 5)
            guard steps <= 100_000, dist <= 200_000, kcal <= 20_000 else { return nil }
            return ActivitySnapshot(steps: steps, distanceMeters: dist, caloriesKcal: kcal)
        }
        if group == uploadGroup, cmd == uploadActivityCmd, frame.count == 12 {
            let steps = u16le(frame, offset: 4)
            let dist = u16le(frame, offset: 6)
            let kcal = u16le(frame, offset: 8)
            guard steps <= 100_000, dist <= 200_000, kcal <= 20_000 else { return nil }
            return ActivitySnapshot(steps: steps, distanceMeters: dist, caloriesKcal: kcal)
        }
        if group == uploadGroup, cmd == uploadComprehensiveCmd, frame.count >= 26 {
            guard let p = payloadOf(frame) else { return nil }
            let steps = Int(p[0]) | (Int(p[1]) << 8) | (Int(p[2]) << 16)
            let dist = u16le(p, offset: 3)
            let kcal = u16le(p, offset: 5)
            guard steps <= 100_000, dist <= 200_000, kcal <= 20_000 else { return nil }
            return ActivitySnapshot(steps: steps, distanceMeters: dist, caloriesKcal: kcal)
        }
        return nil
    }

    // MARK: - History Queries & Block Assembly

    public static let historyQueries: [(request: UInt8, reply: UInt8)] = [
        (0x02, 0x11), // activity/steps
        (0x04, 0x13), // sleep
        (0x06, 0x15), // heart rate
        (0x08, 0x17), // blood pressure
        (0x09, 0x18), // combined health readings
        (0x1A, 0x22), // blood oxygen (SpO2)
        (0x1E, 0x26), // temperature
        (0x33, 0x34), // body/stress/HRV/VO2Max data
    ]

    public static func historyQuery(command: UInt8) -> Data? {
        guard historyQueries.contains(where: { $0.request == command }) else { return nil }
        return frame(group: historyGroup, command: command, payload: [])
    }

    public static func historyBlockAcknowledge(ok: Bool = true) -> Data {
        frame(group: historyGroup, command: historyBlockSyncCmd, payload: [ok ? 0x00 : 0x04])
    }

    public static func historyRecordCount(_ frame: Data, command: UInt8) -> Int? {
        guard isValidFrame(frame), frame.count == 8 || frame.count == 16 else { return nil }
        guard frame[0] == historyGroup, frame[1] == command else { return nil }
        if frame.count == 8 { return 0 }
        let count = u32le(frame, offset: 10)
        return count <= maxHistoryRecords ? Int(count) : nil
    }

    public static func historyBlockSummary(_ frame: Data) -> (packetCount: Int, byteCount: Int, crc16: Int)? {
        guard isValidFrame(frame), frame.count == 12 else { return nil }
        guard frame[0] == historyGroup, frame[1] == historyBlockSyncCmd else { return nil }
        return (u16le(frame, offset: 4), u16le(frame, offset: 6), u16le(frame, offset: 8))
    }

    public static func verifyBlockCrc(_ blockBytes: Data, expectedCrc: Int) -> Bool {
        crc16CcittFalse(blockBytes, offset: 0, length: blockBytes.count) == expectedCrc
    }

    // MARK: - Multi-Record Block Decoders

    public static func decodeStepBlock(_ data: Data) -> [StepHistoryRecord] {
        var out: [StepHistoryRecord] = []
        var i = 0
        while i + 14 <= data.count {
            if let start = historyTimestamp(u32le(data, offset: i)),
               let end = historyTimestamp(u32le(data, offset: i + 4)),
               end >= start {
                let steps = u16le(data, offset: i + 8)
                let dist = u16le(data, offset: i + 10)
                let kcal = u16le(data, offset: i + 12)
                if steps <= 100_000, dist <= 200_000, kcal <= 20_000 {
                    out.append(StepHistoryRecord(startTs: start, endTs: end, steps: steps, distanceMeters: dist, caloriesKcal: kcal))
                }
            }
            i += 14
        }
        return out
    }

    public static func decodeSleepBlock(_ data: Data) -> [SleepHistoryRecord] {
        var out: [SleepHistoryRecord] = []
        var i = 0
        while i + 20 <= data.count {
            let totalLen = u16le(data, offset: i + 2)
            if totalLen < 20 || i + totalLen > data.count { break }
            let start = historyTimestamp(u32le(data, offset: i + 4))
            let end = historyTimestamp(u32le(data, offset: i + 8))
            let deepCount = u16le(data, offset: i + 12)
            var remSec = 0
            var deepSec: Int
            var lightSec: Int
            if deepCount == 0xFFFF {
                remSec = u16le(data, offset: i + 14)
                deepSec = u16le(data, offset: i + 16)
                lightSec = u16le(data, offset: i + 18)
            } else {
                deepSec = u16le(data, offset: i + 16) * 60
                lightSec = u16le(data, offset: i + 18) * 60
            }
            var stages: [SleepStageRecord] = []
            var wakeSec = 0
            var stageRemSec = 0
            var stageDeepSec = 0
            var stageLightSec = 0
            var j = i + 20
            let blockEnd = i + totalLen
            var seenStart = Set<Int64>()
            while j + 8 <= blockEnd {
                let type = data[j]
                let rawSegStart = historyTimestamp(u32le(data, offset: j + 1))
                let segDur = Int(data[j + 5]) | (Int(data[j + 6]) << 8) | (Int(data[j + 7]) << 16)
                if let rawSegStart, segDur > 0, seenStart.insert(rawSegStart).inserted {
                    let segStart = start.map { max($0, rawSegStart) } ?? rawSegStart
                    let rawSegEnd = rawSegStart + Int64(segDur)
                    let segEnd = end.map { min($0, rawSegEnd) } ?? rawSegEnd
                    let clampedDur = Int(segEnd - segStart)
                    if clampedDur > 0 {
                        let stageName: String
                        switch type {
                        case 0xF1:
                            stageDeepSec += clampedDur
                            stageName = "deep"
                        case 0xF2:
                            stageLightSec += clampedDur
                            stageName = "light"
                        case 0xF3:
                            stageRemSec += clampedDur
                            stageName = "rem"
                        case 0xF4:
                            wakeSec += clampedDur
                            stageName = "wake"
                        default:
                            stageLightSec += clampedDur
                            stageName = "light"
                        }
                        stages.append(SleepStageRecord(stage: stageName, startTs: segStart, endTs: segEnd))
                    }
                }
                j += 8
            }
            if let start, let end, end > start {
                let spanSec = Int(end - start)
                if deepCount != 0xFFFF && remSec == 0 && stageRemSec > 0 {
                    remSec = stageRemSec
                }
                let headerTotal = deepSec + lightSec + remSec
                let stageTotal = stageDeepSec + stageLightSec + stageRemSec
                if (headerTotal == 0 || headerTotal > spanSec) && (1...spanSec).contains(stageTotal) {
                    deepSec = stageDeepSec
                    lightSec = stageLightSec
                    remSec = stageRemSec
                } else if headerTotal > spanSec {
                    let scale = Double(spanSec) / Double(headerTotal)
                    deepSec = Int(Double(deepSec) * scale)
                    lightSec = Int(Double(lightSec) * scale)
                    remSec = Int(Double(remSec) * scale)
                }
                out.append(SleepHistoryRecord(
                    startTs: start,
                    endTs: end,
                    deepSec: deepSec,
                    lightSec: lightSec,
                    remSec: remSec,
                    wakeSec: min(wakeSec, spanSec),
                    stages: stages.sorted { $0.startTs < $1.startTs }
                ))
            }
            i += totalLen
        }
        return out
    }

    public static func decodeHeartRateBlock(_ data: Data) -> [HealthSnapshot] {
        var out: [HealthSnapshot] = []
        var i = 0
        while i + 6 <= data.count {
            if let ts = historyTimestamp(u32le(data, offset: i)) {
                let bpm = Int(data[i + 5])
                if (30...220).contains(bpm) {
                    out.append(HealthSnapshot(timestampSec: ts, heartRate: bpm))
                }
            }
            i += 6
        }
        return out
    }

    public static func decodeBloodPressureBlock(_ data: Data) -> [HealthSnapshot] {
        var out: [HealthSnapshot] = []
        var i = 0
        while i + 8 <= data.count {
            if let ts = historyTimestamp(u32le(data, offset: i)) {
                let sbp = Int(data[i + 5])
                let dbp = Int(data[i + 6])
                let bpm = Int(data[i + 7])
                out.append(HealthSnapshot(
                    timestampSec: ts,
                    heartRate: (30...220).contains(bpm) ? bpm : nil,
                    systolicBp: (50...250).contains(sbp) ? sbp : nil,
                    diastolicBp: (30...160).contains(dbp) ? dbp : nil
                ))
            }
            i += 8
        }
        return out
    }

    public static func decodeCombinedHealthBlock(_ data: Data) -> [HealthSnapshot] {
        var out: [HealthSnapshot] = []
        var i = 0
        while i + 20 <= data.count {
            if let ts = historyTimestamp(u32le(data, offset: i)) {
                let steps = u16le(data, offset: i + 4)
                let bpm = Int(data[i + 6])
                let sbp = Int(data[i + 7])
                let dbp = Int(data[i + 8])
                let spo2 = Int(data[i + 9])
                let resp = Int(data[i + 10])
                let hrv = Int(data[i + 11])
                let tempWhole = Int(data[i + 13])
                let tempDec = Int(data[i + 14])
                let sugarRaw = Int(data[i + 17])
                let sugar = Double(sugarRaw) / 10.0
                out.append(HealthSnapshot(
                    timestampSec: ts,
                    steps: (0...100_000).contains(steps) ? steps : nil,
                    heartRate: (30...220).contains(bpm) ? bpm : nil,
                    systolicBp: (50...250).contains(sbp) ? sbp : nil,
                    diastolicBp: (30...160).contains(dbp) ? dbp : nil,
                    spo2Pct: (70...100).contains(spo2) ? spo2 : nil,
                    respirationBpm: (4...60).contains(resp) ? resp : nil,
                    hrvMs: (5...500).contains(hrv) ? hrv : nil,
                    temperatureC: ((30...45).contains(tempWhole) && tempDec <= 9) ? Double(tempWhole) + Double(tempDec) / 10.0 : nil,
                    bloodSugarMmol: (sugarRaw > 0 && (1.5...30.0).contains(sugar)) ? sugar : nil
                ))
            }
            i += 20
        }
        return out
    }

    public static func decodeSpo2Block(_ data: Data) -> [HealthSnapshot] {
        var out: [HealthSnapshot] = []
        var i = 0
        while i + 6 <= data.count {
            if let ts = historyTimestamp(u32le(data, offset: i)) {
                let spo2 = Int(data[i + 5])
                if (70...100).contains(spo2) {
                    out.append(HealthSnapshot(timestampSec: ts, spo2Pct: spo2))
                }
            }
            i += 6
        }
        return out
    }

    public static func decodeTemperatureBlock(_ data: Data) -> [HealthSnapshot] {
        var out: [HealthSnapshot] = []
        var i = 0
        while i + 7 <= data.count {
            if let ts = historyTimestamp(u32le(data, offset: i)) {
                let whole = Int(data[i + 5])
                let dec = Int(data[i + 6])
                if (30...45).contains(whole), dec <= 9 {
                    out.append(HealthSnapshot(timestampSec: ts, temperatureC: Double(whole) + Double(dec) / 10.0))
                }
            }
            i += 7
        }
        return out
    }

    public static func decodeBodyHealthBlock(_ data: Data) -> [BodyHealthRecord] {
        var out: [BodyHealthRecord] = []
        var i = 0
        while i + 28 <= data.count {
            if let ts = historyTimestamp(u32le(data, offset: i)),
               let rec = decodeBodyPayload(data, offset: i + 4, ts: ts) {
                out.append(rec)
            }
            i += 28
        }
        return out
    }

    private static func decodeBodyPayload(_ data: Data, offset: Int, ts: Int64) -> BodyHealthRecord? {
        guard offset + 12 <= data.count else { return nil }
        func pairVal(_ idx: Int) -> Double {
            Double(data[idx]) + Double(data[idx + 1]) / 10.0
        }
        let load = pairVal(offset)
        let hrv = pairVal(offset + 2)
        let pressure = pairVal(offset + 4)
        let body = pairVal(offset + 6)
        let sympathetic = pairVal(offset + 8)
        let sdnn = u16le(data, offset: offset + 10)
        let hasExtended = offset + 21 <= data.count
        let vo2 = hasExtended ? Int(data[offset + 12]) : 0
        let pnn50 = hasExtended ? Int(data[offset + 13]) : 0
        let rmssd = hasExtended ? u16le(data, offset: offset + 14) : 0
        let lf = hasExtended ? u16le(data, offset: offset + 16) : 0
        let hf = hasExtended ? u16le(data, offset: offset + 18) : 0
        let lfHf = hasExtended ? Double(data[offset + 20]) / 10.0 : 0.0
        return BodyHealthRecord(
            timestampSec: ts,
            loadIndex: load,
            hrvIndex: hrv,
            pressureIndex: pressure,
            bodyIndex: body,
            sympatheticIndex: sympathetic,
            sdnnRaw: sdnn,
            vo2MaxRaw: vo2,
            pnn50: pnn50,
            rmssd: rmssd,
            lf: lf,
            hf: hf,
            lfHfRatio: lfHf
        )
    }

    // MARK: - Helpers

    private static func frame(group: UInt8, command: UInt8, payload: [UInt8]) -> Data {
        let size = 4 + payload.count + 2
        var bytes = [UInt8](repeating: 0, count: size)
        bytes[0] = group
        bytes[1] = command
        bytes[2] = UInt8(size & 0xff)
        bytes[3] = UInt8((size >> 8) & 0xff)
        for (idx, b) in payload.enumerated() {
            bytes[4 + idx] = b
        }
        let crc = crc16CcittFalse(Data(bytes[0..<(size - 2)]), offset: 0, length: size - 2)
        bytes[size - 2] = UInt8(crc & 0xff)
        bytes[size - 1] = UInt8((crc >> 8) & 0xff)
        return Data(bytes)
    }

    private static func u16le(_ data: Data, offset: Int) -> Int {
        Int(data[offset]) | (Int(data[offset + 1]) << 8)
    }

    private static func u32le(_ data: Data, offset: Int) -> UInt32 {
        UInt32(data[offset])
            | (UInt32(data[offset + 1]) << 8)
            | (UInt32(data[offset + 2]) << 16)
            | (UInt32(data[offset + 3]) << 24)
    }

    private static func historyTimestamp(_ raw: UInt32) -> Int64? {
        let offsetSec = Int64(TimeZone.current.secondsFromGMT())
        let ts = (Int64(raw) + vendorEpochSeconds) - offsetSec
        let maxTs = Int64(Date().timeIntervalSince1970) + 86_400
        return (earliestHistoryTs...maxTs).contains(ts) ? ts : nil
    }

    public static func crc16CcittFalse(_ data: Data, offset: Int, length: Int) -> Int {
        var crc = 0xFFFF
        for index in offset..<(offset + length) {
            crc ^= Int(data[index]) << 8
            for _ in 0..<8 {
                if (crc & 0x8000) != 0 {
                    crc = (crc << 1) ^ 0x1021
                } else {
                    crc = crc << 1
                }
                crc &= 0xFFFF
            }
        }
        return crc
    }

    private static let maxHistoryRecords: UInt32 = 100_000
    private static let vendorEpochSeconds: Int64 = 946_684_800
    private static let earliestHistoryTs: Int64 = 1_704_067_200
}
