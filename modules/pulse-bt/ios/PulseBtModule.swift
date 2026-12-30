import ExpoModulesCore
import Foundation

public final class PulseBtModule: Module {
  private lazy var manager: LifeBandBleManager = {
    let mgr = LifeBandBleManager()
    mgr.onFound = { [weak self] address, name, rssi in
      self?.sendEvent("onLifeBandFound", ["address": address, "name": name, "rssi": rssi])
    }
    mgr.onScanState = { [weak self] scanning in
      self?.sendEvent("onLifeBandScanState", ["scanning": scanning])
    }
    mgr.onLinkState = { [weak self] snap in
      self?.sendEvent("onLifeBandState", [
        "connected": snap.connected,
        "connecting": snap.connecting,
        "address": snap.address as Any,
        "name": snap.name as Any,
        "batteryPct": snap.batteryPct as Any,
        "firmware": snap.firmware as Any,
      ])
    }
    mgr.onLive = { [weak self] live in
      var dict: [String: Any] = [:]
      for (k, v) in live { dict[k] = v as Any }
      self?.sendEvent("onLifeBandLive", dict)
    }
    mgr.onMeasurementStatus = { [weak self] status, activeType in
      self?.sendEvent("onLifeBandMeasurement", [
        "status": status as Any,
        "activeType": activeType as Any,
      ])
    }
    mgr.onHistoryStatus = { [weak self] syncing, message in
      self?.sendEvent("onLifeBandHistoryStatus", ["syncing": syncing, "message": message])
    }
    return mgr
  }()

  public func definition() -> ModuleDefinition {
    Name("PulseBt")

    Events(
      "onLifeBandFound",
      "onLifeBandScanState",
      "onLifeBandState",
      "onLifeBandLive",
      "onLifeBandMeasurement",
      "onLifeBandHistoryStatus",
      "onLifeBandBackgroundSync"
    )

    Function("bondedDevices") { () -> [[String: String?]] in
      []
    }

    Function("openApp") { (_: String) -> Bool in
      false
    }

    Function("lifeBandScan") { () -> Bool in
      self.manager.startScan()
    }

    Function("lifeBandStopScan") {
      self.manager.stopScan()
    }

    Function("lifeBandConnect") { (address: String, name: String?) in
      self.manager.connect(address: address, name: name)
    }

    Function("lifeBandDisconnect") {
      self.manager.disconnect()
    }

    Function("lifeBandState") { () -> [String: Any?] in
      self.manager.currentState()
    }

    Function("lifeBandStartLive") {
      self.manager.startLive()
    }

    Function("lifeBandStopLive") {
      self.manager.stopLive()
    }

    Function("lifeBandPollSteps") {
      self.manager.pollStepsNow()
    }

    Function("lifeBandSilenceReminders") {
      self.manager.silenceReminders()
    }

    Function("lifeBandSetVibrationConfig") { (
      masterEnabled: Bool,
      sedentaryEnabled: Bool,
      sedentaryIntervalMin: Int,
      sedentaryStartHour: Int,
      sedentaryEndHour: Int,
      antiLoseEnabled: Bool,
      hrAlarmEnabled: Bool,
      hrAlarmBpm: Int
    ) in
      self.manager.setVibrationConfig(
        masterEnabled: masterEnabled,
        sedentaryEnabled: sedentaryEnabled,
        sedentaryIntervalMin: sedentaryIntervalMin,
        sedentaryStartHour: sedentaryStartHour,
        sedentaryEndHour: sedentaryEndHour,
        antiLoseEnabled: antiLoseEnabled,
        hrAlarmEnabled: hrAlarmEnabled,
        hrAlarmBpm: hrAlarmBpm
      )
    }

    Function("lifeBandFindBand") { (enable: Bool, count: Int) in
      self.manager.findBand(enable: enable, count: count)
    }

    Function("lifeBandSetAlarm") { (enable: Bool, hour: Int, min: Int) in
      self.manager.setAlarm(enable: enable, hour: hour, min: min)
    }

    Function("lifeBandSetDnd") { (enable: Bool, startHour: Int, startMin: Int, endHour: Int, endMin: Int) in
      self.manager.setDoNotDisturb(
        enable: enable,
        startHour: startHour,
        startMin: startMin,
        endHour: endHour,
        endMin: endMin
      )
    }

    Function("lifeBandSetStepGoal") { (steps: Int) in
      self.manager.setStepGoal(steps: steps)
    }

    Function("lifeBandMeasure") { (type: String) in
      self.manager.startMeasurement(type)
    }

    Function("lifeBandStopMeasure") {
      self.manager.stopMeasurement()
    }

    AsyncFunction("lifeBandSyncHistory") { (promise: Promise) in
      self.manager.syncHistory { result in
        switch result {
        case .success(let payload):
          promise.resolve(payload)
        case .failure(let error):
          promise.reject("ERR_SYNC", error.localizedDescription)
        }
      }
    }
  }
}
