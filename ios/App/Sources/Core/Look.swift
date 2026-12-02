import Foundation

// Look-through: what is behind every ring. The answer of nx_look holds the glance (the same answer
// Today reads) and the facts behind it; LookMath lays those facts out as the three rings and the
// tables the web look-through shows, with the same rows and wording. UI-free, so it is checked
// without Xcode: ios/scripts/check-core.sh

/// A JSON object of numbers, read leniently: a field that is not a number is simply absent.
struct Figures: Decodable {
    let values: [String: Double]
    let rates: [Double]

    private struct Key: CodingKey {
        let stringValue: String
        var intValue: Int? { nil }
        init?(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { nil }
    }

    private struct Rate: Decodable { let rate: Double }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        var values: [String: Double] = [:]
        for key in c.allKeys {
            if let v = try? c.decode(Double.self, forKey: key) { values[key.stringValue] = v }
        }
        self.values = values
        rates = (Key(stringValue: "bracket_tax").flatMap { try? c.decode([Rate].self, forKey: $0) } ?? []).map(\.rate)
    }

    init(_ values: [String: Double], rates: [Double] = []) {
        self.values = values
        self.rates = rates
    }

    subscript(_ key: String) -> Double { values[key] ?? 0 }
    func has(_ key: String) -> Bool { values[key] != nil }
}

struct Look: Decodable {
    let version: Int
    let glance: Glance
    let facts: Facts

    struct Settings: Decodable {
        let window_from: String
        let window_to: String
        let average_months: Int
    }

    struct Account: Decodable {
        let label: String
        let kind: String
        let balance: Double
        let last_booked: String?
        let balance_from: String?
    }

    struct Receivable: Decodable {
        let number: String?
        let period: String?
        let hours: Double?
        let amount: Double
        let currency: String
        let amount_eur: Double?
        let due: String?
        let paid_on: String?
    }

    struct Investment: Decodable {
        let label: String
        let currency: String
        let amount: Double
        let amount_eur: Double?
        let rate: Double?
        let rate_date: String?
        let as_of: String?
        let positions: Int?
    }

    struct Hold: Decodable {
        let cash: Double
        let receivable: Double
        let investments: Double
        let hold: Double
        let tax: Double
        let yours: Double
        let tax_label: String?
        let tax_computed_at: String?
        let accounts: [Account]
        let receivables: [Receivable]
        let receivables_paid: [Receivable]?
        let investment_rows: [Investment]
    }

    struct Month: Decodable {
        let year: Int
        let billed: Double
        let tax: Double
        let business: Double
        let net: Double
        let hours: Double
        let target: Double?
        let living_now: Double
        let living_budget: Double
        let left_now: Double
        let left_budget: Double
        let short_now: Double?
        let short_budget: Double?
    }

    struct Category: Decodable {
        let category: String
        let `class`: String?
        let budget: Double?
        let avg: Double
        let mtd: Double
    }

    struct Spend: Decodable {
        let living_avg: Double
        let living_budget: Double
        let month_to_date: Double
        let classes: [String: Double]
        let categories: [Category]
    }

    struct Contract: Decodable {
        let client: String
        let end_date: String?
    }

    struct Invoice: Decodable {
        let number: String?
        let period: String?
        let paid: String?
        let due: String?
        let hours: Double?
        let amount_eur: Double?
        let status: String
        let lag_days: Int?
    }

    struct Assignment: Decodable {
        let forecast_year: Int
        let year_end: String
        let rate: Double?
        let currency: String?
        let fx: Double?
        let eur_per_hour: Double?
        let rate_since: String?
        let eur_per_hour_min: Double?
        let eur_per_hour_max: Double?
        let keep: Double?
        let hours_per_day: Double?
        let per_unit: Double?
        let rate_budget: Double?
        let rate_now: Double?
        let lever_spend: Double
        let lever_day: Double?
        let lever_bv: Double?
        let runway_now: Double?
        let runway_budget: Double?
        let contract: Contract?
        let income_target: Double?
        let income_date: String?
        let roles: Int
        let roles_hot: Int
        let applications_sent: Int
        let invoices: [Invoice]
    }

