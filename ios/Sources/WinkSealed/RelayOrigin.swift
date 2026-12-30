import Foundation

#if canImport(Musl)
import Musl
#elseif canImport(Glibc)
import Glibc
#else
import Darwin
#endif

/// The address of Wink Cloud in its one form, which is what a session signs
/// (docs/SEALED-FORMAT.md#the-address-that-is-signed).
///
/// It is what a browser gives as the origin of the same address. An address with an odd spelling is refused, never corrected.
public enum RelayOrigin {
    /// Returns the one form of an address, or nil when it is not one that a device uses.
    ///
    /// Only a debug build takes plain `http` in the local network.
    public static func canonical(_ address: String) -> String? {
        #if DEBUG
        canonical(address, development: true)
        #else
        canonical(address, development: false)
        #endif
    }

    #if os(macOS) || os(Linux)
    /// Returns the one form of the address that a computer is configured with, or nil when it is not one that it uses.
    public static func host(_ address: String) -> String? {
        canonical(address, development: true)
    }

    /// Whether the computer has to warn, when it starts, that its token travels in clear over the local network.
    public static func requiresHostWarning(_ address: String) -> Bool {
        host(address) != nil && canonical(address, development: false) == nil
    }
    #endif

    static func canonical(_ address: String, development: Bool) -> String? {
        guard let parts = AddressParts(address), let host = Host(parts) else { return nil }

        let mayTravelInClear = host.isThisMachine || (development && host.isInLocalNetwork)
        guard parts.scheme == "https" || mayTravelInClear else { return nil }

        let origin = parts.scheme + "://" + host.name + parts.port
        let longest = 255
        return origin.utf8.count <= longest ? origin : nil
    }
}

// MARK: - Parts of an address

/// An address cut into its parts, with the host as it was written.
private struct AddressParts {
    let scheme: String
    let host: Substring
    /// The colon and the port, or nothing when it is the usual one of the scheme.
    let port: String
    let components: URLComponents

    init?(_ address: String) {
        let hasForbiddenCharacter = address.utf8.contains { $0 <= UInt8(ascii: " ") || $0 == 127 || $0 == UInt8(ascii: "\\") }
        guard !hasForbiddenCharacter, let separator = address.range(of: "://"),
            let components = URLComponents(string: address), components.user == nil, components.password == nil
        else {
            return nil
        }

        let scheme = address[..<separator.lowerBound].lowercased()
        guard scheme == "https" || scheme == "http" else { return nil }

        let authority = address[separator.upperBound...].prefix { !"/?#".contains($0) }
        let host: Substring
        if authority.first == "[", let end = authority.firstIndex(of: "]") {
            host = authority[...end]
        } else {
            host = authority.prefix { $0 != ":" }
        }
        let suffix = authority.dropFirst(host.count)
        guard let port = Self.port(in: suffix, scheme: scheme, components: components) else { return nil }

        self.scheme = scheme
        self.host = host
        self.port = port
        self.components = components
    }

    private static func port(in suffix: Substring, scheme: String, components: URLComponents) -> String? {
        guard !suffix.isEmpty else { return "" }

        let digits = suffix.dropFirst()
        guard suffix.first == ":", digits.utf8.allSatisfy(\.isDigit), let port = UInt16(digits), components.port == Int(port)
        else {
            return nil
        }
        let usualPort = scheme == "https" ? 443 : 80
        return port == usualPort ? "" : ":\(port)"
    }
}

// MARK: - Host

/// A host in its one form, and where it is.
private struct Host {
    let name: String
    let isThisMachine: Bool
    let isInLocalNetwork: Bool
}

extension Host {
    init?(_ parts: AddressParts) {
        if parts.host.first == "[" {
            self.init(ipv6: parts.host.dropFirst().dropLast())
        } else {
            self.init(named: parts.host, encoded: parts.components.encodedHost)
        }
    }

