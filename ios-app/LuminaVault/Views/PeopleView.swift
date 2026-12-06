import SwiftUI

struct PeopleView: View {
    let pcOnline: Bool
    let onSearchSmart: (String) -> Void

    @ObservedObject var config = AppConfig.shared
    @State private var people: [PersonCluster] = []
    @State private var isLoading = false
    @State private var isReclustering = false

    @State private var renamingPerson: PersonCluster? = nil
    @State private var newNameText = ""
    @State private var deletingPerson: PersonCluster? = nil

    @State private var mergeMode = false
    @State private var mergeSource: PersonCluster? = nil
    @State private var selectMode = false
    @State private var selectedIds: Set<Int> = []
    @State private var showRemoveFacesConfirm = false

    private let smartCategories: [(String, String)] = [
        ("Dogs", "dog"),
        ("Cats", "cat"),
        ("Animals", "animal"),
        ("Cars", "car"),
        ("Beaches", "beach ocean"),
        ("Food", "food meal"),
        ("Receipts", "receipt document screenshot"),
        ("Nature", "mountain trees sky")
    ]

    private var sortedPeople: [PersonCluster] {
        config.peopleSort.sorted(people)
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                topHeaderBar

                if !pcOnline {
                    OfflinePCView(subtitle: "Connect Tailscale to browse People & Smart AI Folders.")
                } else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 18) {
                            quickActionButtons

                            if selectMode {
                                HStack(spacing: 10) {
                                    Text("\(selectedIds.count) selected")
                                        .font(.caption.weight(.bold))
                                        .foregroundStyle(Color.lvPrimary)
                                    Spacer()
                                    Button(selectedIds.count == sortedPeople.count ? "Deselect" : "All") {
                                        if selectedIds.count == sortedPeople.count {
                                            selectedIds.removeAll()
                                        } else {
                                            selectedIds = Set(sortedPeople.map { $0.id })
                                        }
                                    }
                                    .font(.caption.weight(.semibold))

                                    Button("Remove Faces") {
                                        showRemoveFacesConfirm = true
                                    }
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(Color.lvRose)
                                    .disabled(selectedIds.isEmpty)

                                    Button("Done") {
                                        selectMode = false
                                        selectedIds.removeAll()
                                    }
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(Color.lvText)
                                }
                                .padding(.horizontal, 14)
                                .padding(.vertical, 11)
                                .background(Color.lvPrimary.opacity(0.14))
                                .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.lvPrimary.opacity(0.35), lineWidth: 1))
                                .clipShape(RoundedRectangle(cornerRadius: 14))
                            }

                            if mergeMode {
                                HStack(spacing: 10) {
                                    Image(systemName: "arrow.triangle.merge")
                                        .foregroundStyle(Color.lvPrimary)
                                    Text(mergeSource == nil
                                         ? "Tap the first face to merge"
                                         : "Tap who to merge \"\(mergeSource!.name)\" into")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(Color.lvText)
                                    Spacer()
                                    Button("Cancel") {
                                        mergeMode = false
                                        mergeSource = nil
                                    }
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(Color.lvRose)
                                }
                                .padding(.horizontal, 14)
                                .padding(.vertical, 11)
                                .background(Color.lvPrimary.opacity(0.14))
                                .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.lvPrimary.opacity(0.35), lineWidth: 1))
                                .clipShape(RoundedRectangle(cornerRadius: 14))
                            }

                            if isLoading && people.isEmpty {
                                LazyVGrid(
                                    columns: [GridItem(.flexible(), spacing: 14), GridItem(.flexible(), spacing: 14)],
                                    spacing: 16
                                ) {
                                    ForEach(0..<6, id: \.self) { _ in
                                        VStack(alignment: .leading, spacing: 8) {
                                            RoundedRectangle(cornerRadius: 18)
                                                .fill(Color.lvSurface)
                                                .aspectRatio(1, contentMode: .fit)
                                            RoundedRectangle(cornerRadius: 6)
                                                .fill(Color.lvSurface)
                                                .frame(height: 14)
                                                .padding(.trailing, 40)
                                        }
                                        .opacity(0.75)
                                    }
                                }
                            } else if sortedPeople.isEmpty {
                                VStack(spacing: 10) {
                                    Image(systemName: "person.2.crop.square.stack")
                                        .font(.system(size: 36))
                                        .foregroundStyle(Color.lvPrimary)
                                    Text("No face folders yet")
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(Color.lvText)
                                    Text("Run the AI Indexer on your Windows PC to group faces automatically.")
                                        .font(.caption)
                                        .foregroundStyle(Color.lvMuted)
                                        .multilineTextAlignment(.center)
                                }
                                .frame(maxWidth: .infinity)
                                .padding(24)
                                .background(Color.lvCard)
                                .overlay(RoundedRectangle(cornerRadius: 18).stroke(Color.lvBorder, lineWidth: 1))
                                .clipShape(RoundedRectangle(cornerRadius: 18))
                            } else {
                                LazyVGrid(
                                    columns: [GridItem(.flexible(), spacing: 14), GridItem(.flexible(), spacing: 14)],
                                    spacing: 18
                                ) {
                                    ForEach(sortedPeople) { person in
                                        if selectMode {
                                            Button {
                                                if selectedIds.contains(person.id) {
                                                    selectedIds.remove(person.id)
                                                } else {
                                                    selectedIds.insert(person.id)
                                                }
                                            } label: {
                                                personCard(person)
                                            }
                                            .buttonStyle(.plain)
                                        } else if mergeMode {
                                            Button {
                                                handleMergeTap(person)
                                            } label: {
                                                personCard(person)
                                            }
                                            .buttonStyle(.plain)
                                        } else {
                                            NavigationLink(
                                                destination: PersonDetailView(
                                                    person: person,
                                                    onChanged: {
                                                        Task { await loadPeople() }
                                                    }
                                                )
                                            ) {
                                                personCard(person)
                                            }
                                            .buttonStyle(.plain)
                                            .contextMenu {
                                                Button {
                                                    selectMode = true
                                                    selectedIds = [person.id]
                                                } label: {
                                                    Label("Select Multiple Faces", systemImage: "checkmark.circle")
                                                }

                                                Button {
                                                    newNameText = person.isNamed ? person.name : ""
                                                    renamingPerson = person
                                                } label: {
                                                    Label("Rename", systemImage: "pencil")
                                                }

                                                Button {
                                                    mergeMode = true
                                                    mergeSource = person
                                                } label: {
                                                    Label("Merge Into Another Face...", systemImage: "arrow.triangle.merge")
                                                }

                                                Button(role: .destructive) {
                                                    Task { await removeFacesOnly(ids: [person.id]) }
                                                } label: {
                                                    Label("Remove Face (Keep Photos)", systemImage: "person.crop.circle.badge.minus")
                                                }

                                                Button(role: .destructive) {
                                                    deletingPerson = person
                                                } label: {
                                                    Label("Delete All Photos", systemImage: "trash")
                                                }
                                            }
                                        }
                                    }
                                }
                            }

                            VStack(alignment: .leading, spacing: 12) {
                                HStack(spacing: 6) {
                                    Image(systemName: "sparkles")
                                        .foregroundStyle(Color.lvAccent)
                                    Text("SMART AI FOLDERS")
                                        .font(.caption2.weight(.bold))
                                        .foregroundStyle(Color.lvMuted)
                                }

                                FlowLayout(spacing: 8) {
                                    ForEach(smartCategories, id: \.0) { label, query in
                                        Button {
                                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
                                            onSearchSmart(query)
                                        } label: {
                                            Text(label)
                                                .font(.caption.weight(.semibold))
                                                .padding(.horizontal, 14)
                                                .padding(.vertical, 9)
                                                .background(Color.lvCard)
                                                .foregroundStyle(Color.lvText)
                                                .overlay(Capsule().stroke(Color.lvBorder, lineWidth: 1))
                                                .clipShape(Capsule())
                                        }
                                    }
                                }
                            }
                            .padding(16)
                            .background(Color.lvCard)
                            .overlay(RoundedRectangle(cornerRadius: 18).stroke(Color.lvBorder, lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 18))
                        }
                        .padding(.horizontal, 16)
                        .padding(.top, 4)
                        .padding(.bottom, 28)
                    }
                    .refreshable {
                        await loadPeople()
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.lvBg.ignoresSafeArea())
            .toolbar(.hidden, for: .navigationBar)
            .task {
                await loadPeople()
            }
            .alert("Name Person", isPresented: Binding(
                get: { renamingPerson != nil },
                set: { if !$0 { renamingPerson = nil } }
            )) {
                TextField("Enter name", text: $newNameText)
                Button("Save") {
                    if let p = renamingPerson {
                        Task { await rename(p) }
                    }
                }
                Button("Cancel", role: .cancel) { renamingPerson = nil }
            }
            .confirmationDialog(
                "Remove \(selectedIds.count) selected face(s)?",
                isPresented: $showRemoveFacesConfirm,
                titleVisibility: .visible
            ) {
                Button("Remove Faces Only (Keep All Photos)", role: .destructive) {
                    let ids = Array(selectedIds)
                    Task { await removeFacesOnly(ids: ids) }
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Your photos will remain untouched in your library. Only the face clusters will be removed.")
            }
            .confirmationDialog(
                "Delete all \(deletingPerson?.photoCount ?? 0) photo(s) of \(deletingPerson?.name ?? "this person")?",
                isPresented: Binding(
                    get: { deletingPerson != nil },
                    set: { if !$0 { deletingPerson = nil } }
                ),
                titleVisibility: .visible
            ) {
                Button("Delete Permanently from PC Disk", role: .destructive) {
                    if let p = deletingPerson {
                        Task { await deleteAllForPerson(p, fromDisk: true) }
                    }
                }
                Button("Remove from App Only (Keep on PC)") {
                    if let p = deletingPerson {
                        Task { await deleteAllForPerson(p, fromDisk: false) }
                    }
                }
                Button("Cancel", role: .cancel) { deletingPerson = nil }
            }
        }
    }

    private var topHeaderBar: some View {
        HStack(spacing: 14) {
            Text("People")
                .font(.system(size: 24, weight: .bold))
                .foregroundStyle(Color.lvText)

            Spacer()

            if pcOnline {
                Menu {
                    ForEach(PeopleSort.allCases) { option in
                        Button {
                            config.peopleSort = option
                        } label: {
                            Label(option.label, systemImage: config.peopleSort == option ? "checkmark" : option.icon)
                        }
                    }
                } label: {
                    Image(systemName: "arrow.up.arrow.down")
                        .font(.system(size: 17, weight: .medium))
                        .foregroundStyle(Color.lvText)
                        .padding(6)
                }
            }
        }
        .padding(.horizontal, 18)
        .padding(.top, 8)
        .padding(.bottom, 10)
    }

    private var quickActionButtons: some View {
        HStack(spacing: 10) {
            if !people.isEmpty {
                Button {
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    selectMode.toggle()
                    if !selectMode { selectedIds.removeAll() }
                    mergeMode = false
                    mergeSource = nil
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: selectMode ? "checkmark.circle.fill" : "checkmark.circle")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(selectMode ? Color.lvPrimary : Color.lvPrimary)
                        Text(selectMode ? "Done" : "Select")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvText)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity)
                    .background(selectMode ? Color.lvPrimary.opacity(0.16) : Color.lvCard.opacity(0.65))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(selectMode ? Color.lvPrimary : Color.lvBorder, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
                .buttonStyle(.plain)
            }

            if people.count >= 2 {
                Button {
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    mergeMode.toggle()
                    if !mergeMode { mergeSource = nil }
                    selectMode = false
                    selectedIds.removeAll()
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "arrow.triangle.merge")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(mergeMode ? Color.lvAmber : Color.lvPrimary)
                        Text(mergeMode ? "Cancel" : "Merge")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvText)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity)
                    .background(mergeMode ? Color.lvPrimary.opacity(0.16) : Color.lvCard.opacity(0.65))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(mergeMode ? Color.lvPrimary : Color.lvBorder, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
                .buttonStyle(.plain)
            }

            Button {
                UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                Task {
                    isReclustering = true
                    try? await APIClient.shared.reclusterPeople()
                    await loadPeople()
                    isReclustering = false
                }
            } label: {
                HStack(spacing: 6) {
                    if isReclustering {
                        ProgressView().scaleEffect(0.7)
                    } else {
                        Image(systemName: "arrow.triangle.2.circlepath")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.lvPrimary)
                    }
                    Text("Re-cluster")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Color.lvText)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .frame(maxWidth: .infinity)
                .background(Color.lvCard.opacity(0.65))
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.lvBorder, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 12))
            }
            .buttonStyle(.plain)
            .disabled(isReclustering)

            Menu {
                ForEach(PeopleSort.allCases) { option in
                    Button {
                        config.peopleSort = option
                    } label: {
                        Label(option.label, systemImage: config.peopleSort == option ? "checkmark" : option.icon)
                    }
                }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "line.3.horizontal.decrease")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Color.lvPrimary)
                    Text(config.peopleSort.label)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Color.lvText)
                        .lineLimit(1)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .frame(maxWidth: .infinity)
                .background(Color.lvCard.opacity(0.65))
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.lvBorder, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 12))
            }
        }
    }

    private func personCard(_ person: PersonCluster) -> some View {
        let isMergeSource = mergeSource?.id == person.id
        let isSelected = selectMode && selectedIds.contains(person.id)
        return VStack(alignment: .leading, spacing: 8) {
            Rectangle()
                .fill(Color.lvSurface)
                .aspectRatio(1, contentMode: .fit)
                .overlay(
                    AuthAsyncImage(pathOrURL: person.avatarUrl)
                )
                .clipped()
                .clipShape(RoundedRectangle(cornerRadius: 18))
                .overlay(
                    RoundedRectangle(cornerRadius: 18)
                        .stroke((isMergeSource || isSelected) ? Color.lvPrimary : Color.lvBorder.opacity(0.6), lineWidth: (isMergeSource || isSelected) ? 3 : 1)
                )
                .overlay(alignment: .topLeading) {
                    if selectMode {
                        Image(systemName: isSelected ? "checkmark.circle.fill" : "circle")
                            .font(.system(size: 22))
                            .foregroundStyle(isSelected ? Color.lvPrimary : .white.opacity(0.85))
                            .background(Circle().fill(isSelected ? Color.white : Color.black.opacity(0.35)))
                            .padding(8)
                    } else if isMergeSource {
                        Text("Selected")
                            .font(.system(size: 10, weight: .bold))
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(Color.lvPrimary)
                            .foregroundStyle(.white)
                            .clipShape(Capsule())
                            .padding(8)
                    }
                }

            HStack(spacing: 6) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(person.name)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.lvText)
                        .lineLimit(1)
                    Text("\(person.photoCount) \(person.photoCount == 1 ? "Item" : "Items")")
                        .font(.caption2)
                        .foregroundStyle(Color.lvMuted)
                }

                Spacer()

                if !mergeMode {
                    Button {
                        newNameText = person.isNamed ? person.name : ""
                        renamingPerson = person
                    } label: {
                        Image(systemName: "pencil")
                            .font(.caption)
                            .foregroundStyle(Color.lvMuted)
                            .padding(6)
                    }
                }
            }
            .padding(.horizontal, 2)
        }
    }

    private func handleMergeTap(_ person: PersonCluster) {
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        if let src = mergeSource {
            if src.id == person.id {
                mergeSource = nil
            } else {
                Task {
                    try? await APIClient.shared.mergePeople(sourceId: src.id, targetId: person.id)
                    UINotificationFeedbackGenerator().notificationOccurred(.success)
                    mergeSource = nil
                    mergeMode = false
                    await loadPeople()
                }
            }
        } else {
            mergeSource = person
        }
    }

    private func loadPeople() async {
        guard pcOnline else { return }
        isLoading = true
        if let res = try? await APIClient.shared.listPeople() {
            people = res.people
        }
        isLoading = false
    }

    private func rename(_ person: PersonCluster) async {
        let trimmed = newNameText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        try? await APIClient.shared.renamePerson(id: person.id, name: trimmed)
        renamingPerson = nil
        await loadPeople()
    }

    private func removeFacesOnly(ids: [Int]) async {
        guard !ids.isEmpty else { return }
        try? await APIClient.shared.removePeopleClusters(ids: ids)
        people.removeAll { ids.contains($0.id) }
        selectedIds.removeAll()
        selectMode = false
    }

    private func deleteAllForPerson(_ person: PersonCluster, fromDisk: Bool) async {
        try? await APIClient.shared.deletePersonMedia(id: person.id, deleteFromDisk: fromDisk)
        deletingPerson = nil
        await loadPeople()
    }
}

