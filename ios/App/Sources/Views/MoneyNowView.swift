import SwiftUI

// Money now: what you have today, starting from the bank's own figures. Every number says where
// it comes from and when it is from. Today shows the four figures and anything to act on; the
// full view is one tap down. Every figure comes from nx_money_now, the same answer the web reads.

extension MoneyNowMath.Tone {
    var color: Color {
        switch self {
        case .good: return .green
        case .bad: return .red
        case .muted: return .secondary
        }
    }
}

/// An amount with its sign: plus and green for money in, minus and red for money out.
struct SignedAmount: View {
    let value: Double
    let currency: String
    var strong = false

    var body: some View {
        let s = MoneyNowMath.signed(value, currency)
        Text(s.text)
            .monospacedDigit()
            .fontWeight(strong ? .semibold : .regular)
            .foregroundStyle(s.tone.color)
    }
}

/// One figure on Today: a name, the amount and a line on what it is made of.
struct MoneyTile: View {
    let label: String
    let value: String
    var tone: MoneyNowMath.Tone? = nil
    var hint: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.caption).foregroundStyle(.secondary).lineLimit(2)
            Text(value)
                .font(.title3.bold()).monospacedDigit()
                .foregroundStyle(tone?.color ?? .primary)
                .minimumScaleFactor(0.6)
                .lineLimit(1)
            if let hint {
                Text(hint).font(.caption2).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 92, alignment: .topLeading)
        .padding(12)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14))
    }
}

/// The four figures: cash, the tax to set aside, free to spend now and once invoices are paid.
struct MoneyTiles: View {
    let data: MoneyNow

    var body: some View {
        let c = data.currency
        let due = MoneyNowMath.receivableDates(data.receivables).map { MoneyNowMath.when($0) }
        let free = MoneyNowMath.signed(data.free_to_spend, c)
        let after = MoneyNowMath.signed(data.free_after_receivables, c)
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
            MoneyTile(label: "Cash", value: Money.format(data.cash.rounded(), c),
                      hint: "\(data.accounts.filter(\.in_cash).count) accounts")
            MoneyTile(label: data.tax_label ?? "Tax to set aside", value: Money.format(data.tax_set_aside.rounded(), c),
                      hint: data.tax.computed_at.map { "Worked out \(MoneyNowMath.when($0))" })
            MoneyTile(label: "Free to spend now", value: MoneyNowMath.signed(data.free_to_spend.rounded(), c).text,
                      tone: free.tone == .bad ? .bad : .good,
                      hint: "Cash less tax and \(Money.format(data.fixed_left.rounded(), c)) fixed costs still due")
            MoneyTile(label: "Free once invoices are paid", value: MoneyNowMath.signed(data.free_after_receivables.rounded(), c).text,
                      tone: after.tone == .bad ? .bad : .good,
                      hint: due.isEmpty ? "No invoices outstanding"
                          : "\(Money.format((data.receivable ?? 0).rounded(), c)) due \(MoneyNowMath.joined(due))")
        }
    }
}

/// What needs you: tax pot alerts, invoices paid but still open in the books, out of date accounts.
struct MoneyNotes: View {
    @EnvironmentObject private var ledger: Ledger
    let data: MoneyNow

    var body: some View {
        ForEach(data.alerts ?? []) { alert in
            note {
                HStack(alignment: .top, spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(alert.title).font(.subheadline.weight(.semibold))
                        if let detail = alert.detail { Text(detail).font(.footnote).foregroundStyle(.secondary) }
                    }
                    Spacer()
                    Button("Done") { Task { await ledger.markAlertDone(alert.id) } }
                        .buttonStyle(.bordered)
                }
            }
        }
        if let paid = data.receivables_paid, !paid.isEmpty {
            let names = paid.map { "\($0.number ?? "invoice") (\($0.paid_on.map { MoneyNowMath.when($0) } ?? "paid"))" }
            note {
                Text("Paid into your bank, still open in the books: \(MoneyNowMath.joined(names)). They no longer count as still to come. Mark \(paid.count == 1 ? "it" : "them") paid in Moneybird.")
                    .font(.footnote)
            }
        }
        let stale = MoneyNowMath.stale(data.accounts)
        if !stale.labels.isEmpty {
            let one = stale.labels.count == 1
            note {
                Text("\(MoneyNowMath.joined(stale.labels)) \(one ? "is" : "are") out of date: last figure \(MoneyNowMath.when(stale.oldest)). Cash and free to spend count \(one ? "it" : "them") at that figure.")
                    .font(.footnote)
            }
        }
    }

    private func note<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        content()
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Theme.accent.opacity(0.6), lineWidth: 1))
    }
}

