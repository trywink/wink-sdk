import Foundation

/// What the person asks for: a task, or something that follows one.
public struct Instruction: Codable, Sendable, Equatable, Identifiable {
    /// What an instruction is.
    public enum Kind: String, Codable, Sendable {
        /// A new task.
        case instruction
        /// A change to the task in ``Instruction/refersTo``, which the computer already has.
        case correction
        /// A request to stop the task in ``Instruction/refersTo``.
        case cancellation
        /// A message in the conversation of the task in ``Instruction/thread``.
        case message
    }

    /// The version of the document, ``WinkProtocol/version``.
    public var `protocol`: String
    /// Its identifier, as ``WinkProtocol/makeID(at:)`` makes it.
    public var id: String
    /// When it was written.
    public var createdAt: Date
    /// What it is, or nil for a new task (see ``effectiveKind``).
    public var kind: Kind?
    /// The task that a correction or a cancellation is about.
    public var refersTo: String?
    /// What the person wrote, which may be empty when an attachment says it all.
    public var text: String
    /// The files that come with it.
    public var attachments: [Attachment]?
    /// The app it was sent from.
    public var app: App?
    /// The device it was sent from.
    public var device: Device?
    /// What the app or the page adds for the agent, such as the screen on show, which Wink carries untouched.
    public var metadata: [String: String]?
    /// What the computer adds to its own copy from its configuration, such as where the project is.
    public var context: [String: String]?
    /// The screen or the viewport it was sent from.
    public var view: View?
    /// What its recording shows, when it has one.
    public var recording: Recording?
    /// The failed task that this one repeats.
    public var retryOf: String?
    /// The task whose reply this one answers.
    public var inReplyTo: String?
    /// The task that started the conversation a message belongs to.
    public var thread: String?
    /// The question that a message answers: the identifier of a ``ThreadEntry``.
    public var answers: String?
    /// Which option of that question the person tapped, from 0.
    public var option: Int?
    /// Who sent it from outside the app, for example from a terminal, or nil when the person sent it from the app.
    public var from: String?

    /// Creates an instruction, new and from now unless told otherwise.
    public init(
        id: String = WinkProtocol.makeID(),
        createdAt: Date = Date(),
        kind: Kind? = nil,
        refersTo: String? = nil,
        text: String,
        attachments: [Attachment]? = nil,
        app: App? = nil,
        device: Device? = nil,
        metadata: [String: String]? = nil,
        context: [String: String]? = nil,
        view: View? = nil,
        recording: Recording? = nil,
        retryOf: String? = nil,
        inReplyTo: String? = nil,
        thread: String? = nil,
        answers: String? = nil,
        option: Int? = nil,
        from: String? = nil
    ) {
        self.protocol = WinkProtocol.version
        self.id = id
        self.createdAt = createdAt
        self.kind = kind
        self.refersTo = refersTo
        self.text = text
        self.attachments = attachments
        self.app = app
        self.device = device
        self.metadata = metadata
        self.context = context
        self.view = view
        self.recording = recording
        self.retryOf = retryOf
        self.inReplyTo = inReplyTo
        self.thread = thread
        self.answers = answers
        self.option = option
        self.from = from
    }

    /// What it is: a new task when ``kind`` does not say.
    public var effectiveKind: Kind { kind ?? .instruction }
}

// MARK: - Where it comes from

extension Instruction {
    /// The app that an instruction was sent from.
    public struct App: Codable, Sendable, Equatable {
        /// Its bundle identifier, or `web:<host>` for a page.
        public var bundleId: String?
        /// Its name.
        public var name: String?
        /// Its version, or `web` for a page.
        public var version: String?
        /// Its build number.
        public var build: String?

        /// Creates the description of an app.
        public init(bundleId: String? = nil, name: String? = nil, version: String? = nil, build: String? = nil) {
            self.bundleId = bundleId
            self.name = name
            self.version = version
            self.build = build
        }
    }

    /// The device that an instruction was sent from.
    public struct Device: Codable, Sendable, Equatable {
        /// Its model identifier, such as `iPhone18,1`, or `web` for a browser.
        public var model: String?
        /// Its system and version.
        public var system: String?
        /// Its language and region.
        public var locale: String?

        /// Creates the description of a device.
        public init(model: String? = nil, system: String? = nil, locale: String? = nil) {
            self.model = model
            self.system = system
            self.locale = locale
        }
    }

    /// The screen or the viewport that a capture or a recording shows, in points (CSS pixels on the web).
    public struct View: Codable, Sendable, Equatable {
        /// Its width.
        public var width: Double
        /// Its height.
        public var height: Double
        /// How many pixels a point has.
        public var scale: Double?
        /// How far the page is scrolled to the right.
        public var scrollX: Double?
        /// How far the page is scrolled down.
        public var scrollY: Double?
        /// Whether it is `light` or `dark`.
        public var colorScheme: String?
        /// The address of the page.
        public var url: String?
        /// The area that the person marked, or nil for all of it.
        public var zone: Recording.Zone?

        /// Creates the description of a view.
        public init(
            width: Double,
            height: Double,
            scale: Double? = nil,
            scrollX: Double? = nil,
            scrollY: Double? = nil,
            colorScheme: String? = nil,
            url: String? = nil,
            zone: Recording.Zone? = nil
        ) {
            self.width = width
            self.height = height
            self.scale = scale
            self.scrollX = scrollX
            self.scrollY = scrollY
            self.colorScheme = colorScheme
            self.url = url
            self.zone = zone
        }

        /// Reads a view.
        ///
        /// An area that cannot be read is left out, and the task comes with the whole view.
        public init(from decoder: any Decoder) throws {
            let values = try decoder.container(keyedBy: CodingKeys.self)
            width = try values.decode(Double.self, forKey: .width)
            height = try values.decode(Double.self, forKey: .height)
            scale = try values.decodeIfPresent(Double.self, forKey: .scale)
            scrollX = try values.decodeIfPresent(Double.self, forKey: .scrollX)
            scrollY = try values.decodeIfPresent(Double.self, forKey: .scrollY)
            colorScheme = try values.decodeIfPresent(String.self, forKey: .colorScheme)
            url = try values.decodeIfPresent(String.self, forKey: .url)
            zone = try? values.decodeIfPresent(Recording.Zone.self, forKey: .zone)
        }
    }

    /// What a recording shows.
    public struct Recording: Codable, Sendable, Equatable {
        /// An area of a view, in its points, from the top left.
        public struct Zone: Codable, Sendable, Equatable {
            /// Its left edge.
            public var x: Double
            /// Its top edge.
            public var y: Double
            /// Its width.
            public var width: Double
            /// Its height.
            public var height: Double

            /// Creates an area.
            public init(x: Double, y: Double, width: Double, height: Double) {
                self.x = x
                self.y = y
                self.width = width
                self.height = height
            }
        }

        /// What was recorded: `screen` for a screen, `page` for a web page.
        public var kind: String
        /// The area that the person marked, or nil for all of it.
        public var zone: Zone?
        /// How long it lasts, in seconds.
        public var duration: Double?

        /// Creates the description of a recording.
        public init(kind: String, zone: Zone? = nil, duration: Double? = nil) {
            self.kind = kind
            self.zone = zone
            self.duration = duration
        }
    }
}
