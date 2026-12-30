#if os(iOS)
import SwiftUI

/// A shape drawn from a path of `Icons.swift`.
struct VectorShape: Shape {
    /// The path, in absolute M, L, C and Z commands, as `scripts/icons.py` writes them.
    let commands: String
    /// The side of the square that the path is in.
    let box: Double

    func path(in rect: CGRect) -> Path {
        let scale = min(rect.width, rect.height) / box
        let half = box * scale / 2
        let position = CGAffineTransform(translationX: rect.midX - half, y: rect.midY - half)
        var reader = PathReader(commands)
        return reader.path().applying(CGAffineTransform(scaleX: scale, y: scale).concatenating(position))
    }
}

/// Reads a path, which is a list of letters, each with its numbers.
///
/// As in SVG, numbers without a letter repeat the last one, and after an M they are lines.
private struct PathReader {
    private let tokens: [Substring]
    private var index = 0

    init(_ commands: String) {
        tokens = commands.split { $0 == " " || $0 == "," || $0 == "\n" }
    }

    /// Returns the path, up to the first command that is not known or is not whole.
    mutating func path() -> Path {
        var path = Path()
        var command: Substring = "M"
        while index < tokens.count {
            if Double(tokens[index]) == nil {
                command = tokens[index]
                index += 1
            }
            guard add(command, to: &path) else { return path }
            if command == "M" { command = "L" }
        }
        return path
    }

    /// Adds a command to the path, with the numbers that come next, and returns whether it could.
    private mutating func add(_ command: Substring, to path: inout Path) -> Bool {
        switch command {
        case "M":
            guard let end = point() else { return false }
            path.move(to: end)
        case "L":
            guard let end = point() else { return false }
            path.addLine(to: end)
        case "C":
            guard let firstControl = point(), let secondControl = point(), let end = point() else { return false }
            path.addCurve(to: end, control1: firstControl, control2: secondControl)
        case "Z", "z":
            path.closeSubpath()
        default:
            return false
        }
        return true
    }

    private mutating func point() -> CGPoint? {
        guard let x = number(), let y = number() else { return nil }
        return CGPoint(x: x, y: y)
    }

    private mutating func number() -> Double? {
        guard index < tokens.count, let number = Double(tokens[index]) else { return nil }
        index += 1
        return number
    }
}
#endif
