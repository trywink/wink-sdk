#if os(iOS)
import SwiftUI

/// The names of the account and of this device, which can be changed here.
@available(iOS 26, *)
struct ConnectionAliases: View {
    private static let maximumLength = 48

    let cloud: String
    let identity: WinkConnectionStatus.Identity
    let saved: DeviceAliases?
    @State private var draft = ""
    @State private var isEditing = false
    /// The revision of the name when its edit began.
    @State private var revision = 0
    /// The change on its way.
    @State private var edit: DeviceAliases.Edit?
    @State private var problem: String?

    /// The transport of this device, while it is still the one.
    private var relay: RelayDevice? {
        guard Wink.connectionStatus(relay: cloud)?.identity == identity, let relay = Wink.courier.relay else { return nil }
        let isThisDevice = relay.diagnosticChannel == identity.channel && relay.diagnosticID == identity.device
        return isThisDevice && relay.diagnosticOrigin == cloud ? relay : nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let aliases = saved {
                if !aliases.account.alias.isEmpty {
                    LabeledContent(L("Account alias")) {
                        Text(verbatim: aliases.account.alias).multilineTextAlignment(.trailing)
                    }
                }
                deviceButton(aliases.device)
            }
            if let problem {
                Text(verbatim: problem)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.bottom, saved == nil ? 0 : 14)
        .task(id: edit) { await save() }
    }

    private func deviceButton(_ device: DeviceAliases.Entry) -> some View {
        Button {
            draft = device.alias
            revision = device.revision
            isEditing = true
        } label: {
            HStack {
                Text(L("Device alias")).foregroundStyle(Theme.text)
                Spacer()
                Text(verbatim: device.alias.isEmpty ? L("Add alias") : device.alias)
                    .multilineTextAlignment(.trailing)
                if edit == nil { Image(systemName: "pencil") } else { ProgressView() }
            }
        }
        .buttonStyle(.borderless)
        .disabled(edit != nil)
        .accessibilityIdentifier("wink.edit-device-alias")
        .alert(L("Device alias"), isPresented: $isEditing) {
            TextField(L("Device alias"), text: $draft)
            Button(L("Cancel"), role: .cancel) {}
            Button(L("Save")) { startSaving() }
        } message: {
            Text(L("Wink Cloud shares this name across linked apps. Use up to 48 characters or leave it blank to clear it."))
        }
    }
}

// MARK: - With Wink Cloud

@available(iOS 26, *)
extension ConnectionAliases {
    private func startSaving() {
        let alias = draft.precomposedStringWithCanonicalMapping.trimmingCharacters(in: .whitespacesAndNewlines)
        guard alias.unicodeScalars.count <= Self.maximumLength else {
            problem = L("Use up to 48 characters on one line.")
            return
        }
        problem = nil
        edit = DeviceAliases.Edit(device: identity.device, revision: revision, alias: alias)
    }

    private func save() async {
        guard let edit else { return }
        // Also when the pairing has just gone, so that the wait always ends.
        defer { if !Task.isCancelled { self.edit = nil } }
        guard let relay else { return }

        do {
            _ = try await Wink.courier.names(of: relay, saving: edit)
        } catch {
            guard !Task.isCancelled, self.relay === relay else { return }
            if (error as? RelayFailure)?.status == 409 { _ = try? await Wink.courier.names(of: relay) }
            problem = Self.words(for: error)
        }
    }

    private static func words(for error: any Error) -> String {
        switch (error as? RelayFailure)?.status {
        case 409: L("The alias changed. Check the latest name and try again.")
        case 400: L("Use up to 48 characters on one line.")
        default: L("Could not confirm the alias. Check your connection and try again.")
        }
    }
}
#endif
