import SwiftUI

// Look-through on the phone: the rings, and one tap down the table behind each slice, and one more
// tap down the bank lines behind a spending category. Every figure and word comes from nx_look,
// the same answer the web look-through reads, laid out by LookMath.

/// What was tapped: a slice of a ring, or a table picked from the list.
struct LookPick: Hashable, Identifiable {
    let topic: String
    let ring: String?
    let slice: String?
    let label: String?
    let amount: Double?
    var id: String { [topic, ring ?? "", slice ?? ""].joined(separator: ":") }

    init(topic: String) {
        self.topic = topic
        ring = nil
        slice = nil
        label = nil
        amount = nil
    }

    /// The table a slice opens, or nil when the slice has nothing behind it.
    init?(ring: String, slice: Glance.Slice) {
        guard let topic = LookMath.topic(for: ring, slice: slice.key) else { return nil }
        self.topic = topic
        self.ring = ring
        self.slice = slice.key
        label = slice.label
        amount = slice.amount
    }

    /// A slice of the living ring opens only its own categories.
    func table(in look: Look) -> Topic? {
        if ring == "living", let slice, let label, let amount {
            return LookMath.livingTopic(look, slice: Glance.Slice(key: slice, label: label, amount: amount))
        }
        return LookMath.topics(look).first { $0.key == topic }
    }
}

/// A ring with its legend, where every arc and every legend row opens what is behind it.
struct PickableRing: View {
    let ring: String
    let slices: [Glance.Slice]
    let centre: Double
    let caption: String
    let currency: String
    var size: CGFloat = 220
    var legend: [Glance.Slice]? = nil
    let onPick: (LookPick) -> Void
    @State private var selected: String?