/// Money now in full: every account with its source and age, this month by your Notion Category,
/// business costs, the tax pot, tax, investments and net worth, and how fresh each feed is.
struct MoneyNowView: View {
    @EnvironmentObject private var ledger: Ledger
    @Environment(\.openURL) private var openURL

    var body: some View {
        List {
            if let data = ledger.moneyNow {
                content(data)
            } else if let problem = ledger.moneyNowError {
                ContentUnavailableView("Money now could not load", systemImage: "exclamationmark.triangle",
                                       description: Text(problem))
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle("Money now")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button { Task { await ledger.fetchBanks(force: true) } } label: {
                    if ledger.fetchingBanks { ProgressView() } else { Label("Fetch now", systemImage: "arrow.clockwise") }
                }
                .disabled(ledger.fetchingBanks)
            }
        }
        .refreshable { await ledger.reloadMoneyNow() }
    }

    @ViewBuilder private func content(_ data: MoneyNow) -> some View {
        let c = data.currency
        if let problem = ledger.moneyNowError {
            Section { Text(problem).font(.footnote).foregroundStyle(.red) }
        }

        Section {
            ForEach(data.accounts) { account in
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(account.label + (account.in_cash ? "" : " (not in cash)"))
                        Text("\(MoneyNowMath.balanceFrom(account.balance_from)) \(MoneyNowMath.when(account.as_of))")
                            .font(.caption)
                            .foregroundStyle(account.stale ? Color.orange : account.balance_from == "bank" ? Color.green : Color.secondary)
                    }
                    Spacer()
                    SignedAmount(value: account.balance, currency: c)
                }
            }
        } header: {
            Text("Accounts")
        } footer: {
            Text("Bank: the bank's own figure. From your transfers: the last figure plus every move seen on your other accounts since. Transactions: worked out from the lines Nexus has. Figures of \(MoneyNowMath.when(data.as_of)).")
        }

        Section {
            row("In") { SignedAmount(value: data.month.in, currency: c) }
            row("Out") { SignedAmount(value: -data.month.out, currency: c) }
            row("Net") { SignedAmount(value: data.month.in - data.month.out, currency: c, strong: true) }
            ForEach(data.month.groups) { group in
                VStack(alignment: .leading, spacing: 6) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(group.group)
                        Text("\(group.lines)").font(.caption).foregroundStyle(.secondary)
                        Spacer()
                        if group.in != 0 { SignedAmount(value: group.in, currency: c) }
                        if group.out != 0 { SignedAmount(value: -group.out, currency: c) }
                    }
                    GeometryReader { proxy in
                        ZStack(alignment: .leading) {
                            Capsule().fill(Color(.tertiarySystemFill))
                            Capsule().fill(Color.primary.opacity(0.7))
                                .frame(width: proxy.size.width * MoneyNowMath.outShare(data.month.groups, group))
                        }
                    }
                    .frame(height: 4)
                    .accessibilityHidden(true)
                }
                .padding(.vertical, 2)
            }
            if data.month.groups.isEmpty { Text("Nothing yet this month.").foregroundStyle(.secondary) }
        } header: {
            Text("This month")
        } footer: {
            Text("From \(MoneyNowMath.when(data.month.from)), by your Notion Category; moves between your own accounts left out.")
        }

        Section {
            row("This month") { Text(Money.format(data.business.month, c)).monospacedDigit() }
            row("This year") { Text(Money.format(data.business.year, c)).monospacedDigit() }
            row("Without a receipt") {
                Text("\(data.business.missing_receipts) (\(Money.format(data.business.missing_eur, c)))")
                    .monospacedDigit()
                    .foregroundStyle(data.business.missing_receipts > 0 ? Color.red : Color.green)
            }
            if data.business.missing_receipts > 0, let url = web("/documents") {
                Button("Add the missing receipts") { openURL(url) }
            }
        } header: {
            Text("Business costs")
        } footer: {
            Text("As the expense agent books them.")
        }

        Section {
            if data.wise_connected != true {
                Text("Connect Wise to see your tax jar here: paste a Wise API token in Settings on the web. When a client payment lands in Wise, Nexus says how much goes in the jar.")
                    .font(.footnote)
                if let url = web("/settings") { Button("Open Settings on the web") { openURL(url) } }
            } else if let pot = data.tax_pot {
                row("In the pot") { Text(pot.balance.map { Money.format($0, c) } ?? "no rate").monospacedDigit() }
                row("Needed") { Text(Money.format(pot.target, c)).monospacedDigit() }
                row("Still short") {
                    if pot.short > 0 { SignedAmount(value: -pot.short, currency: c) } else { Text("none").foregroundStyle(.green) }
                }
                ProgressView(value: MoneyNowMath.potShare(pot))
                Text("\(pot.jars.joined(separator: ", ")), \(MoneyNowMath.when(pot.as_of))").font(.caption).foregroundStyle(.secondary)
            } else {
                Text("No tax jar in Wise yet. Open a EUR jar named Tax in your Wise Business account; Nexus finds it on the next sync.")
                    .font(.footnote)
            }
        } header: {
            Text("Tax pot")
        } footer: {
            Text("The Wise jar that holds the tax to set aside.")
        }

        Section {
            row("Owed on income so far") { Text(data.tax.owed_to_date.map { Money.format($0, c) } ?? "not worked out").monospacedDigit() }
            row("By year end") { Text(data.tax.owed_year_end.map { Money.format($0, c) } ?? "not worked out").monospacedDigit() }
            row("File before") { Text(data.tax.file_before.map { MoneyNowMath.when($0) } ?? "not known") }
            if let url = web("/income") { Button("Income and tax in full") { openURL(url) } }
        } header: {
            Text(data.tax.year.map { "Tax \($0)" } ?? "Tax")
        }

        Section {
            ForEach(data.investment_rows ?? []) { item in
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.label)
                        Text(MoneyNowMath.when(item.as_of)).font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 2) {
                        if let eur = item.amount_eur { SignedAmount(value: eur, currency: c) } else { Text("no rate") }
                        if item.currency != c {
                            Text(Money.format(item.amount, item.currency)).font(.caption).foregroundStyle(.secondary).monospacedDigit()
                        }
                    }
                }
            }
            row("Net worth") { SignedAmount(value: data.net_worth, currency: c, strong: true) }
        } header: {
            Text("Investments and net worth")
        } footer: {
            if data.trend.count > 1, let first = data.trend.first, let last = data.trend.last {
                Text("Net worth: cash and investments, less tax to set aside. \(data.trend.count) daily snapshots; first \(Money.format(first.total.rounded(), c)) on \(MoneyNowMath.when(first.date)), latest \(Money.format(last.total.rounded(), c)).")
            } else {
                Text("Net worth: cash and investments, less tax to set aside.")
            }
        }

        Section {
            ForEach(data.fresh) { feed in
                HStack {
                    Text(feed.source)
                    Spacer()
                    if feed.status != "active" {
                        Text(feed.status).font(.caption.weight(.semibold)).foregroundStyle(.red)
                    }
                    Text(MoneyNowMath.when(feed.at)).foregroundStyle(.secondary)
                }
            }
        } header: {
            Text("How fresh")
        } footer: {
            Text("When each feed last brought in new figures. Opening Today fetches the bank again unless it was fetched a moment ago.")
        }
    }

    private func row<Value: View>(_ title: String, @ViewBuilder _ value: () -> Value) -> some View {
        HStack {
            Text(title)
            Spacer()
            value()
        }
    }

    private func web(_ path: String) -> URL? { GlanceMath.webURL(ledger.glance?.web_url, path: path) }
}
