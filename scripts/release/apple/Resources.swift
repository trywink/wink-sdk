import Foundation

private final class WinkResourceAnchor: NSObject {}
extension Bundle {
    static let module = Bundle(for: WinkResourceAnchor.self)
}
