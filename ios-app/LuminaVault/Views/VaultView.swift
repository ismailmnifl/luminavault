import SwiftUI
import LocalAuthentication

struct VaultView: View {
    let pcOnline: Bool
    @Binding var vaultToken: String?

    @ObservedObject var config = AppConfig.shared
    @State private var status = VaultStatus(hasPin: true, unlocked: false, privateCount: 0, pendingReviewCount: 0)
    @State private var pinInput = ""
    @State private var confirmPinInput = ""
    @State private var pinError: String? = nil

    @State private var items: [MediaItem] = []
    @State private var isLoading = false
    @State private var lightboxItem: MediaItem? = nil

    var body: some View {
        NavigationStack {
            Group {
                if !pcOnline {
                    VStack(spacing: 12) {
                        Spacer()
                        Image(systemName: "wifi.slash")
                            .font(.system(size: 38))
                            .foregroundStyle(Color.lvMuted)
                        Text("PC is Offline")
                            .font(.headline)
                            .foregroundStyle(Color.lvText)
                        Text("Connect Tailscale to unlock your Private Vault.")
                            .font(.caption)
                            .foregroundStyle(Color.lvMuted)
                        Spacer()
                    }
                } else if let token = vaultToken {
                    unlockedContent(token: token)
                } else {
                    lockedView
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.lvBg.ignoresSafeArea())
            .navigationTitle("Private Vault")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if vaultToken != nil {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button {
                            Task { await lockNow() }
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "lock.fill")
                                Text("Lock")
                            }
                            .font(.caption.weight(.bold))
                            .foregroundStyle(Color.lvRose)
                        }
                    }
                }
            }
            .fullScreenCover(item: $lightboxItem) { item in
                let isPending = item.vaultReviewStatus == "pending"
                let group = items.filter { ($0.vaultReviewStatus == "pending") == isPending }
                MediaLightboxView(
                    items: group.isEmpty ? [item] : group,
                    initialItem: item,
                    vaultToken: vaultToken,
                    onDeleted: { deletedId in
                        items.removeAll { $0.id == deletedId }
                    },
                    onVaultReviewed: { mediaId, decision in
                        if let tok = vaultToken {
                            Task { await review(mediaId, decision: decision, token: tok) }
                        }
                    }
                )
            }
            .task {
                await refreshStatus()
                if vaultToken == nil && pcOnline && status.hasPin && config.vaultPin != nil {
                    await unlockWithFaceID()
                }
            }
        }
    }

    private var lockedView: some View {
        ScrollView {
            VStack(spacing: 22) {
                Image(systemName: status.hasPin ? "lock.shield.fill" : "key.fill")
                    .font(.system(size: 46))
                    .foregroundStyle(Color.lvIndigo)
                    .padding(20)
                    .background(Color.lvIndigo.opacity(0.15))
                    .overlay(RoundedRectangle(cornerRadius: 24).stroke(Color.lvIndigo.opacity(0.3), lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 24))
                    .padding(.top, 24)

                VStack(spacing: 4) {
                    Text(status.hasPin ? "Private Vault Locked" : "Create Vault PIN")
                        .font(.title3.weight(.bold))
                        .foregroundStyle(Color.lvText)
                    Text(status.hasPin ? "\(status.privateCount) protected items on PC" : "Set a 4–8 digit PIN to protect private media")
                        .font(.caption)
                        .foregroundStyle(Color.lvMuted)
                }

                if !status.hasPin {
                    VStack(spacing: 12) {
                        SecureField("New PIN (4-8 digits)", text: $pinInput)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.center)
                            .foregroundStyle(Color.lvText)
                            .padding()
                            .background(Color.lvSurface)
                            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.lvBorder, lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 14))

                        SecureField("Confirm PIN", text: $confirmPinInput)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.center)
                            .foregroundStyle(Color.lvText)
                            .padding()
                            .background(Color.lvSurface)
                            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.lvBorder, lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 14))

                        if let err = pinError {
                            Text(err).font(.caption).foregroundStyle(Color.lvRose)
                        }

                        Button("Create PIN & Unlock") {
                            Task { await createPin() }
                        }
                        .font(.subheadline.weight(.bold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 14)
                        .background(Color.lvIndigo)
                        .foregroundStyle(.white)
                        .clipShape(RoundedRectangle(cornerRadius: 16))
                    }
                    .padding(.horizontal, 28)
                } else {
                    HStack(spacing: 12) {
                        ForEach(0..<max(4, pinInput.count), id: \.self) { idx in
                            Circle()
                                .fill(idx < pinInput.count ? Color.lvIndigo : Color.lvSurface)
                                .frame(width: 14, height: 14)
                        }
                    }
                    .padding(.vertical, 6)

                    if let err = pinError {
                        Text(err).font(.caption).foregroundStyle(Color.lvRose)
                    }

                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 14), count: 3), spacing: 14) {
                        ForEach(1...9, id: \.self) { num in
                            keypadButton("\(num)") { appendDigit("\(num)") }
                        }
                        keypadButton("Clear", isSmall: true) {
                            pinInput = ""
                            pinError = nil
                        }
                        keypadButton("0") { appendDigit("0") }
                        Button {
                            if !pinInput.isEmpty { pinInput.removeLast() }
                        } label: {
                            Image(systemName: "delete.left.fill")
                                .font(.title3)
                                .frame(maxWidth: .infinity, minHeight: 56)
                                .background(Color.lvCard)
                                .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.lvBorder, lineWidth: 1))
                                .foregroundStyle(Color.lvText)
                                .clipShape(RoundedRectangle(cornerRadius: 16))
                        }
                    }
                    .padding(.horizontal, 36)

                    HStack(spacing: 12) {
                        if config.vaultPin != nil {
                            Button {
                                Task { await unlockWithFaceID() }
                            } label: {
                                HStack(spacing: 6) {
                                    Image(systemName: "faceid")
                                    Text("Face ID")
                                }
                                .font(.subheadline.weight(.bold))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 14)
                                .background(Color.lvSurface)
                                .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.lvBorder, lineWidth: 1))
                                .foregroundStyle(Color.lvText)
                                .clipShape(RoundedRectangle(cornerRadius: 16))
                            }
                        }

                        Button {
                            Task { await unlockWithPin(pinInput) }
                        } label: {
                            Text("Unlock")
                                .font(.subheadline.weight(.bold))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 14)
                                .background(Color.lvIndigo)
                                .foregroundStyle(.white)
                                .clipShape(RoundedRectangle(cornerRadius: 16))
                        }
                        .disabled(pinInput.count < 4)
                    }
                    .padding(.horizontal, 36)
                }
            }
            .padding(.bottom, 30)
        }
    }

    private func keypadButton(_ label: String, isSmall: Bool = false, action: @escaping () -> Void) -> some View {
        Button {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            action()
        } label: {
            Text(label)
                .font(isSmall ? .caption.weight(.semibold) : .title2.weight(.semibold))
                .frame(maxWidth: .infinity, minHeight: 56)
                .background(Color.lvCard)
                .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.lvBorder, lineWidth: 1))
                .foregroundStyle(isSmall ? Color.lvMuted : Color.lvText)
                .clipShape(RoundedRectangle(cornerRadius: 16))
        }
    }

    private func unlockedContent(token: String) -> some View {
        let pending = items.filter { $0.vaultReviewStatus == "pending" }
        let confirmed = items.filter { $0.vaultReviewStatus != "pending" }

        return ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if !pending.isEmpty {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("AI FLAGGED REVIEW (\(pending.count))")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(Color.lvAmber)

                        LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 12) {
                            ForEach(pending) { item in
                                VStack(spacing: 8) {
                                    Rectangle()
                                        .fill(Color.lvSurface)
                                        .aspectRatio(1, contentMode: .fit)
                                        .overlay(
                                            AuthAsyncImage(pathOrURL: item.thumbUrl, vaultToken: token)
                                        )
                                        .clipped()
                                        .clipShape(RoundedRectangle(cornerRadius: 12))
                                        .overlay(alignment: .topTrailing) {
                                            if item.mediaType == "video" {
                                                Image(systemName: "play.circle.fill")
                                                    .font(.system(size: 16))
                                                    .foregroundStyle(.white)
                                                    .shadow(radius: 3)
                                                    .padding(6)
                                            }
                                        }
                                        .contentShape(Rectangle())
                                        .onTapGesture { lightboxItem = item }

                                    HStack(spacing: 6) {
                                        Button {
                                            Task { await review(item.id, decision: "confirm_private", token: token) }
                                        } label: {
                                            Text("Keep")
                                                .font(.caption2.weight(.bold))
                                                .frame(maxWidth: .infinity)
                                                .padding(.vertical, 7)
                                                .background(Color.lvRose)
                                                .foregroundStyle(.white)
                                                .clipShape(RoundedRectangle(cornerRadius: 8))
                                        }

                                        Button {
                                            Task { await review(item.id, decision: "mark_safe", token: token) }
                                        } label: {
                                            Text("Safe")
                                                .font(.caption2.weight(.bold))
                                                .frame(maxWidth: .infinity)
                                                .padding(.vertical, 7)
                                                .background(Color.lvEmerald)
                                                .foregroundStyle(.white)
                                                .clipShape(RoundedRectangle(cornerRadius: 8))
                                        }
                                    }
                                }
                                .padding(8)
                                .background(Color.lvCard)
                                .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.lvBorder, lineWidth: 1))
                                .clipShape(RoundedRectangle(cornerRadius: 16))
                            }
                        }
                    }
                    .padding(14)
                    .background(Color.lvAmber.opacity(0.08))
                    .overlay(RoundedRectangle(cornerRadius: 20).stroke(Color.lvAmber.opacity(0.25), lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 20))
                }

                if isLoading && items.isEmpty {
                    ProgressView("Loading vault...")
                        .frame(maxWidth: .infinity)
                        .padding(.top, 50)
                } else if confirmed.isEmpty && pending.isEmpty {
                    Text("No private photos or videos yet.")
                        .font(.caption)
                        .foregroundStyle(Color.lvMuted)
                        .frame(maxWidth: .infinity)
                        .padding(40)
                        .background(Color.lvCard)
                        .overlay(RoundedRectangle(cornerRadius: 20).stroke(Color.lvBorder, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 20))
                } else if !confirmed.isEmpty {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 3), spacing: 4) {
                        ForEach(confirmed) { item in
                            Rectangle()
                                .fill(Color.lvSurface)
                                .aspectRatio(1, contentMode: .fit)
                                .overlay(
                                    AuthAsyncImage(pathOrURL: item.thumbUrl, vaultToken: token)
                                )
                                .clipped()
                                .clipShape(RoundedRectangle(cornerRadius: 6))
                                .overlay(alignment: .topTrailing) {
                                    if item.mediaType == "video" {
                                        Image(systemName: "play.circle.fill")
                                            .font(.system(size: 15))
                                            .foregroundStyle(.white)
                                            .shadow(radius: 3)
                                            .padding(5)
                                    }
                                }
                                .contentShape(Rectangle())
                                .onTapGesture { lightboxItem = item }
                        }
                    }
                }
            }
            .padding(14)
        }
        .refreshable {
            await loadVaultItems(token: token)
        }
        .task(id: token) {
            await loadVaultItems(token: token)
        }
    }

    private func appendDigit(_ d: String) {
        pinError = nil
        if pinInput.count < 8 {
            pinInput.append(d)
        }
    }

    private func refreshStatus() async {
        guard pcOnline else { return }
        if let st = try? await APIClient.shared.vaultStatus(token: vaultToken) {
            status = st
            if !st.unlocked { vaultToken = nil }
        }
    }

    private func createPin() async {
        guard pinInput.count >= 4, pinInput == confirmPinInput else {
            pinError = "PINs must be 4-8 digits and match."
            return
        }
        do {
            try await APIClient.shared.setVaultPin(newPin: pinInput)
            let res = try await APIClient.shared.unlockVault(pin: pinInput)
            config.vaultPin = pinInput
            vaultToken = res.token
            pinInput = ""
            confirmPinInput = ""
        } catch {
            pinError = error.localizedDescription
        }
    }

    private func unlockWithPin(_ pin: String) async {
        do {
            let res = try await APIClient.shared.unlockVault(pin: pin)
            config.vaultPin = pin
            vaultToken = res.token
            pinInput = ""
            pinError = nil
        } catch {
            pinError = "Incorrect PIN"
            pinInput = ""
        }
    }

    private func unlockWithFaceID() async {
        guard let savedPin = config.vaultPin, !savedPin.isEmpty else { return }
        let context = LAContext()
        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) else {
            return
        }
        do {
            let ok = try await context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: "Unlock LuminaVault Private Vault")
            if ok {
                await unlockWithPin(savedPin)
            }
        } catch {
            // User cancelled Face ID; can still enter PIN
        }
    }

    private func lockNow() async {
        try? await APIClient.shared.lockVault(token: vaultToken)
        vaultToken = nil
        items = []
        await refreshStatus()
    }

    private func loadVaultItems(token: String) async {
        isLoading = true
        if let res = try? await APIClient.shared.listVaultItems(token: token) {
            items = res.items
        } else {
            vaultToken = nil
        }
        isLoading = false
    }

    private func review(_ mediaId: Int, decision: String, token: String) async {
        try? await APIClient.shared.reviewVaultItem(id: mediaId, decision: decision, token: token)
        await loadVaultItems(token: token)
        await refreshStatus()
    }
}