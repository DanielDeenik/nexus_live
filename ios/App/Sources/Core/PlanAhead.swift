import Foundation

/// The answer of nx_plan_ahead: holidays and bigger costs, and the month each one fits. You add
/// them on the web (Plan ahead); the phone reads the same answer, so both show the same months.
struct PlanAhead: Decodable {
    let as_of: String?
    let forecast_at: String?
    let currency: String?
    let start_eur: Double
    let buffer_months: Double
    let buffer_eur: Double
    let kinds: [Kind]
    let months: [Month]
    let costs: [Cost]
    let done: [Cost]

    struct Kind: Decodable, Identifiable {
        let key: String
        let label: String
        var id: String { key }
    }

    struct Month: Decodable, Identifiable {
        let month: String
        let in_eur: Double
        let living_eur: Double
        let invest_eur: Double
        /// Holidays and bigger costs paid in this month.
        let planned_eur: Double
        /// Free money at the end of the month, after the costs placed so far.
        let free_eur: Double
        /// What this month can still pay without any later month dropping below the buffer.
        let room_eur: Double
        var id: String { month }
    }

    struct Cost: Decodable, Identifiable {
        let id: String
        let kind: String
        let title: String
        let amount_eur: Double
        let wanted_month: String?
        /// planned, booked, paid or dropped.
        let status: String
        let note: String?
        /// fits, later or not_yet; nil for paid and dropped costs.
        let state: String?
        let fits_from: String?
        let paid_in: String?
        let wanted_after_horizon: Bool?
        let invest_cut_eur: Double?
    }

    func kindLabel(_ key: String) -> String { kinds.first { $0.key == key }?.label ?? key }

    /// The first month with room to spare.
    var firstRoom: Month? { months.first { $0.room_eur > 0 } }

    /// The investing a month the forecast counts: the most of any month ahead.
    var investPerMonth: Double { months.map(\.invest_eur).max() ?? 0 }

    /// "YYYY-MM" as a short month and year, such as Jul 2027; empty for anything else.
    static func monthLabel(_ month: String?, locale: Locale = .current) -> String {
        guard let month, month.count == 7 else { return "" }
        let parts = month.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 2, (1...12).contains(parts[1]) else { return "" }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        guard let date = cal.date(from: DateComponents(year: parts[0], month: parts[1], day: 1)) else { return "" }
        let f = DateFormatter()
        f.calendar = cal
        f.timeZone = cal.timeZone
        f.locale = locale
        f.setLocalizedDateFormatFromTemplate("MMMyyyy")
        return f.string(from: date)
    }

    /// One line on when a cost fits, in words; the same wording as the web page.
    static func fitLine(_ c: Cost, money: (Double) -> String, locale: Locale = .current) -> String {
        let wanted = monthLabel(c.wanted_month, locale: locale)
        let cut = (c.invest_cut_eur ?? 0) > 0 ? " Invest \(money(c.invest_cut_eur ?? 0)) less a month until then and it fits." : ""
        switch c.state {
        case "fits":
            if c.wanted_month != nil {
                let past = c.wanted_after_horizon == true ? " (\(wanted) is past the forecast; counted at its last month)" : ""
                return "Fits in \(monthLabel(c.paid_in, locale: locale))\(past)."
            }
            return "Fits from \(monthLabel(c.paid_in, locale: locale))."
        case "later":
            return "Not by \(wanted): fits from \(monthLabel(c.fits_from, locale: locale)).\(cut)"
        case "not_yet":
            return "Does not fit in the months ahead\(wanted.isEmpty ? "" : " and not by \(wanted)").\(cut)"
        default:
            return ""
        }
    }
}
