import SwiftUI
import LocalAuthentication

struct VaultView: View {
    let pcOnline: Bool
    @Binding var vaultToken: String?

    @ObservedObject var config = AppConfig.shared
    @Environment(\.scenePhase) private var scenePhase

    @State private var status = VaultStatus(
        hasPin: true,
        hasDecoyPin: false,
        encryptFiles: false,
        unlocked: false,
        privateCount: 0,
        pendingReviewCount: 0
    )
    @State private var pinInput = ""
    @State private var confirmPinInput = ""
    @State private var pinError: String? = nil

    @State private var items: [MediaItem] = []
    @State private var isLoading = false
    @State private var lightboxItem: MediaItem? = nil

    @State private var searchOpen = false
    @State private var searchText = ""
    @State private var mediaFilter = "all" // "all" | "photo" | "video"
    @State private var sortOrder: MediaSort = .newest
    @State private var gridColumns = 3

    @State private var selectMode = false
    @State private var selectedIds: Set<Int> = []
    @State private var showDeleteConfirm = false
    @State private var showChangePin = false
    @State private var showDecoyPin = false
    @FocusState private var searchFocused: Bool

    // Inactivity Auto-Lock
    @State private var lastActivityDate = Date()
    private let autoLockInactivitySeconds: TimeInterval = 300 // 5 minutes

    private var pendingItems: [MediaItem] {
        filteredAndSorted(items.filter { $0.vaultReviewStatus == "pending" })
    }

