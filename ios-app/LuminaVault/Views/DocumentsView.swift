import SwiftUI
import QuickLook
import UniformTypeIdentifiers

private struct QuickLookItem: Identifiable {
    let id = UUID()
    let url: URL
}

private struct ShareableDocItem: Identifiable {
    let id = UUID()
    let url: URL
}

struct DocumentsView: View {
    let pcOnline: Bool

    @State private var docView = "library" // library | favorites | recent | archive | trash
    @State private var category = "all"
    @State private var selectedSource = "All"
    @State private var sortOrder: DocumentSort = .newest
    @State private var searchText = ""
    @State private var searchOpen = false

    @State private var items: [DocumentItem] = []
    @State private var sources: [SourceFolder] = []
    @State private var isLoading = false
    @State private var isScouring = false
    @State private var isUploading = false
    @State private var showSyncCard = true
    @State private var docConfig: DocConfigResponse? = nil
    @State private var totalDocCount = 0
    @State private var uploadCompletedCount = 0
    @State private var uploadTotalCount = 0
    @State private var selectMode = false
    @State private var selectedIds: Set<Int> = []
    @State private var showDeleteConfirm = false
    @State private var showFileImporter = false

    @State private var quickLookTarget: QuickLookItem? = nil
    @State private var shareTarget: ShareableDocItem? = nil
    @State private var loadingPreviewId: Int? = nil
    @State private var toastMessage: String? = nil
    @FocusState private var searchFocused: Bool

    private let categories: [(String, String)] = [
        ("all", "All"),
        ("pdf", "PDF"),
        ("word", "Word"),
        ("spreadsheet", "Excel"),
        ("presentation", "Slides"),
        ("text", "Text"),
        ("ebook", "eBooks"),
        ("archive", "ZIP")
    ]

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                topHeaderBar

