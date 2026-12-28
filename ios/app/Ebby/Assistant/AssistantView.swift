import SwiftUI

/// The ebby tab: one conversation with ebby. You ask; it answers in a line and a sentence or two, and drafts any change
/// as a card that waits for Do it. After a bank sync it posts here what it did on its own: the payees it sorted, each
/// with Undo, and what it put in things to check.
struct AssistantView: View {
    @Environment(API.self) private var api
    @State private var chat: Chat?
    @State private var draft = ""
    /// What you just sent, shown until the conversation comes back with it.
    @State private var sending: String?
    /// What ebby is doing while it answers ("Searching your payments…"), and its answer as it's written.
    @State private var status: String?
    @State private var reply = ""
    @State private var busy = false
    @State private var error: String?

    private let suggestions = ["Where did my money go this month?", "Can I afford a 900 € trip?", "What's left for the rest of the month?"]

    var body: some View {
        NavigationStack {
            content
                .navigationTitle("ebby")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        NavigationLink { MemoryView() } label: { Image(systemName: "brain") }
                            .accessibilityLabel("What ebby remembers")
                    }
                }
        }
        .task(id: api.version) { if !busy { await load() } }
    }

    @ViewBuilder private var content: some View {
        if let chat {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 16) {
                        if chat.items.isEmpty && sending == nil { empty }
                        ForEach(Array(chat.items.enumerated()), id: \.offset) { _, item in row(item) }
                        if let sending {
                            Mine(text: sending)
                            if reply.isEmpty {
                                Label { Text(status ?? "Thinking…") } icon: { ProgressView() }
                                    .font(.subheadline).foregroundStyle(.secondary)
                            } else {
                                Reply(text: reply)
                            }
                        }
                        if let error { Text(error).font(.footnote).foregroundStyle(.red) }
                        Color.clear.frame(height: 1).id("end")
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                }
                .defaultScrollAnchor(.bottom)
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: chat.items.count) { proxy.scrollTo("end", anchor: .bottom) }
                .onChange(of: reply) { proxy.scrollTo("end", anchor: .bottom) }
                .onChange(of: sending) { withAnimation { proxy.scrollTo("end", anchor: .bottom) } }
            }
            .background(Color(.systemGroupedBackground))
            .safeAreaInset(edge: .bottom) { composer(ai: chat.ai ?? true) }
        } else if let error {
            ContentUnavailableView("Can't reach ebby", systemImage: "wifi.slash", description: Text(error))
        } else {
            ProgressView()
        }
    }

    /// A new conversation: what ebby is for, and a few questions to start with.
    private var empty: some View {
        VStack(alignment: .leading, spacing: 12) {
            Reply(headline: "Ask ebby about your money",
                  body: "Where it went, what's left, whether you can afford something. It can change things for you too, once you say yes.")
            ForEach(suggestions, id: \.self) { s in
                Button(s) { Task { await send(s) } }
                    .buttonStyle(.bordered).buttonBorderShape(.capsule)
                    .disabled(busy || chat?.ai == false)
            }
        }
        .padding(.top, 8)
    }

    @ViewBuilder private func row(_ item: ChatItem) -> some View {
        switch item {
        case .me(let text): Mine(text: text)
        case .bot(let text): Reply(text: text)
        case .note(let text):
            Text(Self.note(text)).font(.footnote).foregroundStyle(.secondary)
                .frame(maxWidth: .infinity).multilineTextAlignment(.center)
        case .action(let a): ActionCard(action: a, busy: busy) { yes in await decide(a, yes) }
        case .post(let p): PostView(post: p, busy: busy) { s in await undo(s) }
        }
    }

    /// "I confirmed: … Result: Done." reads as its result; a cancel as "Cancelled: …".
    private static func note(_ text: String) -> String {
        if let r = text.range(of: "Result: "), text.hasPrefix("I confirmed: ") { return String(text[r.upperBound...]) }
        return text.hasPrefix("I cancelled: ") ? "Cancelled: " + text.dropFirst("I cancelled: ".count) : text
    }

    private func composer(ai: Bool) -> some View {
        HStack(spacing: 8) {
            TextField(ai ? "Ask ebby" : "ebby needs a Claude key, in Settings on the web", text: $draft)
                .submitLabel(.send)
                .onSubmit { Task { await send(draft) } }
                .padding(.horizontal, 16)
                .padding(.vertical, 11)
                .background(Color(.secondarySystemGroupedBackground), in: Capsule())
            Button { Task { await send(draft) } } label: {
                Image(systemName: "arrow.up").font(.body.weight(.semibold)).frame(width: 30, height: 30)
            }
            .buttonStyle(.borderedProminent)
            .buttonBorderShape(.circle)
            .disabled(draft.trimmingCharacters(in: .whitespaces).isEmpty || busy)
            .accessibilityLabel("Send")
        }
        .disabled(!ai)
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
    }

    private func load() async {
        do {
            chat = try await api.get("/api/assistant", as: Chat.self)
        } catch {
            if chat == nil { self.error = error.localizedDescription }
        }
    }

    private func send(_ text: String) async {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !busy else { return }
        draft = ""; error = nil; status = nil; reply = ""
        busy = true
        withAnimation(.snappy) { sending = text }
        do {
            try await api.events("/api/assistant/chat/stream", body: ChatIn(text: text), as: ChatEvent.self) { e in
                switch e.type {
                case "text": reply += e.text ?? ""
                // Looking something up: what it wrote before is only a preamble.
                case "status": status = e.text; reply = ""
                case "done": if let items = e.items, let c = chat { chat = Chat(conversation: c.conversation, items: items, ai: c.ai) }
                case "error": error = e.text
                default: break
                }
            }
        } catch {
            self.error = error.localizedDescription
        }
        // On an error the message is kept on the server all the same: show the conversation as it stands.
        if error != nil { await load() }
        sending = nil; status = nil; reply = ""
        busy = false
    }

    private func decide(_ a: ChatAction, _ yes: Bool) async {
        busy = true
        defer { busy = false }
        do {
            let next = try await api.send("POST", "/api/assistant/actions/\(a.id)/\(yes ? "confirm" : "cancel")", body: NoBody(), as: Chat.self)
            withAnimation(.snappy) { chat = Chat(conversation: next.conversation, items: next.items, ai: chat?.ai) }
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func undo(_ s: ChatPost.Sorted) async {
        busy = true
        defer { busy = false }
        do {
            _ = try await api.send("POST", "/api/assistant/sorted/undo", body: UndoSorted(service: s.service), as: AgentSortedList.self)
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// What you wrote, on the right.
private struct Mine: View {
    let text: String
    var body: some View {
        HStack {
            Spacer(minLength: 56)
            Text(text)
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .foregroundStyle(Color(.systemBackground))
                .background(Color.accentColor, in: RoundedRectangle(cornerRadius: 20))
        }
    }
}

/// What ebby says: a short first line as the headline, then a sentence or two.
private struct Reply: View {
    let headline: String?
    let body_: String

    init(headline: String, body: String) { self.headline = headline; self.body_ = body }

    init(text: String) {
        let lines = text.split(separator: "\n", omittingEmptySubsequences: true).map { $0.trimmingCharacters(in: .whitespaces) }
        if let first = lines.first, first.count <= 64, lines.count > 1 {
            headline = first; body_ = lines.dropFirst().joined(separator: "\n")
        } else {
            headline = nil; body_ = lines.joined(separator: "\n")
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let headline { Text(headline).font(.title3.weight(.bold)) }
            if !body_.isEmpty { Text(body_) }
        }
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A white card on the grouped background, as ebby's cards are.
private struct Card<Content: View>: View {
    @ViewBuilder let content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 10) { content }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 26))
    }
}

/// A change ebby drafted. Nothing happens until Do it.
private struct ActionCard: View {
    let action: ChatAction
    let busy: Bool
    let decide: (Bool) async -> Void

    var body: some View {
        Card {
            Label(action.summary, systemImage: action.status == "done" ? "checkmark.circle.fill" : "pencil")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(action.status == "pending" || action.status == "done" ? Color.accentColor : .secondary)
            if let detail = action.detail { Text(detail).font(.subheadline).foregroundStyle(.secondary) }
            if action.status == "pending" {
                HStack {
                    Button("Do it") { Task { await decide(true) } }.buttonStyle(.borderedProminent)
                    Button("Not now") { Task { await decide(false) } }.buttonStyle(.bordered)
                }
                .buttonBorderShape(.capsule)
                .disabled(busy)
            } else {
                Text(["done": "Done", "cancelled": "Not done"][action.status] ?? "Not confirmed in time")
                    .font(.footnote).foregroundStyle(.secondary)
            }
        }
    }
}

/// What ebby did on its own after a sync: when, what it says, what it sorted (each with Undo), and what it asks.
private struct PostView: View {
    let post: ChatPost
    let busy: Bool
    let undo: (ChatPost.Sorted) async -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(Self.when(post.at)).font(.caption).foregroundStyle(.secondary).frame(maxWidth: .infinity)
            Reply(headline: post.headline, body: post.text)
            if !post.sorted.isEmpty {
                Card {
                    Label("Done for you", systemImage: "checkmark").font(.subheadline.weight(.semibold)).foregroundStyle(Color.accentColor)
                    ForEach(post.sorted) { s in
                        Divider()
                        HStack(spacing: 12) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(s.service).lineLimit(1)
                                Text(s.label).font(.footnote).foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 8)
                            if s.undone {
                                Text("Undone").font(.footnote).foregroundStyle(.secondary)
                            } else {
                                Button("Undo") { Task { await undo(s) } }
                                    .buttonStyle(.bordered).buttonBorderShape(.capsule).controlSize(.small)
                                    .disabled(busy)
                            }
                        }
                    }
                }
            }
            if !post.checks.isEmpty {
                Card {
                    Label(post.checks.count == 1 ? "1 thing to check" : "\(post.checks.count) things to check", systemImage: "questionmark.circle")
                        .font(.subheadline.weight(.semibold)).foregroundStyle(.orange)
                    ForEach(post.checks, id: \.self) { c in
                        Divider()
                        VStack(alignment: .leading, spacing: 2) {
                            Text(c.title)
                            if let detail = c.detail { Text(detail).font(.footnote).foregroundStyle(.secondary) }
                        }
                    }
                    NavigationLink { QuestionsView() } label: { Text("Check them").frame(maxWidth: .infinity) }
                        .buttonStyle(.borderedProminent).buttonBorderShape(.capsule)
                        .padding(.top, 4)
                }
            }
        }
    }

    /// "Today, 07:12", or the day for an older post.
    private static func when(_ iso: String) -> String {
        guard let date = ISO8601DateFormatter().date(from: iso) else { return "" }
        if Calendar.current.isDateInToday(date) { return "Today, " + date.formatted(date: .omitted, time: .shortened) }
        return date.formatted(.dateTime.weekday(.abbreviated).day().month().hour().minute())
    }
}