    private var confirmedItems: [MediaItem] {
        filteredAndSorted(items.filter { $0.vaultReviewStatus != "pending" })
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                topHeaderBar

                if !pcOnline {
                    OfflinePCView(subtitle: "Connect Tailscale and wake your Windows PC to unlock your Private Vault.")
                } else if let token = vaultToken {
                    unlockedContent(token: token)
                } else {
                    lockedView
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.lvBg.ignoresSafeArea())
            .toolbar(.hidden, for: .navigationBar)
            .toolbar {
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("Done") {
                        searchFocused = false
                    }
                    .fontWeight(.semibold)
                }
            }
            .confirmationDialog(
                "Delete \(selectedIds.count) item(s) from Private Vault?",
                isPresented: $showDeleteConfirm,
                titleVisibility: .visible
            ) {
                Button("Delete Permanently from PC Disk", role: .destructive) {
                    touchActivity()
                    Task { await deleteSelected(fromDisk: true) }
                }
                Button("Remove from App Only (Keep on PC)") {
                    touchActivity()
                    Task { await deleteSelected(fromDisk: false) }
                }
                Button("Cancel", role: .cancel) {}
            }
            .sheet(isPresented: $showChangePin) {
                ChangeVaultPinSheet()
            }
            .sheet(isPresented: $showDecoyPin) {
                DecoyPinSheet(hasDecoy: status.hasDecoyPin == true) {
                    Task { await refreshStatus() }
                }
            }
            .fullScreenCover(item: $lightboxItem) { item in
                let isPending = item.vaultReviewStatus == "pending"
                let group = isPending ? pendingItems : confirmedItems
                MediaLightboxView(
                    items: group.isEmpty ? [item] : group,
                    initialItem: item,
                    vaultToken: vaultToken,
                    onDeleted: { deletedId in
                        touchActivity()
                        items.removeAll { $0.id == deletedId }
                    },
                    onVaultReviewed: { mediaId, decision in
                        touchActivity()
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
            .task(id: vaultToken) {
                guard vaultToken != nil else { return }
                touchActivity()
                while vaultToken != nil && !Task.isCancelled {
                    try? await Task.sleep(nanoseconds: 10_000_000_000) // check every 10s
                    if let _ = vaultToken, Date().timeIntervalSince(lastActivityDate) >= autoLockInactivitySeconds {
                        await lockNow()
                        break
                    }
                }
            }
            .onChange(of: scenePhase) { _, newPhase in
                if newPhase == .background && vaultToken != nil {
                    Task { await lockNow() }
                }
            }
        }
    }

    private func touchActivity() {
        lastActivityDate = Date()
    }

    private var topHeaderBar: some View {
        HStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Private Vault")
                    .font(.system(size: 24, weight: .bold))
                    .foregroundStyle(Color.lvText)

                HStack(spacing: 6) {
                    Circle()
                        .fill(statusDotColor)
                        .frame(width: 7, height: 7)
                    Text(statusSubtitle)
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(statusDotColor)
                }
            }

            Spacer()

            if pcOnline && vaultToken != nil {
                Button {
                    touchActivity()
                    withAnimation(.spring(response: 0.28)) {
                        searchOpen.toggle()
                        if searchOpen {
                            searchFocused = true
                        } else {
                            searchFocused = false
                            searchText = ""
                        }
                    }
                } label: {
                    Image(systemName: searchOpen ? "xmark" : "magnifyingglass")
                        .font(.system(size: 18, weight: .medium))
                        .foregroundStyle(searchOpen ? Color.lvPrimary : Color.lvText)
                        .padding(6)
                }

                Button {
                    touchActivity()
                    searchFocused = false
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    selectMode.toggle()
                    if !selectMode { selectedIds.removeAll() }
                } label: {
                    Text(selectMode ? "Done" : "Select")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(selectMode ? Color.lvPrimary : Color.lvText)
                }

                Menu {
                    Button {
                        touchActivity()
                        withAnimation(.spring(response: 0.25)) {
                            gridColumns = gridColumns == 3 ? 4 : (gridColumns == 4 ? 2 : 3)
                        }
                    } label: {
                        Label("Grid Size (\(gridColumns)×)", systemImage: "square.grid.3x3")
                    }

                    Button {
                        touchActivity()
                        Task {
                            let next = !(status.encryptFiles == true)
                            try? await APIClient.shared.setVaultEncryption(enabled: next)
                            await refreshStatus()
                        }
                    } label: {
                        Label(
                            status.encryptFiles == true ? "AES-256 Disk Encryption: ON" : "AES-256 Disk Encryption: OFF",
                            systemImage: status.encryptFiles == true ? "checkmark.shield.fill" : "shield"
                        )
                    }

                    Button {
                        touchActivity()
                        showDecoyPin = true
                    } label: {
                        Label(status.hasDecoyPin == true ? "Manage Decoy PIN" : "Set Decoy PIN", systemImage: "person.crop.circle.badge.questionmark")
                    }

                    Button {
                        touchActivity()
                        showChangePin = true
                    } label: {
                        Label("Change Vault PIN", systemImage: "key.fill")
                    }

                    Divider()

                    Button(role: .destructive) {
                        Task { await lockNow() }
                    } label: {
                        Label("Lock Vault Now", systemImage: "lock.fill")
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                        .font(.system(size: 18, weight: .medium))
                        .foregroundStyle(Color.lvText)
                        .padding(6)
                }
            }
        }
        .padding(.horizontal, 18)
        .padding(.top, 8)
        .padding(.bottom, 10)
    }

    private var statusDotColor: Color {
        if !pcOnline { return Color.lvRose }
        if vaultToken != nil { return Color.lvEmerald }
        return status.hasPin ? Color.lvAmber : Color.lvPrimary
    }

    private var statusSubtitle: String {
        if !pcOnline { return "PC Offline" }
        if vaultToken != nil {
            let encLabel = status.encryptFiles == true ? " • AES-256" : ""
            return "Unlocked • \(items.count) items\(encLabel)"
        }
        return status.hasPin ? "Locked • \(status.privateCount) protected" : "Setup PIN"
    }