    struct Billed: Decodable {
        let hours: Double?
        let through: String?
        let revenue_eur: Double?
    }

    struct Timeline: Decodable {
        let file_before: String?
        let interest_from: String?
        let interest_rate: Double?
    }

    struct Tax: Decodable {
        let year: Int
        let computed_at: String?
        let reserve: Double
        let invoice_count: Int?
        let to_date: Figures?
        let year_end: Figures?
        let billed: Billed?
        let timeline: Timeline?
    }

    struct Recurring: Decodable {
        let key: String
        let label: String
        let cadence: String
        let amount: Double?
        let per_year: Double?
        let next_due: String?
        let call: String?
        let proposed_call: String?
        let overdue: Bool
    }

    struct RecurringSet: Decodable {
        let rows: [Recurring]
        let per_year: Double
        let count: Int
    }

    struct DayItem: Decodable {
        let label: String
        let amount: Double
        let call: String?
        let proposed_call: String?
        let payment: Bool?
    }

    struct CalendarDay: Decodable {
        let date: String
        let items: [DayItem]
        let balance: Double
    }

    struct CashCalendar: Decodable {
        let start: Double
        let until: String
        let days: [CalendarDay]
        let first_negative: String?
        let low: Double?
        let low_date: String?
    }

    struct TagRow: Decodable {
        let value: String?
        let label: String?
        let mtd: Double
        let avg: Double?
        let landing: Double
        let slipping: Bool
        let lines: Int
    }

    struct TagDimension: Decodable {
        let key: String
        let label: String
        let rows: [TagRow]
    }

    struct TagEffect: Decodable {
        let dimension: String
        let value: String
        let if_condition: String?
        let since: String
        let before_month: Double?
        let since_month: Double?
    }

    struct Tags: Decodable {
        let average_months: Int
        let tolerance_pct: Double
        let dimensions: [TagDimension]
        let without_tag: [String: Int]?
        let effects: [TagEffect]
    }

    struct Facts: Decodable {
        let as_of: String
        let data_through: String?
        let settings: Settings
        let hold: Hold
        let month: Month?
        let spend: Spend
        let assignment: Assignment?
        let tax: Tax?
        let recurring: RecurringSet
        let calendar: CashCalendar?
        let tags: Tags?

        enum CodingKeys: String, CodingKey {
            case as_of, data_through, settings, hold, month, spend, assignment, tax, recurring, calendar, tags
        }

        // The rings and the main tables need the hold, the spend and the recurring charges; a section
        // the phone cannot read leaves out its own table and nothing else.
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            as_of = try c.decode(String.self, forKey: .as_of)
            data_through = try c.decodeIfPresent(String.self, forKey: .data_through)
            settings = try c.decode(Settings.self, forKey: .settings)
            hold = try c.decode(Hold.self, forKey: .hold)
            spend = try c.decode(Spend.self, forKey: .spend)
            recurring = try c.decode(RecurringSet.self, forKey: .recurring)
            month = (try? c.decodeIfPresent(Month.self, forKey: .month)) ?? nil
            assignment = (try? c.decodeIfPresent(Assignment.self, forKey: .assignment)) ?? nil
            tax = (try? c.decodeIfPresent(Tax.self, forKey: .tax)) ?? nil
            calendar = (try? c.decodeIfPresent(CashCalendar.self, forKey: .calendar)) ?? nil
            tags = (try? c.decodeIfPresent(Tags.self, forKey: .tags)) ?? nil
        }
    }
}

/// One row of a look-through table. A row about a spending category carries it, so the phone can
/// open the bank lines behind it.
struct TopicRow: Identifiable {
    let id: Int
    let label: String
    let detail: String
    let amount: String
    let category: String?
}

struct Topic: Identifiable {
    let key: String
    let label: String
    let title: String
    let note: String
    let cols: [String]
    let rows: [TopicRow]
    var id: String { key }
}

struct LookRing: Identifiable {
    let key: String
    let title: String
    let centre: Double
    let caption: String
    let slices: [Glance.Slice]
    var id: String { key }
}

