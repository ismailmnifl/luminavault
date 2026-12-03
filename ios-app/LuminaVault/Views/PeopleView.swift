import SwiftUI

struct PeopleView: View {
    let pcOnline: Bool
    let onSearchSmart: (String) -> Void

    @State private var people: [PersonCluster] = []
    @State private var isLoading = false

    @State private var renamingPerson: PersonCluster? = nil
    @State private var newNameText = ""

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

    var body: some View {
        NavigationStack {
            ScrollView {
                if !pcOnline {
                    VStack(spacing: 12) {
                        Image(systemName: "wifi.slash")
                            .font(.system(size: 38))
                            .foregroundStyle(.secondary)
                        Text("PC is Offline")
                            .font(.headline)
                        Text("Connect Tailscale to browse People & Smart AI Folders.")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    .padding(.top, 100)
                } else {
                    VStack(alignment: .leading, spacing: 20) {
                        if isLoading && people.isEmpty {
                            ProgressView("Loading people...")
                                .frame(maxWidth: .infinity)
                                .padding(.top, 40)
                        } else if people.isEmpty {
                            VStack(spacing: 10) {
                                Image(systemName: "person.2.crop.square.stack")
                                    .font(.system(size: 36))
                                    .foregroundStyle(.indigo)
                                Text("No face folders yet")
                                    .font(.subheadline.weight(.semibold))
                                Text("Run the AI Indexer on your Windows PC to group faces automatically.")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .multilineTextAlignment(.center)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(24)
                            .background(Color(white: 0.08))
                            .clipShape(RoundedRectangle(cornerRadius: 22))
                        } else {
                            LazyVGrid(columns: [GridItem(.flexible(), spacing: 14), GridItem(.flexible(), spacing: 14)], spacing: 14) {
                                ForEach(people) { person in
                                    NavigationLink(destination: PersonDetailView(person: person)) {
                                        personCard(person)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }

                        // Smart AI Categories
                        VStack(alignment: .leading, spacing: 12) {
                            HStack(spacing: 6) {
                                Image(systemName: "sparkles")
                                    .foregroundStyle(.indigo)
                                Text("SMART AI FOLDERS")
                                    .font(.caption2.weight(.bold))
                                    .foregroundStyle(.secondary)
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
                                            .background(Color(white: 0.11))
                                            .foregroundStyle(.white)
                                            .overlay(Capsule().stroke(Color.white.opacity(0.08), lineWidth: 1))
                                            .clipShape(Capsule())
                                    }
                                }
                            }
                        }
                        .padding(16)
                        .background(Color(white: 0.08))
                        .clipShape(RoundedRectangle(cornerRadius: 22))
                    }
                    .padding(16)
                }
            }
            .background(Color.black.ignoresSafeArea())
            .navigationTitle("People")
            .navigationBarTitleDisplayMode(.inline)
            .refreshable {
                await loadPeople()
            }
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
        }
    }

    private func personCard(_ person: PersonCluster) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            ZStack(alignment: .bottomTrailing) {
                AuthAsyncImage(pathOrURL: person.avatarUrl)
                    .aspectRatio(1, contentMode: .fill)
                    .clipShape(RoundedRectangle(cornerRadius: 18))

                Text("\(person.photoCount)")
                    .font(.caption2.weight(.bold))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(.ultraThinMaterial)
                    .foregroundStyle(.white)
                    .clipShape(Capsule())
                    .padding(8)
            }

            HStack {
                Text(person.name)
                    .font(.caption.weight(.bold))
                    .foregroundStyle(.white)
                    .lineLimit(1)
                Spacer()
                Button {
                    newNameText = person.isNamed ? person.name : ""
                    renamingPerson = person
                } label: {
                    Image(systemName: "pencil")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .padding(4)
                }
            }
            .padding(.horizontal, 4)
        }
        .padding(10)
        .background(Color(white: 0.08))
        .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.white.opacity(0.07), lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 22))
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
}

struct PersonDetailView: View {
    let person: PersonCluster
    @State private var items: [MediaItem] = []
    @State private var isLoading = true
    @State private var lightboxItem: MediaItem? = nil

    var body: some View {
        ScrollView {
            if isLoading {
                ProgressView()
                    .padding(.top, 60)
            } else {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 3), count: 3), spacing: 3) {
                    ForEach(items) { item in
                        GeometryReader { geo in
                            AuthAsyncImage(pathOrURL: item.thumbUrl)
                                .frame(width: geo.size.width, height: geo.size.width)
                                .clipped()
                        }
                        .aspectRatio(1, contentMode: .fit)
                        .onTapGesture { lightboxItem = item }
                    }
                }
            }
        }
        .background(Color.black.ignoresSafeArea())
        .navigationTitle(person.name)
        .navigationBarTitleDisplayMode(.inline)
        .fullScreenCover(item: $lightboxItem) { item in
            MediaLightboxView(items: items, initialItem: item) { deletedId in
                items.removeAll { $0.id == deletedId }
            }
        }
        .task {
            if let res = try? await APIClient.shared.listMedia(personId: person.id, limit: 250) {
                items = res.items
            }
            isLoading = false
        }
    }
}

// Simple wrapping FlowLayout for Smart AI Pills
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