    private var lockedView: some View {
        ScrollView {
            VStack(spacing: 22) {
                VStack(spacing: 14) {
                    Image(systemName: status.hasPin ? "lock.shield.fill" : "key.fill")
                        .font(.system(size: 42))
                        .foregroundStyle(Color.lvPrimary)
                        .padding(20)
                        .background(Color.lvPrimary.opacity(0.14))
                        .overlay(RoundedRectangle(cornerRadius: 24).stroke(Color.lvPrimary.opacity(0.32), lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 24))

                    VStack(spacing: 4) {
                        Text(status.hasPin ? "Private Vault Locked" : "Create Vault PIN")
                            .font(.title3.weight(.bold))
                            .foregroundStyle(Color.lvText)
                        Text(status.hasPin
                             ? "\(status.privateCount) protected items hidden on PC disk"
                             : "Set a 4–8 digit PIN to protect private photos & videos")
                            .font(.caption)
                            .foregroundStyle(Color.lvMuted)
                            .multilineTextAlignment(.center)
                    }
                }
                .padding(.top, 20)

                if !status.hasPin {
                    VStack(spacing: 12) {
                        SecureField("New PIN (4–8 digits)", text: $pinInput)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.center)
                            .foregroundStyle(Color.lvText)
                            .padding()
                            .background(Color.lvCard)
                            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.lvBorder, lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 14))

                        SecureField("Confirm PIN", text: $confirmPinInput)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.center)
                            .foregroundStyle(Color.lvText)
                            .padding()
                            .background(Color.lvCard)
                            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.lvBorder, lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 14))

                        if let err = pinError {
                            Text(err)
                                .font(.caption.weight(.medium))
                                .foregroundStyle(Color.lvRose)
                        }

                        Button {
                            Task { await createPin() }
                        } label: {
                            Text("Create PIN & Unlock")
                                .font(.subheadline.weight(.bold))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 14)
                                .background(LinearGradient.lvPrimary)
                                .foregroundStyle(.white)
                                .clipShape(RoundedRectangle(cornerRadius: 16))
                        }
                    }
                    .padding(.horizontal, 28)
                } else {
                    HStack(spacing: 12) {
                        ForEach(0..<max(4, pinInput.count), id: \.self) { idx in
                            Circle()
                                .fill(idx < pinInput.count ? Color.lvPrimary : Color.lvCard)
                                .overlay(
                                    Circle().stroke(
                                        idx < pinInput.count ? Color.lvPrimary : Color.lvBorder,
                                        lineWidth: 1.5
                                    )
                                )
                                .frame(width: 14, height: 14)
                                .scaleEffect(idx < pinInput.count ? 1.12 : 1.0)
                                .animation(.spring(response: 0.2), value: pinInput.count)
                        }
                    }
                    .padding(.vertical, 4)

                    if let err = pinError {
                        Text(err)
                            .font(.caption.weight(.medium))
                            .foregroundStyle(Color.lvRose)
                    }

                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: 3), spacing: 12) {
                        ForEach(1...9, id: \.self) { num in
                            keypadButton("\(num)") { appendDigit("\(num)") }
                        }
                        keypadButton("Clear", isSmall: true) {
                            pinInput = ""
                            pinError = nil
                        }
                        keypadButton("0") { appendDigit("0") }
                        Button {
                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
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
                                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                                Task { await unlockWithFaceID() }
                            } label: {
                                HStack(spacing: 6) {
                                    Image(systemName: "faceid")
                                    Text("Face ID")
                                }
                                .font(.subheadline.weight(.bold))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 14)
                                .background(Color.lvCard)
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
                                .background(pinInput.count >= 4 ? Color.lvPrimary : Color.lvPrimary.opacity(0.45))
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
        let pending = pendingItems
        let confirmed = confirmedItems
        let gridSpacing: CGFloat = gridColumns >= 4 ? 5 : 7
        let cols = Array(repeating: GridItem(.flexible(), spacing: gridSpacing), count: gridColumns)

        return VStack(spacing: 0) {
            vaultControlsHeader

            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if !pending.isEmpty {
                        VStack(alignment: .leading, spacing: 12) {
                            HStack(spacing: 6) {
                                Image(systemName: "exclamationmark.shield.fill")
                                    .foregroundStyle(Color.lvAmber)
                                Text("AI FLAGGED REVIEW (\(pending.count))")
                                    .font(.caption2.weight(.bold))
                                    .foregroundStyle(Color.lvAmber)
                            }

                            LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 12) {
                                ForEach(pending) { item in
                                    let checked = selectedIds.contains(item.id)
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
                                            .overlay(alignment: .topLeading) {
                                                if selectMode {
                                                    Image(systemName: checked ? "checkmark.circle.fill" : "circle")
                                                        .font(.system(size: 20))
                                                        .foregroundStyle(checked ? Color.lvPrimary : .white.opacity(0.85))
                                                        .background(Circle().fill(checked ? Color.white : Color.black.opacity(0.35)))
                                                        .padding(6)
                                                }
                                            }
                                            .overlay(
                                                RoundedRectangle(cornerRadius: 12)
                                                    .stroke(checked ? Color.lvPrimary : Color.clear, lineWidth: 3)
                                            )
                                            .contentShape(Rectangle())
                                            .onTapGesture {
                                                touchActivity()
                                                searchFocused = false
                                                if selectMode {
                                                    if checked { selectedIds.remove(item.id) } else { selectedIds.insert(item.id) }
                                                } else {
                                                    lightboxItem = item
                                                }
                                            }

                                        HStack(spacing: 6) {
                                            Button {
                                                touchActivity()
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
                                                touchActivity()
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
                        .overlay(RoundedRectangle(cornerRadius: 18).stroke(Color.lvAmber.opacity(0.28), lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 18))
                    }

                    if isLoading && items.isEmpty {
                        LazyVGrid(columns: cols, spacing: gridSpacing) {
                            ForEach(0..<15, id: \.self) { _ in
                                RoundedRectangle(cornerRadius: 10)
                                    .fill(Color.lvSurface)
                                    .aspectRatio(1, contentMode: .fit)
                                    .opacity(0.75)
                            }
                        }
                    } else if confirmed.isEmpty && pending.isEmpty {
                        VStack(spacing: 10) {
                            Image(systemName: "lock.shield")
                                .font(.system(size: 36))
                                .foregroundStyle(Color.lvPrimary)
                            Text(searchText.isEmpty ? "Private Vault is Empty" : "No matching vault items")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(Color.lvText)
                            Text(searchText.isEmpty
                                 ? "Hide photos from PC Library or toggle Upload Directly to Private Vault in Sync."
                                 : "Try clearing your search or media filter.")
                                .font(.caption)
                                .foregroundStyle(Color.lvMuted)
                                .multilineTextAlignment(.center)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(28)
                        .background(Color.lvCard)
                        .overlay(RoundedRectangle(cornerRadius: 18).stroke(Color.lvBorder, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 18))
                        .padding(.top, 12)
                    } else if !confirmed.isEmpty {
                        LazyVGrid(columns: cols, spacing: gridSpacing) {
                            ForEach(confirmed) { item in
                                vaultGridCell(item, token: token)
                            }
                        }
                    }
                }
                .padding(.horizontal, 14)
                .padding(.top, 4)
                .padding(.bottom, 28)
            }
            .scrollDismissesKeyboard(.immediately)
            .onTapGesture {
                touchActivity()
                if searchFocused { searchFocused = false }
            }
            .refreshable {
                touchActivity()
                await loadVaultItems(token: token)
            }
            .task(id: token) {
                await loadVaultItems(token: token)
            }
        }
    }

    private var vaultControlsHeader: some View {
        VStack(spacing: 10) {
            if searchOpen {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(Color.lvMuted)
                    TextField("Search vault filenames...", text: $searchText)
                        .font(.subheadline)
                        .foregroundStyle(Color.lvText)
                        .focused($searchFocused)
                        .submitLabel(.done)
                        .onSubmit {
                            touchActivity()
                            searchFocused = false
                        }
                    if !searchText.isEmpty {
                        Button {
                            touchActivity()
                            searchText = ""
                            searchFocused = false
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .foregroundStyle(Color.lvMuted)
                        }
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 9)
                .background(Color.lvCard)
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.lvBorder, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 14))
                .padding(.horizontal, 16)
                .transition(.move(edge: .top).combined(with: .opacity))
            }

            HStack(spacing: 10) {
                Button {
                    searchFocused = false
                    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                    Task { await lockNow() }
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "lock.fill")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvRose)
                        Text("Lock Vault")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvText)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity)
                    .background(Color.lvCard.opacity(0.65))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.lvBorder, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
                .buttonStyle(.plain)

                Button {
                    touchActivity()
                    searchFocused = false
                    showChangePin = true
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "key.fill")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvPrimary)
                        Text("Change PIN")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvText)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity)
                    .background(Color.lvCard.opacity(0.65))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.lvBorder, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 16)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach([("all", "All"), ("photo", "Photos"), ("video", "Videos")], id: \.0) { val, title in
                        Button {
                            touchActivity()
                            searchFocused = false
                            mediaFilter = val
                        } label: {
                            Text(title)
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 7)
                                .background(mediaFilter == val ? Color.lvPrimary : Color.lvCard)
                                .foregroundStyle(mediaFilter == val ? .white : Color.lvMuted)
                                .overlay(
                                    Capsule().stroke(mediaFilter == val ? Color.lvPrimary : Color.lvBorder, lineWidth: 1)
                                )
                                .clipShape(Capsule())
                        }
                    }

                    Menu {
                        ForEach(MediaSort.allCases) { option in
                            Button {
                                touchActivity()
                                sortOrder = option
                            } label: {
                                Label(option.label, systemImage: sortOrder == option ? "checkmark" : option.icon)
                            }
                        }
                    } label: {
                        HStack(spacing: 5) {
                            Text(sortOrder.shortLabel)
                                .font(.caption.weight(.semibold))
                            Image(systemName: "arrow.up.arrow.down")
                                .font(.caption2)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(Color.lvCard)
                        .foregroundStyle(Color.lvText)
                        .overlay(Capsule().stroke(Color.lvBorder, lineWidth: 1))
                        .clipShape(Capsule())
                    }

                    Button {
                        touchActivity()
                        withAnimation(.spring(response: 0.25)) {
                            gridColumns = gridColumns == 3 ? 4 : (gridColumns == 4 ? 2 : 3)
                        }
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "square.grid.2x2")
                                .font(.caption2)
                            Text("\(gridColumns)×")
                                .font(.caption.weight(.semibold))
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(Color.lvCard)
                        .foregroundStyle(Color.lvText)
                        .overlay(Capsule().stroke(Color.lvBorder, lineWidth: 1))
                        .clipShape(Capsule())
                    }
                }
                .padding(.horizontal, 16)
            }

            if selectMode {
                HStack {
                    Text("\(selectedIds.count) selected")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(Color.lvPrimary)
                    Spacer()

                    Button(selectedIds.count == items.count ? "Deselect" : "All") {
                        touchActivity()
                        if selectedIds.count == items.count {
                            selectedIds.removeAll()
                        } else {
                            selectedIds = Set(items.map { $0.id })
                        }
                    }
                    .font(.caption.weight(.semibold))

                    Button("Mark Safe") {
                        touchActivity()
                        Task { await markSelectedSafe() }
                    }
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Color.lvEmerald)
                    .disabled(selectedIds.isEmpty)
                    .padding(.leading, 10)

                    Button("Delete") {
                        touchActivity()
                        showDeleteConfirm = true
                    }
                    .font(.caption.weight(.bold))
                    .foregroundStyle(Color.lvRose)
                    .disabled(selectedIds.isEmpty)
                    .padding(.leading, 10)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
                .background(Color.lvPrimary.opacity(0.14))
            }
        }
        .padding(.bottom, 8)
    }

    private func vaultGridCell(_ item: MediaItem, token: String) -> some View {
        let checked = selectedIds.contains(item.id)
        let corner: CGFloat = gridColumns >= 4 ? 8 : 11
        return Rectangle()
            .fill(Color.lvSurface)
            .aspectRatio(1, contentMode: .fit)
            .overlay(
                AuthAsyncImage(pathOrURL: item.thumbUrl, vaultToken: token)
            )
            .clipped()
            .clipShape(RoundedRectangle(cornerRadius: corner))
            .overlay(alignment: .topTrailing) {
                if item.mediaType == "video" {
                    Image(systemName: "play.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(.white)
                        .shadow(radius: 3)
                        .padding(6)
                } else if item.hasLiveVideo == true {
                    Image(systemName: "livephoto")
                        .font(.system(size: 12))
                        .foregroundStyle(.yellow)
                        .shadow(radius: 3)
                        .padding(6)
                }
            }
            .overlay(alignment: .bottomLeading) {
                if (sortOrder == .largest || sortOrder == .smallest),
                   let sz = item.fileSize, sz > 0 {
                    Text(ByteFormat.string(sz))
                        .font(.system(size: 9, weight: .bold))
                        .padding(.horizontal, 5)
                        .padding(.vertical, 2)
                        .background(.black.opacity(0.72))
                        .foregroundStyle(Color.lvCyan)
                        .clipShape(Capsule())
                        .padding(5)
                }
            }
            .overlay(alignment: .topLeading) {
                if selectMode {
                    Image(systemName: checked ? "checkmark.circle.fill" : "circle")
                        .font(.system(size: 20))
                        .foregroundStyle(checked ? Color.lvPrimary : .white.opacity(0.85))
                        .background(Circle().fill(checked ? Color.white : Color.black.opacity(0.35)))
                        .padding(6)
                }
            }
            .overlay(
                RoundedRectangle(cornerRadius: corner)
                    .stroke(checked ? Color.lvPrimary : Color.clear, lineWidth: 3)
            )
            .contentShape(Rectangle())
            .onTapGesture {
                touchActivity()
                searchFocused = false
                if selectMode {
                    if checked { selectedIds.remove(item.id) } else { selectedIds.insert(item.id) }
                } else {
                    lightboxItem = item
                }
            }
    }

    private func filteredAndSorted(_ source: [MediaItem]) -> [MediaItem] {
        let trimmed = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        let filtered = source.filter { item in
            let matchesType = mediaFilter == "all" || item.mediaType == mediaFilter
            let matchesSearch = trimmed.isEmpty
                || item.filename.localizedCaseInsensitiveContains(trimmed)
                || (item.sourceLabel?.localizedCaseInsensitiveContains(trimmed) ?? false)
            return matchesType && matchesSearch
        }

        switch sortOrder {
        case .newest:
            return filtered.sorted {
                let a = $0.takenAt ?? ""
                let b = $1.takenAt ?? ""
                return a == b ? $0.id > $1.id : a > b
            }
        case .oldest:
            return filtered.sorted {
                let a = $0.takenAt ?? ""
                let b = $1.takenAt ?? ""
                return a == b ? $0.id < $1.id : a < b
            }
        case .largest:
            return filtered.sorted {
                let a = $0.fileSize ?? 0
                let b = $1.fileSize ?? 0
                return a == b ? $0.id > $1.id : a > b
            }
        case .smallest:
            return filtered.sorted {
                let a = $0.fileSize ?? 0
                let b = $1.fileSize ?? 0
                return a == b ? $0.id < $1.id : a < b
            }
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
            pinError = "PINs must be 4–8 digits and match."
            return
        }
        do {
            try await APIClient.shared.setVaultPin(newPin: pinInput)
            let res = try await APIClient.shared.unlockVault(pin: pinInput)
            config.vaultPin = pinInput
            vaultToken = res.token
            pinInput = ""
            confirmPinInput = ""
            touchActivity()
            UINotificationFeedbackGenerator().notificationOccurred(.success)
        } catch {
            pinError = error.localizedDescription
        }
    }

    private func unlockWithPin(_ pin: String) async {
        do {
            let res = try await APIClient.shared.unlockVault(pin: pin)
            if res.isDecoy != true {
                config.vaultPin = pin
            }
            vaultToken = res.token
            pinInput = ""
            pinError = nil
            touchActivity()
            UINotificationFeedbackGenerator().notificationOccurred(.success)
        } catch {
            pinError = "Incorrect PIN"
            pinInput = ""
            UINotificationFeedbackGenerator().notificationOccurred(.error)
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
            let ok = try await context.evaluatePolicy(
                .deviceOwnerAuthenticationWithBiometrics,
                localizedReason: "Unlock LuminaVault Private Vault"
            )
            if ok {
                await unlockWithPin(savedPin)
            }
        } catch {
            // User cancelled Face ID
        }
    }

    private func lockNow() async {
        try? await APIClient.shared.lockVault(token: vaultToken)
        vaultToken = nil
        items = []
        selectedIds.removeAll()
        selectMode = false
        searchOpen = false
        searchText = ""
        await refreshStatus()
    }

    private func loadVaultItems(token: String) async {
        isLoading = true
        if let res = try? await APIClient.shared.listVaultItems(token: token) {
            items = res.items
            touchActivity()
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

    private func markSelectedSafe() async {
        guard let token = vaultToken else { return }
        let ids = Array(selectedIds)
        for id in ids {
            try? await APIClient.shared.reviewVaultItem(id: id, decision: "mark_safe", token: token)
        }
        selectedIds.removeAll()
        selectMode = false
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        await loadVaultItems(token: token)
        await refreshStatus()
    }

    private func deleteSelected(fromDisk: Bool) async {
        let ids = Array(selectedIds)
        guard !ids.isEmpty else { return }
        if (try? await APIClient.shared.deleteMedia(ids: ids, deleteFromDisk: fromDisk, vaultToken: vaultToken)) != nil {
            items.removeAll { selectedIds.contains($0.id) }
            selectedIds.removeAll()
            selectMode = false
            await refreshStatus()
        }
    }
}

private struct ChangeVaultPinSheet: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var config = AppConfig.shared

    @State private var currentPin = ""
    @State private var newPin = ""
    @State private var confirmPin = ""
    @State private var errorMsg: String? = nil
    @State private var isSaving = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Current PIN") {
                    SecureField("Enter current PIN", text: $currentPin)
                        .keyboardType(.numberPad)
                }

                Section("New PIN (4–8 digits)") {
                    SecureField("New PIN", text: $newPin)
                        .keyboardType(.numberPad)
                    SecureField("Confirm New PIN", text: $confirmPin)
                        .keyboardType(.numberPad)
                }

                if let errorMsg {
                    Section {
                        Text(errorMsg)
                            .font(.caption)
                            .foregroundStyle(Color.lvRose)
                    }
                }

                Section {
                    Button {
                        Task { await savePin() }
                    } label: {
                        HStack {
                            Spacer()
                            if isSaving {
                                ProgressView()
                            } else {
                                Text("Update Vault PIN")
                                    .fontWeight(.bold)
                            }
                            Spacer()
                        }
                    }
                    .disabled(isSaving || currentPin.isEmpty || newPin.count < 4)
                }
            }
            .navigationTitle("Change Vault PIN")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
        .preferredColorScheme(config.appearance.colorScheme)
    }

    private func savePin() async {
        errorMsg = nil
        let cleanNew = newPin.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (4...8).contains(cleanNew.count), cleanNew.allSatisfy(\.isNumber) else {
            errorMsg = "New PIN must be 4–8 digits."
            return
        }
        guard cleanNew == confirmPin.trimmingCharacters(in: .whitespacesAndNewlines) else {
            errorMsg = "New PINs do not match."
            return
        }

        isSaving = true
        defer { isSaving = false }

        do {
            try await APIClient.shared.setVaultPin(newPin: cleanNew, currentPin: currentPin)
            config.vaultPin = cleanNew
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            dismiss()
        } catch {
            errorMsg = error.localizedDescription
        }
    }
}

