import Foundation

/// A request to Wink Cloud, in the channel of the device that makes it.
struct RelayRequest {
    enum Method: String {
        case get = "GET"
        case post = "POST"
        case put = "PUT"
        case delete = "DELETE"
    }

    enum Body {
        /// A sealed document.
        case sealed(Data)
        case json(Data)
    }

    /// The path after the channel, with its query.
    let path: String
    let method: Method
    let body: Body?

    init(_ path: String, _ method: Method = .get, _ body: Body? = nil) {
        self.path = path
        self.method = method
        self.body = body
    }

    /// Makes the request of the system.
    ///
    /// - Parameters:
    ///   - base: The address of the channel.
    ///   - token: The token of the session, for all but opening it.
    /// - Returns: The request, or nil when its address is not one.
    func urlRequest(base: String, token: String?) -> URLRequest? {
        guard let url = URL(string: base + path) else { return nil }
        var request = URLRequest(url: url)
        request.httpMethod = method.rawValue
        if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
        switch body {
        case .sealed(let data):
            request.httpBody = data
            request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        case .json(let data):
            request.httpBody = data
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        case nil:
            break
        }
        return request
    }
}

extension RelayRequest.Body {
    /// A document with only these fields.
    static func fields(_ fields: some Encodable) throws -> Self {
        .json(try JSONEncoder().encode(fields))
    }
}