struct PersonDetailView: View {
    let person: PersonCluster
    var onChanged: (() -> Void)? = nil

    @Environment(\.dismiss) private var dismiss
    @State private var items: [MediaItem] = []
    @State private var sortOrder: MediaSort = .newest
    @State private var isLoading = true
    @State private var lightboxItem: MediaItem? = nil

    @State private var selectMode = false
    @State private var selectedIds: Set<Int> = []
    @State private var showDeleteSelectedConfirm = false
    @State private var showDeleteAllConfirm = false
    @State private var showTagPhoto = false
    @State private var showRenameAlert = false
    @State private var renameText = ""
    @State private var isChoosingCover = false
    @State private var displayName = ""
    @State private var currentAvatarUrl: String? = nil
    @State private var actionToast: String? = nil

    private var effectiveName: String {
        displayName.isEmpty ? person.name : displayName
    }

    var body: some View {
        VStack(spacing: 0) {
            if !selectMode {
                personHeaderCard
            }

            if isChoosingCover {
                HStack(spacing: 8) {
                    Image(systemName: "hand.tap.fill")
                        .foregroundStyle(Color.lvPrimary)
                    Text("Tap any photo below to set it as \(effectiveName)'s cover")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Color.lvText)
                    Spacer()
                    Button("Cancel") {
                        isChoosingCover = false
                    }
                    .font(.caption.weight(.bold))
                    .foregroundStyle(Color.lvPrimary)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .background(Color.lvPrimary.opacity(0.14))
            }

            if selectMode {
                HStack {
                    Text("\(selectedIds.count) selected")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(Color.lvPrimary)
                    Spacer()

                    Button(selectedIds.count == items.count ? "Deselect" : "All") {
                        if selectedIds.count == items.count {
                            selectedIds.removeAll()
                        } else {
                            selectedIds = Set(items.map { $0.id })
                        }
                    }
                    .font(.caption.weight(.semibold))
                    .padding(.trailing, 8)

                    Button("Copy") {
                        Task { await copyFirstSelected() }
                    }
                    .font(.caption.weight(.semibold))
                    .disabled(selectedIds.isEmpty)
                    .padding(.trailing, 8)

                    Button("Hide") {
                        Task { await hideSelectedToVault() }
                    }
                    .font(.caption.weight(.semibold))
                    .disabled(selectedIds.isEmpty)
                    .padding(.trailing, 8)

                    Button("Delete") {
                        showDeleteSelectedConfirm = true
                    }
                    .font(.caption.weight(.bold))
                    .foregroundStyle(Color.lvRose)
                    .disabled(selectedIds.isEmpty)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .background(Color.lvPrimary.opacity(0.14))
            }

            if isLoading {
                VStack {
                    Spacer()
                    ProgressView()
                    Spacer()
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if items.isEmpty {
                VStack(spacing: 10) {
                    Spacer()
                    Image(systemName: "photo")
                        .font(.largeTitle)
                        .foregroundStyle(Color.lvMuted)
                    Text("No photos remaining")
                        .font(.subheadline)
                        .foregroundStyle(Color.lvMuted)
                    Spacer()
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ScrollView {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 3), spacing: 6) {
                        ForEach(items) { item in
                            let checked = selectedIds.contains(item.id)
                            Rectangle()
                                .fill(Color.lvSurface)
                                .aspectRatio(1, contentMode: .fit)
                                .overlay(
                                    AuthAsyncImage(pathOrURL: item.thumbUrl)
                                )
                                .clipped()
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                                .overlay(alignment: .topTrailing) {
                                    if item.mediaType == "video" {
                                        Image(systemName: "play.circle.fill")
                                            .font(.system(size: 16))
                                            .foregroundStyle(.white)
                                            .shadow(radius: 3)
                                            .padding(5)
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
                                            .padding(4)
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
                                    RoundedRectangle(cornerRadius: 10)
                                        .stroke(checked ? Color.lvPrimary : Color.clear, lineWidth: 3)
                                )
                                .contentShape(Rectangle())
                                .onTapGesture {
                                    if selectMode {
                                        if checked { selectedIds.remove(item.id) } else { selectedIds.insert(item.id) }
                                    } else if isChoosingCover {
                                        isChoosingCover = false
                                        Task { await setCoverPhoto(item) }
                                    } else {
                                        lightboxItem = item
                                    }
                                }
                                .contextMenu {
                                    Button {
                                        Task { await setCoverPhoto(item) }
                                    } label: {
                                        Label("Set as Person Cover", systemImage: "person.crop.circle.badge.checkmark")
                                    }
                                }
                        }
                    }
                    .padding(.horizontal, 14)
                    .padding(.top, 8)
                }
            }
        }
        .overlay(alignment: .bottom) {
            if let toast = actionToast {
                Text(toast)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    .background(.ultraThinMaterial)
                    .clipShape(Capsule())
                    .padding(.bottom, 16)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.lvBg.ignoresSafeArea())
        .navigationTitle(effectiveName)
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            if displayName.isEmpty {
                displayName = person.name
                currentAvatarUrl = person.avatarUrl
            }
        }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                HStack(spacing: 12) {
                    Button {
                        showTagPhoto = true
                    } label: {
                        Image(systemName: "person.badge.plus")
                            .foregroundStyle(Color.lvPrimary)
                    }

                    Menu {
                        ForEach(MediaSort.allCases) { option in
                            Button {
                                sortOrder = option
                                Task { await loadMedia() }
                            } label: {
                                Label(option.label, systemImage: sortOrder == option ? "checkmark" : option.icon)
                            }
                        }
                    } label: {
                        Image(systemName: "arrow.up.arrow.down")
                            .foregroundStyle(Color.lvPrimary)
                    }

                    Button(selectMode ? "Done" : "Select") {
                        selectMode.toggle()
                        if !selectMode { selectedIds.removeAll() }
                    }
                    .font(.subheadline.weight(.semibold))

                    Menu {
                        Button {
                            renameText = effectiveName == "Unnamed" ? "" : effectiveName
                            showRenameAlert = true
                        } label: {
                            Label("Rename Person", systemImage: "pencil")
                        }
                        Button {
                            selectMode = false
                            isChoosingCover.toggle()
                        } label: {
                            Label("Choose Cover Photo", systemImage: "person.crop.circle.badge.checkmark")
                        }
                        Divider()
                        Button(role: .destructive) {
                            showDeleteAllConfirm = true
                        } label: {
                            Label("Delete All Photos of \(effectiveName)", systemImage: "trash")
                        }
                    } label: {
                        Image(systemName: "ellipsis.circle")
                            .foregroundStyle(Color.lvPrimary)
                    }
                }
            }
        }
        .sheet(isPresented: $showTagPhoto) {
            TagPersonPhotoSheet(person: person) {
                Task {
                    await loadMedia()
                    onChanged?()
                }
            }
        }
        .confirmationDialog("Delete \(selectedIds.count) selected item(s)?", isPresented: $showDeleteSelectedConfirm, titleVisibility: .visible) {
            Button("Delete Permanently from PC Disk", role: .destructive) {
                Task { await deleteSelected(fromDisk: true) }
            }
            Button("Remove from App Only (Keep on PC)") {
                Task { await deleteSelected(fromDisk: false) }
            }
            Button("Cancel", role: .cancel) {}
        }
        .alert("Rename Person", isPresented: $showRenameAlert) {
            TextField("Name", text: $renameText)
            Button("Save") {
                let trimmed = renameText.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !trimmed.isEmpty else { return }
                Task { await renameCurrentPerson(trimmed) }
            }
            Button("Cancel", role: .cancel) {}
        }
        .confirmationDialog("Delete ALL photos of \(effectiveName)?", isPresented: $showDeleteAllConfirm, titleVisibility: .visible) {
            Button("Delete Permanently from PC Disk", role: .destructive) {
                Task { await deleteAllForPerson(fromDisk: true) }
            }
            Button("Remove from App Only (Keep on PC)") {
                Task { await deleteAllForPerson(fromDisk: false) }
            }
            Button("Cancel", role: .cancel) {}
        }
        .fullScreenCover(item: $lightboxItem) { item in
            MediaLightboxView(items: items, initialItem: item) { deletedId in
                items.removeAll { $0.id == deletedId }
                onChanged?()
            }
        }
        .task {
            await loadMedia()
        }
    }

    private var personHeaderCard: some View {
        HStack(spacing: 12) {
            Group {
                if let avatar = currentAvatarUrl ?? person.avatarUrl {
                    AuthAsyncImage(pathOrURL: avatar)
                } else {
                    ZStack {
                        Color.lvSurface
                        Image(systemName: "person.fill")
                            .foregroundStyle(Color.lvMuted)
                    }
                }
            }
            .frame(width: 52, height: 52)
            .clipShape(Circle())
            .overlay(Circle().stroke(Color.lvBorder, lineWidth: 1))

            VStack(alignment: .leading, spacing: 2) {
                Text(effectiveName)
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(Color.lvText)
                    .lineLimit(1)
                Text("\(items.isEmpty ? person.photoCount : items.count) photo(s)")
                    .font(.caption2)
                    .foregroundStyle(Color.lvMuted)
            }

            Spacer()

            Button {
                renameText = effectiveName == "Unnamed" ? "" : effectiveName
                showRenameAlert = true
            } label: {
                Label("Rename", systemImage: "pencil")
                    .font(.caption2.weight(.bold))
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .background(Color.lvSurface)
                    .foregroundStyle(Color.lvText)
                    .clipShape(Capsule())
            }
            .buttonStyle(.plain)

            Button {
                selectMode = false
                isChoosingCover.toggle()
            } label: {
                Label("Cover", systemImage: "photo.on.rectangle")
                    .font(.caption2.weight(.bold))
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .background(isChoosingCover ? Color.lvPrimary : Color.lvPrimary.opacity(0.15))
                    .foregroundStyle(isChoosingCover ? .white : Color.lvPrimary)
                    .clipShape(Capsule())
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(Color.lvCard)
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(Color.lvBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .padding(.horizontal, 14)
        .padding(.top, 6)
        .padding(.bottom, 4)
    }

    private func renameCurrentPerson(_ newName: String) async {
        try? await APIClient.shared.renamePerson(id: person.id, name: newName)
        displayName = newName
        onChanged?()
        actionToast = "Renamed to \(newName)"
        try? await Task.sleep(nanoseconds: 1_800_000_000)
        actionToast = nil
    }

    private func loadMedia() async {
        isLoading = true
        if let res = try? await APIClient.shared.listMedia(personId: person.id, sort: sortOrder, limit: 250) {
            items = res.items
        }
        isLoading = false
    }

    private func setCoverPhoto(_ item: MediaItem) async {
        try? await APIClient.shared.setPersonCover(personId: person.id, mediaId: item.id)
        if let thumb = item.thumbUrl {
            currentAvatarUrl = thumb
        }
        onChanged?()
        actionToast = "Updated cover avatar!"
        try? await Task.sleep(nanoseconds: 1_800_000_000)
        actionToast = nil
    }

    private func deleteSelected(fromDisk: Bool) async {
        let ids = Array(selectedIds)
        guard !ids.isEmpty else { return }
        if (try? await APIClient.shared.deleteMedia(ids: ids, deleteFromDisk: fromDisk)) != nil {
            items.removeAll { selectedIds.contains($0.id) }
            selectedIds.removeAll()
            selectMode = false
            onChanged?()
        }
    }

    private func hideSelectedToVault() async {
        let ids = Array(selectedIds)
        for id in ids {
            try? await APIClient.shared.hideMediaItem(id: id)
        }
        items.removeAll { selectedIds.contains($0.id) }
        selectedIds.removeAll()
        selectMode = false
        onChanged?()
    }

    private func copyFirstSelected() async {
        guard let firstId = selectedIds.first,
              let item = items.first(where: { $0.id == firstId }),
              let fileUrl = item.fileUrl else { return }
        let sep = fileUrl.contains("?") ? "&" : "?"
        if let img = await APIClient.shared.loadImage(pathOrURL: "\(fileUrl)\(sep)web=1") {
            UIPasteboard.general.image = img
            actionToast = "Copied photo to clipboard!"
            try? await Task.sleep(nanoseconds: 1_800_000_000)
            actionToast = nil
        }
    }

    private func deleteAllForPerson(fromDisk: Bool) async {
        try? await APIClient.shared.deletePersonMedia(id: person.id, deleteFromDisk: fromDisk)
        onChanged?()
        dismiss()
    }
}

private struct TagPersonPhotoSheet: View {
    @Environment(\.dismiss) private var dismiss
    let person: PersonCluster
    let onTagged: () -> Void

    @State private var photos: [MediaItem] = []
    @State private var searchQuery = ""
    @State private var isLoading = true

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(Color.lvMuted)
                    TextField("Search library to tag...", text: $searchQuery)
                        .font(.subheadline)
                        .submitLabel(.search)
                        .onSubmit {
                            Task { await searchPhotos() }
                        }
                    if !searchQuery.isEmpty {
                        Button {
                            searchQuery = ""
                            Task { await searchPhotos() }
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .foregroundStyle(Color.lvMuted)
                        }
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 9)
                .background(Color.lvCard)
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.lvBorder, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 12))
                .padding(14)

                ScrollView {
                    if isLoading {
                        ProgressView("Loading photos...")
                            .padding(.top, 60)
                            .frame(maxWidth: .infinity)
                    } else if photos.isEmpty {
                        VStack(spacing: 8) {
                            Image(systemName: "photo")
                                .font(.title)
                                .foregroundStyle(Color.lvMuted)
                            Text("No photos found")
                                .font(.subheadline)
                                .foregroundStyle(Color.lvMuted)
                        }
                        .padding(.top, 60)
                        .frame(maxWidth: .infinity)
                    } else {
                        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 3), spacing: 6) {
                            ForEach(photos) { item in
                                Rectangle()
                                    .fill(Color.lvSurface)
                                    .aspectRatio(1, contentMode: .fit)
                                    .overlay(AuthAsyncImage(pathOrURL: item.thumbUrl))
                                    .clipShape(RoundedRectangle(cornerRadius: 10))
                                    .contentShape(Rectangle())
                                    .onTapGesture {
                                        Task {
                                            try? await APIClient.shared.tagFace(personId: person.id, mediaId: item.id)
                                            onTagged()
                                            dismiss()
                                        }
                                    }
                            }
                        }
                        .padding(.horizontal, 14)
                        .padding(.bottom, 14)
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.lvBg.ignoresSafeArea())
            .navigationTitle("Tag \(person.name)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Cancel") { dismiss() }
                }
            }
            .task {
                await searchPhotos()
            }
        }
    }

    private func searchPhotos() async {
        isLoading = true
        let q = searchQuery.trimmingCharacters(in: .whitespaces)
        if let res = try? await APIClient.shared.listMedia(
            mediaType: "photo",
            query: q.isEmpty ? nil : q,
            limit: 120
        ) {
            photos = res.items
        }
        isLoading = false
    }
}

struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let maxWidth = proposal.width ?? .infinity
        var height: CGFloat = 0
        var rowWidth: CGFloat = 0
        var rowHeight: CGFloat = 0

        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if rowWidth + size.width > maxWidth && rowWidth > 0 {
                height += rowHeight + spacing
                rowWidth = size.width + spacing
                rowHeight = size.height
            } else {
                rowWidth += size.width + spacing
                rowHeight = max(rowHeight, size.height)
            }
        }
        height += rowHeight
        return CGSize(width: maxWidth, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX
        var y = bounds.minY
        var rowHeight: CGFloat = 0

        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x + size.width > bounds.maxX && x > bounds.minX {
                x = bounds.minX
                y += rowHeight + spacing
                rowHeight = 0
            }
            subview.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
        }
    }
}