    /// Reads a name, or an IPv4 address when its last label is a number.
    ///
    /// - Parameters:
    ///   - text: The host as it was written.
    ///   - encoded: The host as Foundation gives it, with what is outside ASCII in its `xn--` form.
    private init?(named text: Substring, encoded: String?) {
        let hasOnlyNameCharacters = text.utf8.allSatisfy { !$0.isASCII || $0.isLetter || $0.isDigit || "-._".utf8.contains($0) }
        guard !text.isEmpty, text.last != ".", hasOnlyNameCharacters,
            let encoded = encoded?.lowercased(), encoded.utf8.allSatisfy(\.isASCII)
        else {
            return nil
        }

        let labels = text.lowercased().components(separatedBy: ".")
        let encodedLabels = encoded.components(separatedBy: ".")
        let isEncodedByLabels = labels.elementsEqual(encodedLabels) { label, encodedLabel in
            label.utf8.allSatisfy(\.isASCII) ? label == encodedLabel : encodedLabel.hasPrefix("xn--")
        }
        guard isEncodedByLabels, let lastLabel = labels.last else { return nil }

        if Self.isNumber(lastLabel) {
            self.init(ipv4: labels)
        } else {
            self.init(name: encoded, isThisMachine: encoded == "localhost", isInLocalNetwork: encoded.hasSuffix(".local"))
        }
    }

    private static func isNumber(_ label: String) -> Bool {
        let isHexadecimal = label.hasPrefix("0x") && label.utf8.dropFirst(2).allSatisfy(\.isHexadecimalDigit)
        return isHexadecimal || label.utf8.allSatisfy(\.isDigit)
    }

    /// Reads four decimal numbers from 0 to 255, without leading zeros.
    private init?(ipv4 labels: [String]) {
        let numbers = labels.compactMap { UInt8($0) }
        guard numbers.count == 4, numbers.map(String.init) == labels else { return nil }

        let isPrivate =
            numbers[0] == 10
            || (numbers[0] == 172 && (16...31).contains(numbers[1]))
            || numbers.starts(with: [192, 168])
        let isLinkLocal = numbers.starts(with: [169, 254])
        self.init(
            name: labels.joined(separator: "."),
            isThisMachine: numbers[0] == 127,
            isInLocalNetwork: isPrivate || isLinkLocal
        )
    }

    /// Reads an IPv6 address, written with hexadecimal digits and colons only, that does not stand for an IPv4 one.
    private init?(ipv6 text: Substring) {
        let hasOnlyItsCharacters = text.utf8.allSatisfy { $0 == UInt8(ascii: ":") || $0.isHexadecimalDigit }
        let hasShortGroups = text.split(separator: ":").allSatisfy { $0.count <= 4 }
        var address = in6_addr()
        guard hasOnlyItsCharacters, hasShortGroups, inet_pton(AF_INET6, String(text), &address) == 1 else { return nil }

        let bytes = withUnsafeBytes(of: address) { Array($0) }
        let isIPv4Mapped = bytes.prefix(10).allSatisfy { $0 == 0 } && bytes[10] == 0xff && bytes[11] == 0xff
        guard !isIPv4Mapped else { return nil }

        let name = Self.shortestForm(ofIPv6: bytes)
        let isUniqueLocal = bytes[0] & 0xfe == 0xfc
        self.init(name: "[" + name + "]", isThisMachine: name == "::1", isInLocalNetwork: isUniqueLocal)
    }

    /// Writes an IPv6 address with `::` in the place of its longest run of two or more zero groups, the first if there are two.
    private static func shortestForm(ofIPv6 bytes: [UInt8]) -> String {
        let groups = stride(from: 0, to: bytes.count, by: 2).map { Int(bytes[$0]) << 8 | Int(bytes[$0 + 1]) }
        var longestRun = 0..<0
        var runStart = 0
        for (index, group) in groups.enumerated() {
            let run = runStart..<(index + 1)
            if group != 0 {
                runStart = index + 1
            } else if run.count > longestRun.count {
                longestRun = run
            }
        }

        let texts = groups.map { String($0, radix: 16) }
        guard longestRun.count >= 2 else { return texts.joined(separator: ":") }
        let before = texts[..<longestRun.lowerBound].joined(separator: ":")
        let after = texts[longestRun.upperBound...].joined(separator: ":")
        return before + "::" + after
    }
}

// MARK: - Characters

extension UInt8 {
    fileprivate var isASCII: Bool { self < 128 }
    fileprivate var isDigit: Bool { (UInt8(ascii: "0")...UInt8(ascii: "9")).contains(self) }
    fileprivate var isLetter: Bool { (UInt8(ascii: "a")...UInt8(ascii: "z")).contains(lowercased) }
    fileprivate var isHexadecimalDigit: Bool { isDigit || (UInt8(ascii: "a")...UInt8(ascii: "f")).contains(lowercased) }

    /// The same letter in lower case.
    private var lowercased: UInt8 { self | 0x20 }
}
