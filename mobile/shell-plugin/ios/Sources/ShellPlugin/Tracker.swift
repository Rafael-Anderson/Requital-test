import CoreLocation
import Foundation

/// Tells the shop where the rider is while a picked up delivery is under way, also with
/// the phone in a pocket. The phone shows it the whole time. It ends when the page says the
/// delivery is over, when the person signs out, or when the server says so. Only the newest
/// place is ever sent; nothing is kept on the phone.
@MainActor
final class Tracker: NSObject, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private var url: URL?
    private var key = ""
    private var every: TimeInterval = 20
    private var lastTry = Date.distantPast
    private var answered = Date()
    private var asking: [() -> Void] = []
    private(set) var running = false

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
        manager.distanceFilter = 10
        manager.pausesLocationUpdatesAutomatically = false
    }

    var permission: String {
        switch manager.authorizationStatus {
        case .notDetermined: return "ask"
        case .authorizedAlways, .authorizedWhenInUse: return "on"
        default: return "blocked"
        }
    }

    func ask(_ done: @escaping () -> Void) {
        guard permission == "ask" else { return done() }
        asking.append(done)
        manager.requestWhenInUseAuthorization()
    }

    func start(url: URL, key: String, every: TimeInterval) {
        self.url = url
        self.key = key
        self.every = max(5, every)
        answered = Date()
        lastTry = .distantPast
        running = true
        // While in use is enough: iOS shows its blue location mark until it ends.
        manager.allowsBackgroundLocationUpdates = true
        manager.showsBackgroundLocationIndicator = true
        manager.startUpdatingLocation()
    }

    func stop() {
        running = false
        key = ""
        manager.stopUpdatingLocation()
        manager.allowsBackgroundLocationUpdates = false
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor in
            guard self.permission != "ask" else { return }
            let all = self.asking
            self.asking = []
            all.forEach { $0() }
            if self.permission == "blocked" { self.stop() }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let last = locations.last else { return }
        Task { @MainActor in await self.send(last) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}

    private func send(_ place: CLLocation) async {
        guard running, let url, Date().timeIntervalSince(lastTry) >= every else { return }
        // Nobody has listened for two hours.
        if Date().timeIntervalSince(answered) > 2 * 60 * 60 { return stop() }
        lastTry = Date()
        var request = URLRequest(url: url, timeoutInterval: 10)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(key, forHTTPHeaderField: "X-Track-Key")
        request.httpBody = try? JSONSerialization.data(withJSONObject: [
            "lat": place.coordinate.latitude,
            "lng": place.coordinate.longitude,
            "accuracy": Int(min(100_000, max(0, place.horizontalAccuracy))),
            "agoSeconds": Int(max(0, -place.timestamp.timeIntervalSinceNow))
        ] as [String: Any])
        guard let (data, response) = try? await URLSession.shared.data(for: request), let http = response as? HTTPURLResponse else { return }
        if (200..<300).contains(http.statusCode) {
            answered = Date()
            let said = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            if said?["on"] as? Bool == false { stop() }
        } else if [400, 401, 403, 404].contains(http.statusCode) {
            stop()
        }
    }
}