enum LookMath {
    // MARK: Wording, as the database and the web word it

    private static func grouped(_ digits: Int, min: Int = 0) -> NumberFormatter {
        let f = NumberFormatter()
        f.locale = Locale(identifier: "en_GB")
        f.numberStyle = .decimal
        f.minimumFractionDigits = min
        f.maximumFractionDigits = digits
        f.roundingMode = .halfUp
        return f
    }
    private static let nf0 = grouped(0)
    private static let nf2 = grouped(2, min: 2)
    private static let nfx = grouped(2)

    /// Halves round away from zero, as Postgres rounds them.
    private static func away(_ n: Double, _ digits: Int) -> Double {
        let f = pow(10, Double(digits))
        return (n * f).rounded(.toNearestOrAwayFromZero) / f
    }

    private static func signed(_ n: Double, _ body: String) -> String { (n < 0 ? "\u{2212}" : "") + "\u{20AC}" + body }

    /// €1,234 and −€1,234: whole euros.
    static func eur0(_ n: Double) -> String {
        let r = away(n, 0)
        return signed(r, nf0.string(from: NSNumber(value: abs(r))) ?? "")
    }

    /// €1,234.50: to the cent.
    static func eur2(_ n: Double) -> String {
        let r = away(n, 2)
        return signed(r, nf2.string(from: NSNumber(value: abs(r))) ?? "")
    }

    static func num(_ n: Double) -> String { nfx.string(from: NSNumber(value: n)) ?? "" }

    private static let months = ["January", "February", "March", "April", "May", "June", "July",
                                 "August", "September", "October", "November", "December"]
    private static let weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

    private static func parts(_ iso: String) -> (year: Int, month: Int, day: Int, weekday: Int)? {
        let bits = iso.prefix(10).split(separator: "-").compactMap { Int($0) }
        guard bits.count == 3 else { return nil }
        var calendar = Foundation.Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? calendar.timeZone
        guard let date = calendar.date(from: DateComponents(year: bits[0], month: bits[1], day: bits[2])) else { return nil }
        return (bits[0], bits[1], bits[2], calendar.component(.weekday, from: date) - 1)
    }

    static func monthName(_ iso: String) -> String {
        guard let p = parts(iso), (1...12).contains(p.month) else { return iso }
        return months[p.month - 1]
    }

    /// 15 Dec, with the year only when it is not the year of `today`.
    static func dayShort(_ iso: String, _ today: String) -> String {
        guard let p = parts(iso) else { return iso }
        let year = p.year == parts(today)?.year ? "" : " \(p.year)"
        return "\(p.day) \(months[p.month - 1].prefix(3))\(year)"
    }

    /// Tue 15 Dec.
    static func day(_ iso: String, _ today: String) -> String {
        guard let p = parts(iso) else { return iso }
        return "\(weekdays[p.weekday]) \(dayShort(iso, today))"
    }

    private static func cap(_ s: String) -> String { s.prefix(1).uppercased() + s.dropFirst() }
    private static func pct(_ n: Double) -> String { "\(Int((n * 100).rounded()))%" }

    static func windowLabel(_ look: Look) -> String {
        let s = look.facts.settings
        return s.average_months > 1 ? "\(monthName(s.window_from)) to \(monthName(s.window_to))" : monthName(s.window_from)
    }

    // MARK: Rings

    /// The rings: what is yours, an average month, and inside living costs.
    static func rings(_ look: Look, onBudget: Bool) -> [LookRing] {
        let g = look.glance
        let f = look.facts
        var out = [LookRing(key: "yours", title: "What is yours", centre: g.today.yours, caption: g.today.caption, slices: g.today.slices)]
        if let month = g.month {
            let mode = onBudget ? month.budget : month.now
            out.append(LookRing(key: "month", title: month.title, centre: mode.left,
                                caption: mode.left < 0 ? "short of living costs" : "left to invest",
                                slices: GlanceMath.monthSlices(month, onBudget: onBudget)))
        }
        out.append(LookRing(key: "living", title: "Inside living costs", centre: f.spend.living_avg,
                            caption: "a month, \(windowLabel(look))", slices: livingSlices(f.spend)))
        return out
    }

