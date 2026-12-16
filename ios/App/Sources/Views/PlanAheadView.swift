import SwiftUI

/// On the Plan tab: the holidays and bigger costs you added on the web, and when each fits.
struct PlanAheadSection: View {
    @EnvironmentObject private var ledger: Ledger

    var body: some View {
        Section {
            if let plan = ledger.planAhead {
                NavigationLink { PlanAheadView() } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(headline(plan)).bold()
                        Text(plan.costs.isEmpty
                             ? "Nothing planned yet. Add a holiday or a bigger cost on the web under Plan ahead."
                             : "\(plan.costs.count) planned · \(plan.costs.filter { $0.state == "fits" }.count) fit")
                            .font(.subheadline).foregroundStyle(.secondary)
                    }
                }
                ForEach(plan.costs.prefix(3)) { c in
                    PlanCostRow(cost: c, plan: plan)
                }
            } else if let error = ledger.planAheadError {
                Text("Plan ahead could not load: \(error)").foregroundStyle(.secondary)
            }
        } header: {
            Text("Holidays and bigger costs")
        }
    }

    private func headline(_ plan: PlanAhead) -> String {
        if let first = plan.firstRoom {
            return "\(Money.format(first.room_eur, "EUR")) free from \(PlanAhead.monthLabel(first.month))"
        }
        return plan.months.isEmpty ? "No forecast yet" : "No month ahead has room yet"
    }
}

struct PlanCostRow: View {
    let cost: PlanAhead.Cost
    let plan: PlanAhead

    private var tone: Color {
        switch cost.state {
        case "fits": return .green
        case "later": return .orange
        default: return .red
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                Image(systemName: cost.state == "fits" ? "checkmark.circle.fill" : "clock.fill").foregroundStyle(tone)
                Text(cost.title).bold()
                Spacer()
                Text(Money.format(cost.amount_eur, "EUR")).monospacedDigit()
            }
            Text(PlanAhead.fitLine(cost, money: { Money.format($0, "EUR") }))
                .font(.subheadline)
            Text([plan.kindLabel(cost.kind), cost.wanted_month.map { "wanted \(PlanAhead.monthLabel($0))" }, cost.status]
                    .compactMap { $0 }.joined(separator: " · "))
                .font(.caption).foregroundStyle(.secondary)
        }
    }
}

/// Plan ahead in full: what you start from, every planned cost, and the room month by month.
struct PlanAheadView: View {
    @EnvironmentObject private var ledger: Ledger
    @Environment(\.openURL) private var openURL

    var body: some View {
        List {
            if let plan = ledger.planAhead {
                Section {
                    EuroRow(label: "Free to spend now", value: plan.start_eur)
                    EuroRow(label: "Kept untouched (\(plan.buffer_months.formatted()) months of living costs)", value: plan.buffer_eur)
                    EuroRow(label: "Investing a month", value: plan.investPerMonth)
                } footer: {
                    if plan.firstRoom == nil && !plan.months.isEmpty {
                        Text("No month ahead has room: after tax, living costs and investing, free money stays below what you keep untouched. Each cost says how much less to invest a month to have it when you want it.")
                    }
                }
                Section("Planned") {
                    if plan.costs.isEmpty {
                        Text("Nothing planned yet.").foregroundStyle(.secondary)
                    }
                    ForEach(plan.costs) { c in PlanCostRow(cost: c, plan: plan) }
                    if let url = GlanceMath.webURL(ledger.glance?.web_url, path: "/plan") {
                        Button { openURL(url) } label: { Label("Add or change on the web", systemImage: "safari") }
                    }
                }
                Section {
                    ForEach(plan.months) { m in
                        HStack {
                            Text(PlanAhead.monthLabel(m.month))
                            Spacer()
                            VStack(alignment: .trailing, spacing: 2) {
                                Text(Money.format(m.room_eur, "EUR")).monospacedDigit().bold()
                                    .foregroundStyle(m.room_eur > 0 ? Color.green : Color.secondary)
                                Text("free after \(Money.format(m.free_eur, "EUR"))\(m.planned_eur > 0 ? " · planned \(Money.format(m.planned_eur, "EUR"))" : "")")
                                    .font(.caption).foregroundStyle(.secondary).monospacedDigit()
                            }
                        }
                    }
                } header: {
                    Text("Room month by month")
                } footer: {
                    Text("Room: what a month can pay without a later month dropping below what you keep untouched. From free to spend now, the invoices to come less their tax, living costs and investing.")
                }
                if !plan.done.isEmpty {
                    Section("Paid and dropped") {
                        ForEach(plan.done) { c in
                            HStack {
                                Text(c.title)
                                Spacer()
                                Text(Money.format(c.amount_eur, "EUR")).monospacedDigit().foregroundStyle(.secondary)
                                Text(c.status).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            } else if let error = ledger.planAheadError {
                Text("Plan ahead could not load: \(error)").foregroundStyle(.secondary)
            } else {
                ProgressView()
            }
        }
        .navigationTitle("Plan ahead")
        .refreshable { await ledger.reloadPlanAhead() }
        .task { await ledger.reloadPlanAhead() }
    }
}