private struct DecoyPinSheet: View {
    @Environment(\.dismiss) private var dismiss
    let hasDecoy: Bool
    let onSaved: () -> Void

    @State private var currentPin = ""
    @State private var decoyPin = ""
    @State private var errorMsg: String? = nil
    @State private var isSaving = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Primary PIN") {
                    SecureField("Enter your primary Vault PIN", text: $currentPin)
                        .keyboardType(.numberPad)
                }

                Section("Decoy PIN (Opens an empty vault)") {
                    SecureField("4–8 digits (leave blank to clear)", text: $decoyPin)
                        .keyboardType(.numberPad)
                }

                if let errorMsg {
                    Section {
                        Text(errorMsg)
                            .font(.caption)
                            .foregroundStyle(Color.lvRose)
                    }
                }

                Section {
                    Button {
                        Task {
                            isSaving = true
                            errorMsg = nil
                            do {
                                try await APIClient.shared.setDecoyPin(decoyPin: decoyPin.isEmpty ? nil : decoyPin, currentPin: currentPin)
                                onSaved()
                                dismiss()
                            } catch {
                                errorMsg = error.localizedDescription
                            }
                            isSaving = false
                        }
                    } label: {
                        HStack {
                            Spacer()
                            if isSaving { ProgressView() }
                            else { Text(hasDecoy ? "Update Decoy PIN" : "Save Decoy PIN").fontWeight(.bold) }
                            Spacer()
                        }
                    }
                    .disabled(isSaving || currentPin.isEmpty)
                }
            }
            .navigationTitle("Decoy PIN")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
    }
}