                if !pcOnline {
                    OfflinePCView(subtitle: "Connect Tailscale and wake your Windows PC to browse, open & upload documents.")
                } else {
                    if showSyncCard {
                        heroDocSyncCard
                            .padding(.horizontal, 16)
                            .padding(.bottom, 10)
                    }
                    controlsHeader
                    documentsList
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.lvBg.ignoresSafeArea())
            .toolbar(.hidden, for: .navigationBar)
            .toolbar {
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("Done") { searchFocused = false }
                        .fontWeight(.semibold)
                }
            }
            .overlay(alignment: .bottom) {
                if let msg = toastMessage {
                    Text(msg)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 9)
                        .background(Color.lvPrimary)
                        .clipShape(Capsule())
                        .padding(.bottom, 14)
                }
            }
            .fileImporter(
                isPresented: $showFileImporter,
                allowedContentTypes: [.item],
                allowsMultipleSelection: true
            ) { result in
                if case .success(let urls) = result {
                    Task { await uploadPickedFiles(urls) }
                }
            }
            .fullScreenCover(item: $quickLookTarget) { target in
                QuickLookPreviewSheet(url: target.url)
                    .ignoresSafeArea()
            }
            .sheet(item: $shareTarget) { target in
                ActivityShareSheet(activityItems: [target.url])
            }
            .confirmationDialog("Permanently Delete \(selectedIds.count) document(s)?", isPresented: $showDeleteConfirm, titleVisibility: .visible) {
                Button("Delete Permanently from PC Disk", role: .destructive) {
                    Task { await deleteSelected(fromDisk: true) }
                }
                Button("Remove from App Only") {
                    Task { await deleteSelected(fromDisk: false) }
                }
                Button("Cancel", role: .cancel) {}
            }
            .task(id: pcOnline) {
                guard pcOnline else { return }
                await loadDocConfig()
                await loadSources()
                await loadDocuments()
            }
        }
    }

    private var topHeaderBar: some View {
        HStack(spacing: 12) {
            Text("Documents")
                .font(.system(size: 24, weight: .bold))
                .foregroundStyle(Color.lvText)

            Spacer()

            if pcOnline {
                Button {
                    withAnimation(.spring(response: 0.28)) {
                        searchOpen.toggle()
                        if searchOpen { searchFocused = true }
                        else {
                            searchFocused = false
                            if !searchText.isEmpty {
                                searchText = ""
                                Task { await loadDocuments() }
                            }
                        }
                    }
                } label: {
                    Image(systemName: searchOpen ? "xmark" : "magnifyingglass")
                        .font(.system(size: 17, weight: .medium))
                        .foregroundStyle(searchOpen ? Color.lvPrimary : Color.lvText)
                        .padding(6)
                }

                Button {
                    showFileImporter = true
                } label: {
                    if isUploading {
                        ProgressView().scaleEffect(0.75).padding(6)
                    } else {
                        Image(systemName: "arrow.up.doc.fill")
                            .font(.system(size: 17, weight: .medium))
                            .foregroundStyle(Color.lvPrimary)
                            .padding(6)
                    }
                }

                Button {
                    searchFocused = false
                    selectMode.toggle()
                    if !selectMode { selectedIds.removeAll() }
                } label: {
                    Text(selectMode ? "Done" : "Select")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(selectMode ? Color.lvPrimary : Color.lvText)
                }

                Menu {
                    Button {
                        withAnimation(.spring(response: 0.3)) {
                            showSyncCard.toggle()
                        }
                    } label: {
                        Label(showSyncCard ? "Switch to Classic View" : "Show Sync Card", systemImage: showSyncCard ? "list.bullet" : "rectangle.stack.fill")
                    }
                    Button {
                        Task { await scourPC() }
                    } label: {
                        Label(isScouring ? "Scouring PC..." : "Scour PC for Documents", systemImage: "doc.text.magnifyingglass")
                    }
                    Divider()
                    Button {
                        docView = "archive"
                        Task { await loadDocuments() }
                    } label: {
                        Label("Archive", systemImage: "archivebox")
                    }
                    Button {
                        docView = "trash"
                        Task { await loadDocuments() }
                    } label: {
                        Label("Trash", systemImage: "trash")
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
        .padding(.bottom, 8)
    }

    // MARK: - Hero Document Sync Card (SyncView style)
    private var heroDocSyncCard: some View {
        let progressValue: Double = {
            if isUploading && uploadTotalCount > 0 {
                return Double(uploadCompletedCount) / Double(uploadTotalCount)
            }
            return isScouring ? 0.45 : (totalDocCount > 0 ? 1.0 : 0.0)
        }()

        return ZStack(alignment: .leading) {
            GeometryReader { geo in
                ZStack {
                    Color.lvCard
                    if UIImage(named: "HeroWallpaper") != nil {
                        Image("HeroWallpaper")
                            .resizable()
                            .scaledToFill()
                            .frame(width: geo.size.width, height: geo.size.height)
                            .clipped()
                    } else {
                        LinearGradient.lvBackup
                            .frame(width: geo.size.width, height: geo.size.height)
                            .opacity(0.28)
                    }
                    LinearGradient(
                        stops: [
                            .init(color: Color.lvCard.opacity(0.82), location: 0.0),
                            .init(color: Color.lvCard.opacity(0.56), location: 0.48),
                            .init(color: Color.lvCard.opacity(0.20), location: 1.0)
                        ],
                        startPoint: .leading,
                        endPoint: .trailing
                    )
                }
            }

            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 14) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 16)
                            .fill(LinearGradient.lvBackup)
                            .frame(width: 50, height: 50)
                            .shadow(color: Color.lvPrimary.opacity(0.32), radius: 8, y: 3)
                        Image(systemName: isUploading ? "arrow.up.doc.fill" : "doc.on.doc.fill")
                            .font(.system(size: 22, weight: .semibold))
                            .foregroundStyle(.white)
                    }

                    VStack(alignment: .leading, spacing: 2) {
                        Text(
                            isUploading
                                ? "Uploading \(uploadCompletedCount)/\(uploadTotalCount)"
                                : (isScouring ? "Scanning PC..." : "\(max(totalDocCount, items.count).formatted()) Docs")
                        )
                        .font(.system(size: 24, weight: .bold).monospacedDigit())
                        .foregroundStyle(Color.lvText)

                        Text(
                            docConfig.map { "Destination: \($0.destination)" }
                                ?? "Scan PC documents or sync files from iPhone"
                        )
                        .font(.caption.weight(.medium))
                        .foregroundStyle(Color.lvText.opacity(0.88))
                        .lineLimit(1)
                    }
                    Spacer()
                }

                GeometryReader { barGeo in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Color.lvSurface)
                        Capsule()
                            .fill(LinearGradient.lvBackup)
                            .frame(width: max(8, barGeo.size.width * CGFloat(min(1.0, max(0.0, progressValue)))))
                            .animation(.spring(response: 0.4), value: progressValue)
                    }
                }
                .frame(height: 7)

                HStack(spacing: 8) {
                    Button {
                        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                        Task { await scourPC() }
                    } label: {
                        HStack(spacing: 5) {
                            if isScouring {
                                ProgressView().scaleEffect(0.68).tint(.white)
                            } else {
                                Image(systemName: "doc.text.magnifyingglass")
                            }
                            Text(isScouring ? "Scanning..." : "Scan")
                        }
                        .font(.caption.weight(.bold))
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .background(Color.lvPrimary)
                        .foregroundStyle(.white)
                        .clipShape(Capsule())
                    }
                    .disabled(isScouring)

                    Button {
                        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                        showFileImporter = true
                    } label: {
                        HStack(spacing: 5) {
                            if isUploading {
                                ProgressView().scaleEffect(0.68).tint(.white)
                            } else {
                                Image(systemName: "arrow.triangle.2.circlepath")
                            }
                            Text(isUploading ? "Syncing..." : "Sync")
                        }
                        .font(.caption.weight(.bold))
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .background(LinearGradient.lvAccent)
                        .foregroundStyle(.white)
                        .clipShape(Capsule())
                    }
                    .disabled(isUploading)

                    Spacer()

                    Button {
                        withAnimation(.spring(response: 0.3)) {
                            showSyncCard = false
                        }
                    } label: {
                        HStack(spacing: 4) {
                            Text("Classic View")
                            Image(systemName: "chevron.right")
                                .font(.caption2.weight(.bold))
                        }
                        .font(.caption2.weight(.semibold))
                        .padding(.horizontal, 11)
                        .padding(.vertical, 7)
                        .background(Color.lvCard.opacity(0.9))
                        .foregroundStyle(Color.lvText)
                        .overlay(Capsule().stroke(Color.lvBorder, lineWidth: 1))
                        .clipShape(Capsule())
                    }
                }
            }
            .padding(16)
        }
        .clipShape(RoundedRectangle(cornerRadius: 22))
        .overlay(
            RoundedRectangle(cornerRadius: 22)
                .stroke(Color.lvBorder.opacity(0.75), lineWidth: 1)
        )
    }

    private var controlsHeader: some View {
        VStack(spacing: 10) {
            if searchOpen {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(Color.lvMuted)
                    TextField("Search filename or document text...", text: $searchText)
                        .font(.subheadline)
                        .foregroundStyle(Color.lvText)
                        .focused($searchFocused)
                        .submitLabel(.search)
                        .onSubmit {
                            searchFocused = false
                            Task { await loadDocuments() }
                        }
                    if !searchText.isEmpty {
                        Button {
                            searchText = ""
                            searchFocused = false
                            Task { await loadDocuments() }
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
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach([
                        ("library", "All Docs", "doc.fill"),
                        ("phone", "Phone Uploads", "iphone"),
                        ("favorites", "Favorites", "heart.fill"),
                        ("recent", "Recent", "clock")
                    ], id: \.0) { val, title, icon in
                        let active = docView == val
                        Button {
                            docView = val
                            Task { await loadDocuments() }
                        } label: {
                            HStack(spacing: 5) {
                                Image(systemName: icon).font(.caption2)
                                Text(title).font(.caption.weight(.semibold))
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                            .background(active ? Color.lvPrimary : Color.lvCard)
                            .foregroundStyle(active ? .white : Color.lvMuted)
                            .overlay(Capsule().stroke(active ? Color.lvPrimary : Color.lvBorder, lineWidth: 1))
                            .clipShape(Capsule())
                        }
                    }

                    if docView == "archive" || docView == "trash" {
                        Text(docView.capitalized)
                            .font(.caption.weight(.bold))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                            .background(Color.lvAccent.opacity(0.2))
                            .foregroundStyle(Color.lvAccent)
                            .clipShape(Capsule())
                    }
                }
                .padding(.horizontal, 16)
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    Menu {
                        Button {
                            selectedSource = "All"
                            Task { await loadDocuments() }
                        } label: {
                            Label("All Folders", systemImage: selectedSource == "All" ? "checkmark" : "folder")
                        }
                        Divider()
                        ForEach(sources) { src in
                            Button {
                                selectedSource = src.sourceLabel
                                Task { await loadDocuments() }
                            } label: {
                                Label("\(src.sourceLabel) (\(src.count))", systemImage: selectedSource == src.sourceLabel ? "checkmark" : "folder.fill")
                            }
                        }
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "folder").font(.caption2)
                            Text(selectedSource == "All" ? "All Folders" : selectedSource).font(.caption.weight(.semibold))
                            Image(systemName: "chevron.down").font(.system(size: 9))
                        }
                        .padding(.horizontal, 11)
                        .padding(.vertical, 7)
                        .background(selectedSource == "All" ? Color.lvCard : Color.lvPrimary.opacity(0.16))
                        .foregroundStyle(selectedSource == "All" ? Color.lvText : Color.lvPrimary)
                        .overlay(Capsule().stroke(Color.lvBorder, lineWidth: 1))
                        .clipShape(Capsule())
                    }

                    Menu {
                        ForEach(DocumentSort.allCases) { option in
                            Button {
                                sortOrder = option
                                Task { await loadDocuments() }
                            } label: {
                                Label(option.label, systemImage: sortOrder == option ? "checkmark" : option.icon)
                            }
                        }
                    } label: {
                        HStack(spacing: 4) {
                            Text(sortOrder.shortLabel).font(.caption.weight(.semibold))
                            Image(systemName: "arrow.up.arrow.down").font(.caption2)
                        }
                        .padding(.horizontal, 11)
                        .padding(.vertical, 7)
                        .background(Color.lvCard)
                        .foregroundStyle(Color.lvText)
                        .overlay(Capsule().stroke(Color.lvBorder, lineWidth: 1))
                        .clipShape(Capsule())
                    }

                    ForEach(categories, id: \.0) { cid, label in
                        Button {
                            category = cid
                            Task { await loadDocuments() }
                        } label: {
                            Text(label)
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 11)
                                .padding(.vertical, 7)
                                .background(category == cid ? Color.lvSurface : Color.lvCard)
                                .foregroundStyle(category == cid ? Color.lvText : Color.lvMuted)
                                .overlay(Capsule().stroke(Color.lvBorder, lineWidth: 1))
                                .clipShape(Capsule())
                        }
                    }
                }
                .padding(.horizontal, 16)
            }

            if selectMode {
                HStack(spacing: 12) {
                    Text("\(selectedIds.count) selected")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(Color.lvPrimary)
                    Spacer()
                    Button(selectedIds.count == items.count ? "Deselect" : "All") {
                        if selectedIds.count == items.count { selectedIds.removeAll() }
                        else { selectedIds = Set(items.map { $0.id }) }
                    }
                    .font(.caption.weight(.semibold))

                    if docView == "trash" {
                        Button("Restore") { Task { await restoreSelected() } }
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvEmerald)
                            .disabled(selectedIds.isEmpty)
                        Button("Delete") { showDeleteConfirm = true }
                            .font(.caption.weight(.bold))
                            .foregroundStyle(Color.lvRose)
                            .disabled(selectedIds.isEmpty)
                    } else {
                        Button(docView == "archive" ? "Unarchive" : "Archive") {
                            Task { await archiveSelected(archived: docView != "archive") }
                        }
                        .font(.caption.weight(.semibold))
                        .disabled(selectedIds.isEmpty)
                        Button("Trash") { Task { await trashSelected() } }
                            .font(.caption.weight(.bold))
                            .foregroundStyle(Color.lvRose)
                            .disabled(selectedIds.isEmpty)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
                .background(Color.lvPrimary.opacity(0.14))
            }
        }
        .padding(.bottom, 8)
    }

    private var documentsList: some View {
        ScrollView {
            if isLoading && items.isEmpty {
                ProgressView("Loading documents...")
                    .padding(.top, 60)
                    .frame(maxWidth: .infinity)
            } else if items.isEmpty {
                VStack(spacing: 12) {
                    Image(systemName: "doc.text.magnifyingglass")
                        .font(.system(size: 38))
                        .foregroundStyle(Color.lvPrimary)
                    Text("No documents yet")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.lvText)
                    Button("Scour PC for Documents") {
                        Task { await scourPC() }
                    }
                    .font(.caption.weight(.bold))
                    .padding(.horizontal, 16)
                    .padding(.vertical, 9)
                    .background(LinearGradient.lvPrimary)
                    .foregroundStyle(.white)
                    .clipShape(Capsule())
                    .disabled(isScouring)
                }
                .frame(maxWidth: .infinity)
                .padding(.top, 70)
            } else {
                LazyVStack(spacing: 10) {
                    ForEach(items) { doc in
                        let checked = selectedIds.contains(doc.id)
                        HStack(spacing: 12) {
                            Image(systemName: iconFor(doc.docCategory))
                                .font(.title3)
                                .foregroundStyle(colorFor(doc.docCategory))
                                .frame(width: 42, height: 42)
                                .background(colorFor(doc.docCategory).opacity(0.15))
                                .clipShape(RoundedRectangle(cornerRadius: 12))

                            VStack(alignment: .leading, spacing: 3) {
                                Text(doc.filename)
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(Color.lvText)
                                    .lineLimit(1)
                                Text("\(doc.sourceLabel) • \(ByteFormat.string(doc.fileSize)) • \(doc.extension.uppercased())")
                                    .font(.caption2)
                                    .foregroundStyle(Color.lvMuted)
                                    .lineLimit(1)
                                if let snip = doc.snippet, !snip.isEmpty {
                                    Text(snip)
                                        .font(.system(size: 10))
                                        .foregroundStyle(Color.lvMuted.opacity(0.85))
                                        .lineLimit(2)
                                }
                            }

                            Spacer()

                            if selectMode {
                                Image(systemName: checked ? "checkmark.circle.fill" : "circle")
                                    .font(.title3)
                                    .foregroundStyle(checked ? Color.lvPrimary : Color.lvMuted)
                            } else if loadingPreviewId == doc.id {
                                ProgressView().scaleEffect(0.75)
                            } else {
                                HStack(spacing: 2) {
                                    Button {
                                        Task { await shareDocument(doc) }
                                    } label: {
                                        Image(systemName: "square.and.arrow.up")
                                            .font(.caption)
                                            .foregroundStyle(Color.lvMuted)
                                            .padding(6)
                                    }
                                    .buttonStyle(.plain)

                                    Button {
                                        Task { await toggleFavorite(doc) }
                                    } label: {
                                        Image(systemName: doc.isFavorite ? "heart.fill" : "heart")
                                            .font(.subheadline)
                                            .foregroundStyle(doc.isFavorite ? Color.lvRose : Color.lvMuted)
                                            .padding(6)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                        .padding(12)
                        .background(Color.lvCard)
                        .overlay(
                            RoundedRectangle(cornerRadius: 16)
                                .stroke(checked ? Color.lvPrimary : Color.lvBorder, lineWidth: checked ? 2 : 1)
                        )
                        .clipShape(RoundedRectangle(cornerRadius: 16))
                        .contentShape(Rectangle())
                        .onTapGesture {
                            searchFocused = false
                            if selectMode {
                                if checked { selectedIds.remove(doc.id) } else { selectedIds.insert(doc.id) }
                            } else {
                                Task { await openDocumentInApp(doc) }
                            }
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 6)
                .padding(.bottom, 28)
            }
        }
        .scrollDismissesKeyboard(.immediately)
        .refreshable {
            await loadSources()
            await loadDocuments()
        }
    }

    private func openDocumentInApp(_ doc: DocumentItem) async {
        loadingPreviewId = doc.id
        defer { loadingPreviewId = nil }
        do {
            let tempURL = try await APIClient.shared.downloadToTemp(
                pathOrURL: doc.fileUrl,
                fileExtension: doc.extension
            )
            let namedURL = FileManager.default.temporaryDirectory.appendingPathComponent(doc.filename)
            try? FileManager.default.removeItem(at: namedURL)
            try FileManager.default.moveItem(at: tempURL, to: namedURL)
            quickLookTarget = QuickLookItem(url: namedURL)
        } catch {
            showToast("Could not open: \(error.localizedDescription)")
        }
    }

    private func shareDocument(_ doc: DocumentItem) async {
        loadingPreviewId = doc.id
        defer { loadingPreviewId = nil }
        do {
            let tempURL = try await APIClient.shared.downloadToTemp(
                pathOrURL: doc.fileUrl,
                fileExtension: doc.extension
            )
            let namedURL = FileManager.default.temporaryDirectory.appendingPathComponent(doc.filename)
            try? FileManager.default.removeItem(at: namedURL)
            try FileManager.default.moveItem(at: tempURL, to: namedURL)
            shareTarget = ShareableDocItem(url: namedURL)
        } catch {
            showToast("Could not prepare document for share: \(error.localizedDescription)")
        }
    }

    private func uploadPickedFiles(_ urls: [URL]) async {
        isUploading = true
        uploadCompletedCount = 0
        uploadTotalCount = urls.count
        defer {
            isUploading = false
            uploadCompletedCount = 0
            uploadTotalCount = 0
        }
        var uploaded = 0
        for url in urls {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            if (try? await APIClient.shared.uploadDocument(
                fileURL: url,
                folderName: docConfig?.folderName,
                drive: docConfig?.drive
            )) != nil {
                uploaded += 1
                uploadCompletedCount = uploaded
            }
        }
        if uploaded > 0 {
            showToast("Uploaded \(uploaded) document(s) to PC!")
            await loadSources()
            await loadDocuments()
        }
    }

    private func loadDocConfig() async {
        if let cfg = try? await APIClient.shared.getDocConfig() {
            docConfig = cfg
        }
    }

    private func scourPC() async {
        isScouring = true
        try? await APIClient.shared.scourDocuments()
        showToast("Scouring PC for documents...")

        while !Task.isCancelled {
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            if let st = try? await APIClient.shared.documentsStatus() {
                if !st.scanning {
                    if let newDocs = st.newDocs, newDocs > 0 {
                        showToast("Scour finished! Found \(newDocs) new document(s).")
                    } else {
                        showToast("Scour finished! Everything up to date.")
                    }
                    break
                }
            }
        }

        isScouring = false
        await loadSources()
        await loadDocuments()
    }

    private func loadSources() async {
        if let res = try? await APIClient.shared.listDocumentSources() {
            sources = res.sources
        }
    }

    private func loadDocuments() async {
        isLoading = true
        if let res = try? await APIClient.shared.listDocuments(
            category: category,
            sourceLabel: selectedSource,
            query: searchText.isEmpty ? nil : searchText,
            sort: sortOrder,
            view: docView
        ) {
            items = res.items
            totalDocCount = res.total
        }
        isLoading = false
    }

    private func toggleFavorite(_ doc: DocumentItem) async {
        let next = !doc.isFavorite
        try? await APIClient.shared.favoriteDocuments(ids: [doc.id], favorite: next)
        if docView == "favorites" && !next {
            items.removeAll { $0.id == doc.id }
        } else if let idx = items.firstIndex(where: { $0.id == doc.id }) {
            items[idx].isFavorite = next
        }
    }

    private func archiveSelected(archived: Bool) async {
        let ids = Array(selectedIds)
        try? await APIClient.shared.archiveDocuments(ids: ids, archived: archived)
        items.removeAll { selectedIds.contains($0.id) }
        selectedIds.removeAll()
        selectMode = false
    }

    private func trashSelected() async {
        let ids = Array(selectedIds)
        try? await APIClient.shared.trashDocuments(ids: ids)
        items.removeAll { selectedIds.contains($0.id) }
        selectedIds.removeAll()
        selectMode = false
    }

    private func restoreSelected() async {
        let ids = Array(selectedIds)
        try? await APIClient.shared.restoreDocuments(ids: ids)
        items.removeAll { selectedIds.contains($0.id) }
        selectedIds.removeAll()
        selectMode = false
    }

    private func deleteSelected(fromDisk: Bool) async {
        let ids = Array(selectedIds)
        try? await APIClient.shared.deleteDocuments(ids: ids, deleteFromDisk: fromDisk)
        items.removeAll { selectedIds.contains($0.id) }
        selectedIds.removeAll()
        selectMode = false
    }

    private func showToast(_ msg: String) {
        toastMessage = msg
        Task {
            try? await Task.sleep(nanoseconds: 2_200_000_000)
            if toastMessage == msg { toastMessage = nil }
        }
    }

    private func iconFor(_ cat: String) -> String {
        switch cat {
        case "pdf": return "doc.richtext.fill"
        case "word": return "doc.text.fill"
        case "spreadsheet": return "tablecells.fill"
        case "presentation": return "rectangle.on.rectangle.angled"
        case "text": return "chevron.left.forwardslash.chevron.right"
        case "ebook": return "book.fill"
        case "archive": return "doc.zipper"
        default: return "doc.fill"
        }
    }

    private func colorFor(_ cat: String) -> Color {
        switch cat {
        case "pdf": return Color.lvRose
        case "word": return Color.lvPrimary
        case "spreadsheet": return Color.lvEmerald
        case "presentation": return Color.lvAmber
        case "text": return Color.lvCyan
        case "ebook": return Color.lvAccent
        default: return Color.lvMuted
        }
    }
}

private struct ActivityShareSheet: UIViewControllerRepresentable {
    let activityItems: [Any]

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: activityItems, applicationActivities: nil)
    }

    func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
}

private struct QuickLookPreviewSheet: UIViewControllerRepresentable {
    @Environment(\.dismiss) private var dismiss
    let url: URL

    func makeCoordinator() -> Coordinator { Coordinator(url: url, onDismiss: { dismiss() }) }

    func makeUIViewController(context: Context) -> UINavigationController {
        let ql = QLPreviewController()
        ql.dataSource = context.coordinator
        ql.navigationItem.rightBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .done,
            target: context.coordinator,
            action: #selector(Coordinator.closeTapped)
        )
        return UINavigationController(rootViewController: ql)
    }

    func updateUIViewController(_ uiViewController: UINavigationController, context: Context) {}

    final class Coordinator: NSObject, QLPreviewControllerDataSource {
        let url: URL
        let onDismiss: () -> Void
        init(url: URL, onDismiss: @escaping () -> Void) {
            self.url = url
            self.onDismiss = onDismiss
        }
        func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
        func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
            url as NSURL
        }
        @objc func closeTapped() {
            onDismiss()
        }
    }
}