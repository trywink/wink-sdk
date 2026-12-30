import Foundation

extension URLSessionConfiguration {
    /// Puts Wink's own words in place of the ones the system adds to each request: the app's name and build, and the user's languages.
    func sayNothingOfTheApp() {
        httpAdditionalHeaders = ["User-Agent": "Wink", "Accept-Language": "en"]
    }
}
