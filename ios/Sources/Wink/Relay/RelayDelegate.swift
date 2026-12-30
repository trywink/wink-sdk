import Foundation

/// Checks what a session does by itself: no request is redirected, and a socket speaks Wink's protocol or closes.
final class RelayDelegate: NSObject, URLSessionWebSocketDelegate {
    /// The name of the protocol of the socket.
    static let webSocketProtocol = "wink.v2"

    private let didOpen: @Sendable (URLSessionWebSocketTask) -> Void

    init(didOpen: @escaping @Sendable (URLSessionWebSocketTask) -> Void = { _ in }) {
        self.didOpen = didOpen
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol name: String?) {
        guard name == Self.webSocketProtocol else {
            webSocketTask.cancel(with: .protocolError, reason: nil)
            return
        }
        didOpen(webSocketTask)
    }

    func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didCloseWith closeCode: URLSessionWebSocketTask.CloseCode,
        reason: Data?
    ) {}

    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping @Sendable (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }
}
