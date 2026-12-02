// Checks for Money now on made-up figures: the answer of nx_money_now decodes as the database
// writes it (amounts like 0.00, timestamps with 2, 3 or 6 second fractions, booking days), signs
// and tones, the time labels, and the small sums. Runs without Xcode: ios/scripts/check-core.sh
import Foundation

func moneyNowChecks() {
    let json = """
    {"as_of": "2026-03-15T09:28:04.477764+00:00", "currency": "EUR", "cash": 1000.5, "tax_set_aside": 600,
     "tax_label": "Tax 2026 to set aside", "fixed_left": 300, "free_to_spend": 100.5, "free_after_receivables": 2100.5,
     "receivable": 2000, "investments": 500, "net_worth": 900.5,
     "accounts": [
       {"kind": "current", "label": "Current", "stale": false, "balance": 900, "in_cash": true, "balance_from": "bank", "as_of": "2026-03-15T09:05:41.755+00:00"},
       {"kind": "savings", "label": "Savings", "stale": false, "balance": 400.5, "in_cash": true, "balance_from": "transfers", "as_of": "2026-03-15T00:00:00+00:00"},
       {"kind": "card", "label": "Card (owed)", "stale": true, "balance": -300, "in_cash": true, "balance_from": "lines", "as_of": "2026-03-01T00:00:00+00:00"}],
     "receivables": [{"due": "2026-03-30", "hours": 10.00, "amount": 3000, "number": "INV-2", "period": "2026-02-01", "currency": "CAD", "amount_eur": 2000}],
     "receivables_paid": [{"due": "2026-03-20", "amount": 100, "number": "INV-1", "paid_on": "2026-03-14", "currency": "EUR", "amount_eur": 100}],
     "investment_rows": [{"rate": 0.9, "as_of": "2026-03-15T09:24:46.156Z", "label": "Broker", "amount": 555.55, "currency": "USD", "positions": 0, "amount_eur": 500}],
     "month": {"in": 50.00, "out": 75.25, "from": "2026-03-01",
       "groups": [{"in": 0.00, "out": 50, "group": "Food", "lines": 2}, {"in": 50, "out": 25.25, "group": "Other", "lines": 3}]},
     "business": {"year": 100, "month": 0.00, "lines_year": 4, "missing_eur": 20, "receipts_since": null, "missing_receipts": 1},
     "tax": {"year": 2026, "computed_at": "2026-03-15T09:05:43.42+00:00", "file_before": "2027-05-01", "owed_to_date": 500, "owed_year_end": null},
     "fresh": [{"at": "2026-03-15T09:05:41.755+00:00", "source": "Bank", "status": "active", "valid_until": "2026-09-01T00:00:00Z"},
               {"at": null, "source": "Broker", "status": "expired"}],
     "trend": [{"tax": 1, "cash": 2, "date": "2026-03-14", "total": 3, "investments": 2}],
     "tax_pot": {"balance": 150, "jars": ["Tax"], "missing_rate": null, "target": 600, "short": 450, "as_of": "2026-03-15T09:00:00Z"},
     "wise_connected": true,
     "alerts": [{"id": "a1", "kind": "tax_pot", "title": "Put 300 in the tax jar", "detail": null, "at": "2026-03-15T09:00:00Z"}]}
    """
    guard let data = try? JSONDecoder().decode(MoneyNow.self, from: Data(json.utf8)) else {
        check("the answer of nx_money_now decodes", false)
        return
    }
    check("the answer of nx_money_now decodes",
          data.accounts.count == 3 && data.month.groups.count == 2 && data.alerts?.first?.id == "a1"
              && data.receivables_paid?.first?.paid_on == "2026-03-14" && data.tax.owed_year_end == nil)

    // An answer from before the tax pot existed still decodes.
    var trimmed = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any] ?? [:]
    for key in ["tax_pot", "wise_connected", "alerts", "receivables_paid"] { trimmed.removeValue(forKey: key) }
    let older = (try? JSONSerialization.data(withJSONObject: trimmed)) ?? Data()
    let old = try? JSONDecoder().decode(MoneyNow.self, from: older)
    check("an answer without the tax pot decodes", old != nil && old?.tax_pot == nil && old?.alerts == nil)

    let plus = MoneyNowMath.signed(12.5, "EUR")
    let minus = MoneyNowMath.signed(-12.5, "EUR")
    let zero = MoneyNowMath.signed(0.004, "EUR")
    check("money in shows a plus and reads good", plus.text.hasPrefix("+") && plus.tone == .good)
    check("money out shows a real minus sign and reads bad", minus.text.hasPrefix("\u{2212}") && minus.tone == .bad && !minus.text.contains("-"))
    check("nothing shows no sign", !zero.text.hasPrefix("+") && !zero.text.hasPrefix("\u{2212}") && zero.tone == .muted)

    check("booking days are told apart from instants",
          MoneyNowMath.isDayOnly("2026-03-15") && MoneyNowMath.isDayOnly("2026-03-15T00:00:00+00:00")
              && MoneyNowMath.isDayOnly("2026-03-15T00:00:00.000Z") && !MoneyNowMath.isDayOnly("2026-03-15T09:05:41.755+00:00"))
    check("timestamps read with 2, 3 or 6 second fractions",
          MoneyNowMath.instant("2026-03-15T09:05:43.42+00:00") != nil
              && MoneyNowMath.instant("2026-03-15T09:24:46.156Z") != nil
              && MoneyNowMath.instant("2026-03-15T09:28:04.477764+00:00") != nil)

    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone.current
    let now = MoneyNowMath.instant("2026-03-15T12:00:00Z") ?? Date()
    let todayText = Day.string(now)
    check("a booking day of today reads today", MoneyNowMath.when(todayText, now: now, calendar: calendar) == "today")
    check("an instant of today reads today and a time",
          MoneyNowMath.when(Day.string(now) + "T" + "12:00:00Z", now: now, calendar: calendar).hasPrefix("today "))
    check("an earlier booking day reads as a day", MoneyNowMath.when("2026-03-01", now: now, calendar: calendar) == "1 Mar")
    check("another year shows the year", MoneyNowMath.when("2025-12-31", now: now, calendar: calendar) == "31 Dec 2025")
    check("no time reads never", MoneyNowMath.when(nil, now: now, calendar: calendar) == "never")

    check("invoice dates come once, earliest first",
          MoneyNowMath.receivableDates(data.receivables! + data.receivables_paid! + data.receivables!) == ["2026-03-20", "2026-03-30"])
    check("the largest group fills the bar",
          MoneyNowMath.outShare(data.month.groups, data.month.groups[0]) == 1
              && near(MoneyNowMath.outShare(data.month.groups, data.month.groups[1]), 0.505, 0.001))
    check("the tax pot shows how full it is", near(MoneyNowMath.potShare(data.tax_pot!), 0.25, 0.0001))
    check("stale accounts are named with the oldest figure",
          MoneyNowMath.stale(data.accounts).labels == ["Card (owed)"] && MoneyNowMath.stale(data.accounts).oldest == "2026-03-01T00:00:00+00:00")
    check("names read as a sentence",
          MoneyNowMath.joined(["A"]) == "A" && MoneyNowMath.joined(["A", "B"]) == "A and B" && MoneyNowMath.joined(["A", "B", "C"]) == "A, B and C")
    check("each balance names where it comes from",
          MoneyNowMath.balanceFrom("bank") == "Bank" && MoneyNowMath.balanceFrom("transfers") == "From your transfers"
              && MoneyNowMath.balanceFrom("lines") == "Transactions")
}
