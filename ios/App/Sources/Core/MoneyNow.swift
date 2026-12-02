import Foundation

/// The answer of nx_money_now: what you have today, starting from the bank's own figures.
/// The web start page reads the same function, so the phone and the web show the same numbers.
struct MoneyNow: Decodable {
    let as_of: String
    let currency: String
    let accounts: [Account]
    let cash: Double
    let tax_set_aside: Double
    let tax_label: String?
    let fixed_left: Double
    let free_to_spend: Double
    let free_after_receivables: Double
    let receivable: Double?
    let receivables: [Receivable]?
    /// Invoices whose payment is already in the bank but are still open in the books.
    let receivables_paid: [Receivable]?
    let investments: Double?
    let investment_rows: [Investment]?
    let net_worth: Double
    let month: Month
    let business: Business
    let tax: Tax
    let fresh: [Feed]
    let trend: [TrendPoint]
    /// The Wise jars that hold the tax to set aside; nil when Wise has no such jar.
    let tax_pot: TaxPot?
    let wise_connected: Bool?
    let alerts: [Alert]?

    struct Account: Decodable, Identifiable {
        let label: String
        let kind: String
        let balance: Double
        /// "bank": the bank's own figure; "transfers": the last figure plus the transfers seen on
        /// your other accounts since; "lines": worked out from the transactions Nexus has.
        let balance_from: String
        let as_of: String?
        let stale: Bool
        let in_cash: Bool
        var id: String { label }
    }

    struct Group: Decodable, Identifiable {
        let group: String
        let out: Double
        let `in`: Double
        let lines: Int
        var id: String { group }
    }

    struct Month: Decodable {
        let from: String
        let `in`: Double
        let out: Double
        let groups: [Group]
    }

    struct Receivable: Decodable, Identifiable {
        let number: String?
        let due: String?
        let amount: Double
        let currency: String
        let amount_eur: Double?
        let paid_on: String?
        var id: String { (number ?? "") + (due ?? "") + "\(amount)" }
    }

    struct Investment: Decodable, Identifiable {
        let label: String
        let currency: String
        let amount: Double
        let amount_eur: Double?
        let as_of: String?
        let positions: Int?
        var id: String { label }
    }

    struct Business: Decodable {
        let month: Double
        let year: Double
        let lines_year: Int
        let missing_receipts: Int
        let missing_eur: Double
        let receipts_since: String?
    }

    struct Tax: Decodable {
        let year: Int?
        let owed_to_date: Double?
        let owed_year_end: Double?
        let file_before: String?
        let computed_at: String?
    }

    struct Feed: Decodable, Identifiable {
        let source: String
        let at: String?
        let status: String
        let valid_until: String?
        var id: String { source }
    }

    struct TrendPoint: Decodable {
        let date: String
        let total: Double
        let cash: Double
        let investments: Double
        let tax: Double
    }

    struct TaxPot: Decodable {
        let balance: Double?
        let jars: [String]
        let missing_rate: [String]?
        let target: Double
        let short: Double
        let as_of: String?
    }

    struct Alert: Decodable, Identifiable {
        let id: String
        let kind: String
        let title: String
        let detail: String?
        let at: String
    }
}

/// What the accounts route answers to a refresh: whether it fetched the banks again.
struct BankRefresh: Decodable {
    let refreshed: Bool?
}

/// The small rules the Money now screens use to read the answer. UI-free, so they are checked
/// without Xcode: ios/scripts/check-core.sh
enum MoneyNowMath {
    enum Tone { case good, bad, muted }

    /// An amount with its sign always shown: plus for money in, minus (U+2212) for money out.
    static func signed(_ value: Double, _ currency: String) -> (text: String, tone: Tone) {
        let rounded = (value * 100).rounded() / 100
        if rounded == 0 { return (Money.format(0, currency), .muted) }
        let sign = rounded > 0 ? "+" : "\u{2212}"
        return (sign + Money.format(abs(rounded), currency), rounded > 0 ? .good : .bad)
    }

    /// What each way of getting a balance is called on screen.
    static func balanceFrom(_ key: String) -> String {
        switch key {
        case "bank": return "Bank"
        case "transfers": return "From your transfers"
        default: return "Transactions"
        }
    }

    /// True for a date without a time, as a bank line's booking day comes in.
    static func isDayOnly(_ text: String) -> Bool {
        text.range(of: #"^\d{4}-\d{2}-\d{2}(T00:00:00(\.0+)?(Z|\+00:00))?$"#, options: .regularExpression) != nil
    }

    /// A timestamp as the database writes it, with any number of second fractions.
    static func instant(_ text: String) -> Date? {
        let plain = text.replacingOccurrences(of: #"\.\d+"#, with: "", options: .regularExpression)
        if let date = ISO8601DateFormatter().date(from: plain) { return date }
        return Day.date(text)
    }

    /// When a figure is from: the time for today, the day and time for this year, else the date.
    /// A booking day shows as a day only.
    static func when(_ at: String?, now: Date = Date(), calendar: Calendar = .current) -> String {
        guard let at else { return "never" }
        let dayOnly = isDayOnly(at)
        guard let date = dayOnly ? Day.date(at) : instant(at) else { return "unknown" }
        // A booking day is a calendar day, not an instant: Day.date reads it as local midnight.
        let shown = calendar.dateComponents([.year, .month, .day], from: date)
        let today = calendar.dateComponents([.year, .month, .day], from: now)
        let time = format(date, "HH:mm", calendar.timeZone)
        if shown == today { return dayOnly ? "today" : "today \(time)" }
        let pattern = shown.year == today.year ? "d MMM" : "d MMM yyyy"
        let day = format(date, pattern, calendar.timeZone)
        return dayOnly ? day : "\(day) \(time)"
    }

    private static func format(_ date: Date, _ pattern: String, _ zone: TimeZone) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_GB")
        f.timeZone = zone
        f.dateFormat = pattern
        return f.string(from: date)
    }

    /// The invoice due dates the "after invoices" figure waits on, earliest first.
    static func receivableDates(_ rows: [MoneyNow.Receivable]?) -> [String] {
        Array(Set((rows ?? []).compactMap { $0.due })).sorted()
    }

    /// Each group's share of the month's money out, for the bar behind its row (0 to 1).
    static func outShare(_ groups: [MoneyNow.Group], _ group: MoneyNow.Group) -> Double {
        let most = groups.map(\.out).max() ?? 0
        return most > 0 ? group.out / most : 0
    }

    /// How full the tax pot is, from 0 to 1.
    static func potShare(_ pot: MoneyNow.TaxPot) -> Double {
        guard pot.target > 0 else { return 1 }
        return min(max((pot.balance ?? 0) / pot.target, 0), 1)
    }

    /// The accounts whose last figure is out of date, and the oldest of those figures.
    static func stale(_ accounts: [MoneyNow.Account]) -> (labels: [String], oldest: String?) {
        let rows = accounts.filter(\.stale)
        return (rows.map(\.label), rows.compactMap(\.as_of).sorted().first)
    }

    /// A list of names read as a sentence: "A", "A and B", "A, B and C".
    static func joined(_ items: [String]) -> String {
        guard items.count > 1 else { return items.first ?? "" }
        return items.dropLast().joined(separator: ", ") + " and " + (items.last ?? "")
    }
}