    /// Living costs split by class: the three named ones and everything else together.
    static func livingSlices(_ spend: Look.Spend) -> [Glance.Slice] {
        let named = ["discretionary", "fixed", "variable"]
        let other = spend.classes.filter { !named.contains($0.key) }.values.reduce(0, +)
        return [
            Glance.Slice(key: "discretionary", label: "Discretionary", amount: max(spend.classes["discretionary"] ?? 0, 0)),
            Glance.Slice(key: "fixed", label: "Fixed", amount: max(spend.classes["fixed"] ?? 0, 0)),
            Glance.Slice(key: "variable", label: "Day to day", amount: max(spend.classes["variable"] ?? 0, 0)),
            Glance.Slice(key: "other", label: "Not visible and other", amount: max(other, 0)),
        ]
    }

    /// Which table a slice of a ring opens.
    static let sliceTopic: [String: String] = [
        "yours:tax": "tax", "yours:yours": "hold",
        "month:tax": "tax", "month:business": "assignment", "month:living": "living", "month:left": "levers",
        "living:discretionary": "living", "living:fixed": "living", "living:variable": "living", "living:other": "living",
    ]

    static func topic(for ring: String, slice: String) -> String? { sliceTopic["\(ring):\(slice)"] }

    /// The spending classes a living slice stands for; nil means every class.
    static func classes(of slice: String, in spend: Look.Spend) -> Set<String>? {
        let named: Set<String> = ["discretionary", "fixed", "variable"]
        switch slice {
        case "discretionary", "fixed", "variable": return [slice]
        case "other": return Set(spend.classes.keys).subtracting(named)
        default: return nil
        }
    }

    // MARK: Tables

    private final class Rows {
        var rows: [TopicRow] = []
        func add(_ label: String, _ detail: String, _ amount: String, category: String? = nil) {
            rows.append(TopicRow(id: rows.count, label: label, detail: detail, amount: amount, category: category))
        }
    }