    var body: some View {
        VStack(spacing: 16) {
            Ring(arcs: GlanceMath.arcs(slices), selected: selected, onPick: { key in
                guard let slice = slices.first(where: { $0.key == key }) else { return }
                pick(slice)
            }) {
                RingCentre(amount: centre, caption: caption, currency: currency)
            }
            .frame(width: size, height: size)
            LegendCard(slices: legend ?? slices, currency: currency) { slice in
                // The legend can carry the real amount where the ring draws a capped one.
                pick(slices.first { $0.key == slice.key } ?? slice)
            }
            Text("Tap a slice or a row to see what is behind it.")
                .font(.caption)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func pick(_ slice: Glance.Slice) {
        selected = slice.key
        if let p = LookPick(ring: ring, slice: slice) { onPick(p) }
    }
}

/// Look-through: the three rings and the list of tables, all one tap from the answer.
struct LookView: View {
    @EnvironmentObject private var ledger: Ledger
    @State private var onBudget = false
    @State private var picked: LookPick?

    var body: some View {
        ScrollView {
            if let look = ledger.look {
                VStack(alignment: .leading, spacing: 28) {
                    Text("Figures of \(LookMath.dayShort(look.facts.as_of, look.facts.as_of))\(look.facts.data_through.map { ", bank lines to \(LookMath.dayShort($0, look.facts.as_of))" } ?? "").")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                    ForEach(LookMath.rings(look, onBudget: onBudget)) { ring in
                        VStack(alignment: .leading, spacing: 12) {
                            HStack {
                                Text(ring.title).font(.headline)
                                Spacer()
                                if ring.key == "month" {
                                    Picker("Living costs", selection: $onBudget) {
                                        Text("As now").tag(false)
                                        Text("On budget").tag(true)
                                    }
                                    .pickerStyle(.segmented)
                                    .frame(maxWidth: 180)
                                }
                            }
                            PickableRing(ring: ring.key, slices: ring.slices, centre: ring.centre, caption: ring.caption,
                                         currency: ledger.baseCurrency, size: 200,
                                         legend: ring.key == "month" ? ledger.glance?.month.map { GlanceMath.monthLegend($0, onBudget: onBudget) } : nil) {
                                picked = $0
                            }
                        }
                    }
                    VStack(alignment: .leading, spacing: 0) {
                        Text("Every table").font(.headline).padding(.bottom, 8)
                        ForEach(LookMath.topics(look)) { topic in
                            Button { picked = LookPick(topic: topic.key) } label: {
                                HStack {
                                    Text(topic.label).foregroundStyle(Color.primary)
                                    Spacer()
                                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                                }
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            Divider()
                        }
                    }
                }
                .padding(20)
            } else if let problem = ledger.lookError {
                ContentUnavailableView("The look-through could not load", systemImage: "exclamationmark.triangle",
                                       description: Text(problem))
            } else {
                ProgressView().padding(.top, 120)
            }
        }
        .navigationTitle("Look-through")
        .navigationDestination(item: $picked) { TopicView(pick: $0) }
        .refreshable { await ledger.reloadLook() }
        .task { if ledger.look == nil { await ledger.reloadLook() } }
    }
}

/// One table of the look-through. A row about a spending category opens its bank lines.
struct TopicView: View {
    @EnvironmentObject private var ledger: Ledger
    let pick: LookPick

    var body: some View {
        Group {
            if let look = ledger.look, let topic = pick.table(in: look) {
                List {
                    Section {
                        ForEach(topic.rows) { row in
                            if let category = row.category {
                                NavigationLink {
                                    CategoryLinesView(category: category, from: look.facts.settings.window_from, today: look.facts.as_of)
                                } label: { TopicRowView(row: row) }
                            } else {
                                TopicRowView(row: row)
                            }
                        }
                    } header: {
                        HStack {
                            Text(topic.cols[0])
                            Spacer()
                            Text(topic.cols[2])
                        }
                    } footer: {
                        Text(topic.note)
                    }
                }
                .listStyle(.insetGrouped)
                .navigationTitle(topic.title)
            } else if let problem = ledger.lookError {
                ContentUnavailableView("The look-through could not load", systemImage: "exclamationmark.triangle",
                                       description: Text(problem))
            } else if ledger.look != nil {
                ContentUnavailableView("Nothing behind this yet", systemImage: "tray")
            } else {
                ProgressView()
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                NavigationLink("All tables") { LookView() }
            }
        }
        .refreshable { await ledger.reloadLook() }
        .task { if ledger.look == nil { await ledger.reloadLook() } }
    }
}

struct TopicRowView: View {
    let row: TopicRow

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(row.label)
                if !row.detail.isEmpty {
                    Text(row.detail).font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer()
            Text(row.amount)
                .monospacedDigit()
                .fontWeight(row.label == "Total" || row.label == "Yours" ? .semibold : .regular)
                .foregroundStyle(row.amount.hasPrefix("\u{2212}") ? Color.red : Color.primary)
                .multilineTextAlignment(.trailing)
        }
    }
}

/// The bank lines of one spending category, by month, newest first. A tap opens the line's tags.
struct CategoryLinesView: View {
    @EnvironmentObject private var ledger: Ledger
    let category: String
    let from: String
    let today: String
    @State private var tagging: Transaction?

    private struct MonthLines: Identifiable {
        let month: String
        let lines: [Transaction]
        var id: String { month }
    }

    private var months: [MonthLines] {
        let lines = ledger.lines(category: category, from: from)
        let keys = Array(Set(lines.map { String($0.booked_on.prefix(7)) })).sorted(by: >)
        return keys.map { key in MonthLines(month: key, lines: lines.filter { $0.booked_on.hasPrefix(key) }) }
    }

    var body: some View {
        List {
            if months.isEmpty {
                Text("No lines in this category since \(LookMath.dayShort(from, today)).").foregroundStyle(.secondary)
            }
            ForEach(months) { month in
                Section {
                    ForEach(month.lines) { line in
                        Button { if line.split != true { tagging = line } } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(line.merchant ?? line.category).foregroundStyle(Color.primary)
                                    Text(LookMath.day(line.booked_on, today)).font(.caption).foregroundStyle(.secondary)
                                }
                                Spacer()
                                SignedAmount(value: line.amount, currency: line.currency)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                } header: {
                    HStack {
                        Text(LookMath.monthName(month.month + "-01") + (month.month.prefix(4) == today.prefix(4) ? "" : " \(month.month.prefix(4))"))
                        Spacer()
                        Text(LookMath.eur0(month.lines.reduce(0) { $0 - $1.amount })).monospacedDigit()
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(category)
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $tagging) { line in
            TagLineForm(lineId: line.id, shop: line.merchant ?? line.category,
                        amount: Money.format(line.outflow, line.currency), date: line.booked_on)
        }
    }
}
