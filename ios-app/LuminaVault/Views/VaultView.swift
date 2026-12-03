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
                            .foregroundStyle(.secondary)
                        Text("PC is Offline")
                            .font(.headline)
                        Text("Connect Tailscale to unlock your Private Vault.")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Spacer()
                    }
                } else if let token = vaultToken {
                    unlockedContent(token: token)
                } else {
                    lockedView
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.black.ignoresSafeArea())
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
                            .foregroundStyle(.red)
                        }
                    }
                }
            }
            .fullScreenCover(item: $lightboxItem) { item in
                let confirmed = items.filter { $0.vaultReviewStatus != "pending" }
                MediaLightboxView(
                    items: confirmed.isEmpty ? items : confirmed,
                    initialItem: item,
                    vaultToken: vaultToken,
                    onDeleted: { deletedId in
                        items.removeAll { $0.id == deletedId }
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
                    .foregroundStyle(.indigo)
                    .padding(20)
                    .background(Color.indigo.opacity(0.15))
                    .clipShape(RoundedRectangle(cornerRadius: 24))
                    .padding(.top, 24)

                VStack(spacing: 4) {
                    Text(status.hasPin ? "Private Vault Locked" : "Create Vault PIN")
                        .font(.title3.weight(.bold))
                        .foregroundStyle(.white)
                    Text(status.hasPin ? "\(status.privateCount) protected items on PC" : "Set a 4–8 digit PIN to protect private media")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                if !status.hasPin {
                    VStack(spacing: 12) {
                        SecureField("New PIN (4-8 digits)", text: $pinInput)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.center)
                            .padding()
                            .background(Color(white: 0.1))
                            .clipShape(RoundedRectangle(cornerRadius: 14))

                        SecureField("Confirm PIN", text: $confirmPinInput)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.center)
                            .padding()
                            .background(Color(white: 0.1))
                            .clipShape(RoundedRectangle(cornerRadius: 14))

                        if let err = pinError {
                            Text(err).font(.caption).foregroundStyle(.red)
                        }

                        Button("Create PIN & Unlock") {
                            Task { await createPin() }
                        }
                        .font(.subheadline.weight(.bold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 14)
                        .background(Color.indigo)
                        .foregroundStyle(.white)
                        .clipShape(RoundedRectangle(cornerRadius: 16))
                    }
                    .padding(.horizontal, 28)
                } else {
                    // PIN Dots
                    HStack(spacing: 12) {
                        ForEach(0..<max(4, pinInput.count), id: \.self) { idx in
                            Circle()
                                .fill(idx < pinInput.count ? Color.indigo : Color.white.opacity(0.15))
                                .frame(width: 14, height: 14)
                        }
                    }
                    .padding(.vertical, 6)

                    if let err = pinError {
                        Text(err).font(.caption).foregroundStyle(.red)
                    }

                    // Native Keypad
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
                                .background(Color(white: 0.1))
                                .foregroundStyle(.white)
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
                                .background(Color.white.opacity(0.1))
                                .foregroundStyle(.white)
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
                                .background(Color.indigo)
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
                .background(Color(white: 0.1))
                .foregroundStyle(isSmall ? Color.secondary : Color.white)
                .clipShape(RoundedRectangle(cornerRadius: 16))
        }
    }

    private func unlockedContent(token: String) -> some View {
        let pending = items.filter { $0.vaultReviewStatus == "pending" }
        let confirmed = items.filter { $0.vaultReviewStatus != "pending" }

        return ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if !pending.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("AI FLAGGED REVIEW (\(pending.count))")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(.orange)

                        LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                            ForEach(pending) { item in
                                VStack(spacing: 6) {
                                    AuthAsyncImage(pathOrURL: item.thumbUrl, vaultToken: token)
                                        .aspectRatio(1, contentMode: .fill)
                                        .clipShape(RoundedRectangle(cornerRadius: 14))
                                        .onTapGesture { lightboxItem = item }

                                    HStack(spacing: 6) {
                                        Button("Hide") {
                                            Task { await review(item.id, decision: "confirm_private", token: token) }
                                        }
                                        .font(.caption2.weight(.bold))
                                        .frame(maxWidth: .infinity)
                                        .padding(.vertical, 6)
                                        .background(Color.red)
                                        .foregroundStyle(.white)
                                        .clipShape(RoundedRectangle(cornerRadius: 8))

                                        Button("Safe") {
                                            Task { await review(item.id, decision: "mark_safe", token: token) }
                                        }
                                        .font(.caption2.weight(.bold))
                                        .frame(maxWidth: .infinity)
                                        .padding(.vertical, 6)
                                        .background(Color.green)
                                        .foregroundStyle(.white)
                                        .clipShape(RoundedRectangle(cornerRadius: 8))
                                    }
                                }
                            }
                        }
                    }
                    .padding(14)
                    .background(Color.orange.opacity(0.08))
                    .clipShape(RoundedRectangle(cornerRadius: 20))
                }

                if isLoading && items.isEmpty {
                    ProgressView("Loading vault...")
                        .frame(maxWidth: .infinity)
                        .padding(.top, 50)
                } else if confirmed.isEmpty {
                    Text("No private photos or videos yet.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity)
                        .padding(40)
                } else {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 3), count: 3), spacing: 3) {
                        ForEach(confirmed) { item in
                            GeometryReader { geo in
                                AuthAsyncImage(pathOrURL: item.thumbUrl, vaultToken: token)
                                    .frame(width: geo.size.width, height: geo.size.width)
                                    .clipped()
                            }
                            .aspectRatio(1, contentMode: .fit)
                            .onTapGesture { lightboxItem = item }
                        }
                    }
                }
            }
            .padding(12)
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