    private static func join(_ parts: [String?], _ separator: String = ", ") -> String {
        parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: separator)
    }

    static func holdTopic(_ look: Look) -> Topic {
        let hold = look.facts.hold
        let today = look.facts.as_of
        let r = Rows()
        for a in hold.accounts.sorted(by: { $0.balance > $1.balance }) {
            let source = a.balance_from.map { MoneyNowMath.balanceFrom($0).lowercased() }
            let when = a.last_booked.map { dayShort($0, today) } ?? "no lines yet"
            r.add(a.label, join([cap(a.kind), source, when]), eur2(a.balance))
        }
        for i in hold.receivables {
            r.add(join([i.number ?? "Invoice", i.period.map(monthName)]),
                  join([i.hours.map { "\(num($0)) hours" }, "\(i.currency) \(num(i.amount))", i.due.map { "due \(day($0, today))" }]),
                  i.amount_eur.map(eur2) ?? "not counted")
        }
        for i in hold.receivables_paid ?? [] {
            r.add(join([i.number ?? "Invoice", i.period.map(monthName)]),
                  join(["Paid into your bank\(i.paid_on.map { " \(dayShort($0, today))" } ?? "")", "still open in the books, not counted"]),
                  "")
        }
        for i in hold.investment_rows {
            let held: String? = i.positions == 0 ? "all in cash" : i.positions.map { "\($0) \($0 == 1 ? "position" : "positions")" }
            let rate: String? = (i.rate != nil && i.currency != "EUR")
                ? "at \(i.rate ?? 0)\(i.rate_date.map { ", ECB rate of \(dayShort($0, today))" } ?? "")" : nil
            r.add(i.label, join(["\(i.currency) \(nf2.string(from: NSNumber(value: i.amount)) ?? "")", held, rate]),
                  i.amount_eur.map(eur2) ?? "not counted")
        }
        r.add(hold.tax_label ?? "Tax to set aside", hold.tax_computed_at.map { "Nexus estimate of \(dayShort($0, today))" } ?? "", eur2(-hold.tax))
        r.add("Yours", "", eur2(hold.yours))
        return Topic(key: "hold", label: "Hold and owe", title: "What you hold and owe",
                     note: "Cash of \(eur0(hold.cash)) plus \(eur0(hold.receivable)) owed to you and \(eur0(hold.investments)) at the broker, less \(eur0(hold.tax)) of tax. That leaves \(eur0(hold.yours)).",
                     cols: ["Account or item", "Detail", "Amount"], rows: r.rows)
    }

    static func taxTopic(_ look: Look) -> Topic? {
        guard let t = look.facts.tax, let d = t.to_date else { return nil }
        let today = look.facts.as_of
        let r = Rows()
        func add(_ label: String, _ detail: String, _ value: Double, _ when: Bool = true) { if when { r.add(label, detail, eur2(value)) } }
        add(t.billed?.through.map { "Billed to \(dayShort($0, today))" } ?? "Billed",
            join([t.invoice_count.map { "\($0) invoices" }, t.billed?.hours.map { "\(num($0)) hours" }]),
            t.billed?.revenue_eur ?? d["revenue_eur"])
        add("Business costs", "", -d["costs_eur"], d["costs_eur"] != 0)
        add("Depreciation", "", -d["depreciation_eur"], d["depreciation_eur"] != 0)
        add("Profit", "", d["profit"])
        add("Zelfstandigenaftrek", "", -d["zelfstandigenaftrek"], d["zelfstandigenaftrek"] != 0)
        add("Startersaftrek", "", -d["startersaftrek"], d["startersaftrek"] != 0)
        add("MKB winstvrijstelling", "", -d["mkb_winstvrijstelling"], d["mkb_winstvrijstelling"] != 0)
        add("Taxable profit", "", d["taxable_profit"])
        add("Wage", "", d["wage"], d["wage"] != 0)
        add("Box 1 income", "", d["box1_income"])
        let brackets = d.rates.map { "\(num(($0 * 10000).rounded() / 100))%" }
        add("Income tax", brackets.isEmpty ? "" : "Brackets of \(brackets.joined(separator: ", "))", d["income_tax"])
        add("Zvw", "", d["zvw"])
        add("Total due", "", d["total_due"])
        add("Withheld on the wage", "", -d["withheld"], d["withheld"] != 0)
        add("Prepaid", "", -d["prepaid"], d["prepaid"] != 0)
        add("To pay, to date", "", d["to_pay"])
        add("Reserve Nexus sets aside", "The figure used in safe to spend", t.reserve)
        if let ye = t.year_end {
            add("Year end, to pay", "With the rest of \(t.year) billed\(ye.has("hours") ? ", \(num(ye["hours"])) hours" : "")", ye["to_pay"])
        }
        var note = ["Nexus's own estimate, not a filing."]
        if let file = t.timeline?.file_before { note.append("File before \(day(file, today)).") }
        if let from = t.timeline?.interest_from {
            note.append("Interest runs from \(day(from, today))\(t.timeline?.interest_rate.map { " at \(num(($0 * 1000).rounded() / 10))%" } ?? "").")
        }
        return Topic(key: "tax", label: "Tax \(t.year)", title: "Tax \(t.year)", note: note.joined(separator: " "),
                     cols: ["Line", "Detail", "Amount"], rows: r.rows)
    }

    /// Living costs by category; from a slice of the living ring, only the categories of its classes.
    static func livingTopic(_ look: Look, slice: Glance.Slice? = nil) -> Topic {
        let spend = look.facts.spend
        let month = monthName(look.facts.as_of)
        let only = slice.flatMap { classes(of: $0.key, in: spend) }
        let named: Set<String> = ["discretionary", "fixed", "variable"]
        let rows = spend.categories.filter { c in
            guard let only else { return true }
            guard let cls = c.class else { return only.isDisjoint(with: named) }
            return only.contains(cls)
        }
        let r = Rows()
        for c in rows {
            r.add(c.category, "\(c.budget.map { "Budget \(eur0($0))" } ?? "No budget"). \(month) so far \(eur0(c.mtd))", eur0(c.avg), category: c.category)
        }
        guard let slice, only != nil else {
            r.add("Total", "Budget \(eur0(spend.living_budget)). \(month) so far \(eur0(spend.month_to_date))", eur0(spend.living_avg))
            return Topic(key: "living", label: "Living by category", title: "Living costs by category",
                         note: "Average of \(windowLabel(look)) after refunds, against budget. In total \(eur0(spend.living_avg)) against \(eur0(spend.living_budget)).",
                         cols: ["Category", "Budget and \(month)", "Average a month"], rows: r.rows)
        }
        let avg = rows.reduce(0) { $0 + $1.avg }
        let budget = rows.reduce(0) { $0 + ($1.budget ?? 0) }
        let mtd = rows.reduce(0) { $0 + $1.mtd }
        r.add("Total", "Budget \(eur0(budget)). \(month) so far \(eur0(mtd))", eur0(avg))
        return Topic(key: "living:\(slice.key)", label: slice.label, title: "Living costs: \(slice.label)",
                     note: "\(slice.label), average of \(windowLabel(look)) after refunds: \(eur0(slice.amount)) a month against a budget of \(eur0(budget)).",
                     cols: ["Category", "Budget and \(month)", "Average a month"], rows: r.rows)
    }

    static func tagsTopic(_ look: Look) -> Topic? {
        guard let t = look.facts.tags else { return nil }
        let month = monthName(look.facts.as_of)
        let r = Rows()
        for d in t.dimensions {
            for row in d.rows {
                guard let value = row.value else { continue }
                let avg = (row.avg ?? 0) > 0 ? "Average \(eur0(row.avg ?? 0))" : "No average yet"
                r.add("\(d.label): \(row.label ?? value)",
                      "\(avg). \(month) so far \(eur0(row.mtd)), \(row.lines) \(row.lines == 1 ? "line" : "lines")\(row.slipping ? ". Slipping" : "")",
                      eur0(row.landing))
            }
        }
        for e in t.effects {
            let dim = t.dimensions.first { $0.key == e.dimension }
            let value = dim?.rows.first { $0.value == e.value }?.label ?? e.value
            r.add(e.if_condition ?? "\(dim?.label ?? e.dimension): \(value)",
                  "Rule since \(dayShort(e.since, look.facts.as_of)). \(e.before_month.map { "\(eur0($0)) a month before" } ?? "No month before")",
                  e.since_month.map { "\(eur0($0)) a month" } ?? "")
        }
        guard !r.rows.isEmpty else { return nil }
        let open = t.dimensions.compactMap { d -> String? in
            let count = t.without_tag?[d.key] ?? 0
            return count > 0 ? "\(d.label) \(count)" : nil
        }
        let without = open.isEmpty ? "" : " Lines of \(month) without a tag: \(open.joined(separator: ", ")). Tag them in the Sunday review."
        return Topic(key: "tags", label: "By tag", title: "Spend by tag",
                     note: "Each value against its own average of \(t.average_months) \(t.average_months == 1 ? "month" : "months"), after refunds; slipping when the month lands more than \(num(t.tolerance_pct))% above it.\(without)",
                     cols: ["Tag", "Average and \(month)", "By month end"], rows: r.rows)
    }

    static func leversTopic(_ look: Look) -> Topic? {
        guard let m = look.facts.month, let a = look.facts.assignment else { return nil }
        let hold = look.facts.hold
        let today = look.facts.as_of
        let r = Rows()
        func plus(_ v: Double) -> String { v < 0 ? eur0(v) : "+\(eur0(v))" }
        if a.lever_spend > 0 { r.add("Spend on your budget", "\(eur0(m.living_budget)) instead of \(eur0(m.living_now))", plus(a.lever_spend)) }
        if let unit = a.per_unit, let cur = a.currency {
            r.add("Each \(cur) 1 more an hour", "\(num(m.hours)) hours a month\(a.fx.map { " at \(num($0))" } ?? ""), after tax", plus(unit))
        }
        if let lever = a.lever_day, let hours = a.hours_per_day, let perHour = a.eur_per_hour {
            r.add("One more billed day a month", "\(num(hours)) hours at \(eur2(perHour)), after tax", plus(lever))
        }
        if let bv = a.lever_bv { r.add("BV, profit paid out", "Nexus's \(m.year) comparison, indicative", plus(bv)) }
        if let target = m.target {
            r.add("Investing target", "\(eur0(target)) a month. As now \(eur0(m.left_now)) is free, on budget \(eur0(m.left_budget))",
                  (m.short_budget ?? 0) > 0 ? "\(eur0(m.short_budget ?? 0)) short" : "covered on budget")
        }
        if let income = a.income_target {
            r.add("Income target",
                  "\(eur0(income)) a month\(a.income_date.map { " by \(day($0, today))" } ?? ""). The assignment bills \(eur0(m.billed)), which is \(pct(m.billed / income))",
                  "\(eur0(max(income - m.billed, 0))) open")
        }
        r.add("A year on these terms", "Before market returns: \(eur0(hold.yours + 12 * m.left_budget)) on budget", "\(eur0(hold.yours + 12 * m.left_now)) as now")
        let keep = a.keep.map { ", after tax at your \(num(((1 - $0) * 1000).rounded() / 10))% marginal rate where tax applies" } ?? ""
        return Topic(key: "levers", label: "Levers", title: "What has to change", note: "What each lever frees a month\(keep).",
                     cols: ["Lever or target", "Detail", "A month"], rows: r.rows)
    }

    static func slippingTopic(_ look: Look) -> Topic {
        let s = look.glance.slipping
        let r = Rows()
        for i in s.items {
            r.add(i.title, i.rule.map { "\(i.detail) Proposed rule: if \($0.condition), then \($0.then)." } ?? i.detail, i.now)
        }
        for b in s.better { r.add(b.title, b.detail, "better") }
        return Topic(key: "slipping", label: "Slipping", title: "Slipping",
                     note: "\(s.items.count) open \(s.items.count == 1 ? "item" : "items"), each against your own plan or rule.",
                     cols: ["Item", "Detail", "Now"], rows: r.rows)
    }

    static func assignmentTopic(_ look: Look) -> Topic? {
        guard let a = look.facts.assignment else { return nil }
        let m = look.facts.month
        let today = look.facts.as_of
        let cur = a.currency ?? ""
        let r = Rows()
        if let rate = a.rate { r.add("Rate", a.rate_since.map { "Unchanged since \(monthName($0))" } ?? "", "\(cur) \(num(rate)) an hour") }
        if let perHour = a.eur_per_hour {
            let range = (a.eur_per_hour_min != nil && a.eur_per_hour_max != nil)
                ? "\(eur2(a.eur_per_hour_min ?? 0)) to \(eur2(a.eur_per_hour_max ?? 0)) this year on the exchange rate" : ""
            r.add("In euro", range, eur2(perHour))
        }
        if let m {
            r.add("\(m.year) billed", "\(num(m.hours * 12)) hours, if it runs on", eur0(m.billed * 12))
            r.add("\(m.year) tax", "Indicative", eur0(-m.tax * 12))
            r.add("\(m.year) business costs", "As this year", eur0(-m.business * 12))
            r.add("\(m.year) to you", "\(eur0(m.net)) a month", eur0(m.net * 12))
            func up(_ to: Double) -> String { a.rate.map { "Rate up \(pct(to.rounded(.up) / $0 - 1))" } ?? "" }
            if (m.short_budget ?? 0) > 0, let rb = a.rate_budget { r.add("Plan closes, living on budget", up(rb), "\(cur) \(num(rb.rounded(.up)))") }
            if (m.short_now ?? 0) > 0, let rn = a.rate_now { r.add("Plan closes, living as now", up(rn), "\(cur) \(num(rn.rounded(.up)))") }
        }
        if let runway = a.runway_now {
            let after = look.facts.tax?.year_end.map { " After \(eur0($0["to_pay"])) of \(a.forecast_year) tax." } ?? ""
            let detail = "\(a.runway_budget.map { "\(num($0)) months on budget." } ?? "")\(after)".trimmingCharacters(in: .whitespaces)
            r.add("Runway if it ended \(dayShort(a.year_end, today))", detail, "\(num(runway)) months")
        }
        r.add("Next assignment", "\(a.roles) roles tracked, \(a.roles_hot) hot", "\(a.applications_sent) applications sent")
        r.add("End date", a.contract?.client ?? "No contract on file", a.contract?.end_date.map { day($0, today) } ?? "not set")
        for i in a.invoices {
            let state: String? = i.paid != nil ? (i.lag_days.map { "paid after \($0) days" } ?? "paid") : (i.due.map { "due \(day($0, today))" } ?? i.status)
            r.add(join([i.number ?? "Invoice", i.period.map(monthName)]), join([i.hours.map { "\(num($0)) hours" }, state]), i.amount_eur.map(eur2) ?? "")
        }
        let note = (m.map { "The \($0.year) figures are Nexus's own estimate at today's rate and hours." } ?? "No forecast for next year yet.")
            + (a.contract == nil ? " No contract on file, so no end date." : "")
        return Topic(key: "assignment", label: "Assignment", title: "Assignment", note: note, cols: ["Line", "Detail", "Figure"], rows: r.rows)
    }

    static func calendarTopic(_ look: Look) -> Topic? {
        guard let c = look.facts.calendar else { return nil }
        let today = look.facts.as_of
        let r = Rows()
        for d in c.days {
            let items = d.items.map { i -> String in
                if i.payment == true { return "\(i.label) lands, \(eur2(i.amount))" }
                let call = i.call.map { " (your call: \($0))" } ?? i.proposed_call.map { " (Nexus proposes: \($0))" } ?? ""
                return "\(i.label) \(eur2(-i.amount))\(call)"
            }
            r.add(day(d.date, today), items.joined(separator: ", "), eur0(d.balance))
        }
        let late = look.facts.recurring.rows.filter { $0.overdue && $0.amount != nil }
        if !late.isEmpty {
            r.add("Not in this line", "Day to day spending. Due and not seen yet: \(late.map { "\($0.label) \(eur2($0.amount ?? 0))" }.joined(separator: ", "))", "")
        }
        let below: String
        if let first = c.first_negative {
            let low = (c.low != nil && c.low_date != nil) ? ", lowest \(eur0(c.low ?? 0)) on \(day(c.low_date ?? "", today))" : ""
            below = " On fixed debits alone they are below zero from \(day(first, today))\(low)."
        } else {
            below = " On fixed debits alone they stay above zero."
        }
        return Topic(key: "calendar", label: "Until the next payment", title: "Until the next payment, \(day(c.until, today))",
                     note: "The day to day accounts hold \(eur0(c.start)) today.\(below)",
                     cols: ["Day", "What leaves or lands", "Balance after"], rows: r.rows)
    }

    static func recurringTopic(_ look: Look) -> Topic {
        let set = look.facts.recurring
        let today = look.facts.as_of
        let r = Rows()
        for x in set.rows {
            let due = x.next_due.map { ", \(x.overdue ? "was due" : "next") \(dayShort($0, today))" } ?? ""
            let call = x.call.map { ". Your call: \($0)" } ?? x.proposed_call.map { ". Nexus proposes: \($0)" } ?? ""
            r.add(x.label, "\(cap(x.cadence))\(due)\(call)", x.amount.map(eur2) ?? "")
        }
        return Topic(key: "recurring", label: "Recurring", title: "Recurring charges",
                     note: "\(set.count) charges, \(eur0(set.per_year)) a year. Your call, or Nexus's proposal, where there is one.",
                     cols: ["Charge", "Rhythm and call", "Each time"], rows: r.rows)
    }

    /// The tables under the rings, in the order of the web menu. A table with nothing behind it is left out.
    static func topics(_ look: Look) -> [Topic] {
        [holdTopic(look), taxTopic(look), livingTopic(look), tagsTopic(look), leversTopic(look),
         slippingTopic(look), assignmentTopic(look), calendarTopic(look), recurringTopic(look)].compactMap { $0 }
    }
}
