// Checks for the look-through on made-up figures: the answer of nx_look decodes (a section the
// phone cannot read leaves out only its own table), money is worded as the database words it,
// every slice opens its table, a living slice opens only its own categories, and the hold table
// shows each account with where its balance comes from and a paid invoice without counting it.
// Runs without Xcode: ios/scripts/check-core.sh
import Foundation

func lookChecks() {
    let json = """
    {"version": 1,
     "glance": {"version": 1, "as_of": "2026-03-15", "data_through": "2026-03-15", "currency": "EUR", "web_url": "https://app.example.test",
       "today": {"hold": 122000, "tax": 88000, "yours": 34000, "caption": "yours, after tax",
         "slices": [{"key": "tax", "label": "Tax 2026 to set aside", "amount": 88000}, {"key": "yours", "label": "Yours", "amount": 34000}],
         "next": null, "slipping_count": 1},
       "slipping": {"shown": 3, "better": [], "items": [{"key": "living", "title": "Living costs", "now": "129% of budget", "short": "s", "detail": "d"}]},
       "month": {"title": "An average month in 2027", "billed": 8000, "tax": 3000, "business": 500, "target": 3500,
         "now": {"living": 2200, "left": 2300, "short": 1200, "line": null}, "budget": {"living": 1700, "left": 2800, "short": 700, "line": null}},
       "assignment": null,
       "review": {"next": null, "snapshot_date": null, "moved": null, "snapshot": {"cash": 1, "investments": 1, "liabilities": 1, "total": 1, "currency": "EUR"}}},
     "facts": {"as_of": "2026-03-15", "data_through": "2026-03-15", "currency": "EUR",
       "settings": {"window_from": "2025-12-01", "window_to": "2026-02-28", "average_months": 3, "phone_items": 3},
       "hold": {"cash": 77000, "receivable": 20000, "investments": 25000, "hold": 122000, "tax": 88000, "yours": 34000,
         "tax_label": "Tax 2026 to set aside", "tax_computed_at": "2026-03-15T09:05:43.42+00:00",
         "accounts": [
           {"label": "Current", "kind": "current", "balance": 1000, "balance_from": "bank", "last_booked": "2026-03-15"},
           {"label": "Savings", "kind": "savings", "balance": 79000, "balance_from": "transfers", "last_booked": "2026-03-15"},
           {"label": "Card (owed)", "kind": "card", "balance": -3000, "balance_from": "lines", "last_booked": "2026-02-19"}],
         "receivables": [{"number": "INV-2", "period": "2026-02-01", "hours": 160.00, "amount": 31080.00, "currency": "CAD", "amount_eur": 20000, "due": "2026-03-30"}],
         "receivables_paid": [{"number": "INV-1", "period": "2026-01-01", "hours": 150, "amount": 30000, "currency": "CAD", "amount_eur": 19000, "due": "2026-03-20", "paid_on": "2026-03-14"}],
         "investment_rows": [{"label": "Broker", "currency": "USD", "amount": 27931.76, "amount_eur": 25000, "rate": 0.89342, "rate_date": "2026-03-09", "as_of": null, "positions": 0}]},
       "month": {"year": 2027, "billed": 8000, "tax": 3000, "business": 500, "net": 4500, "hours": 160, "target": 3500,
         "living_now": 2200, "living_budget": 1700, "left_now": 2300, "left_budget": 2800, "short_now": 1200, "short_budget": 700},
       "spend": {"living_avg": 2200, "living_budget": 1700, "month_to_date": 210,
         "classes": {"fixed": 1000, "variable": 300, "discretionary": 800, "opaque": 100},
         "categories": [
           {"category": "Rent", "class": "fixed", "budget": 1000, "avg": 1000, "mtd": 0},
           {"category": "Shopping", "class": "discretionary", "budget": 400, "avg": 800, "mtd": 210},
           {"category": "Groceries", "class": "variable", "budget": 300, "avg": 300, "mtd": 0},
           {"category": "Card (merchant not visible)", "class": "opaque", "budget": null, "avg": 100, "mtd": 0},
           {"category": "Food staples", "class": null, "budget": 0, "avg": 0, "mtd": 0}]},
       "assignment": "this section is not one the phone can read",
       "tax": {"year": 2026, "computed_at": null, "reserve": 88000, "invoice_count": 2,
         "to_date": {"revenue_eur": 5000, "to_pay": 1500, "indicative": true, "bracket_tax": [{"rate": 0.3582}, {"rate": 0.3748}]},
         "year_end": {"to_pay": 16000, "hours": 260}, "billed": {"hours": 100, "through": "2026-02-28", "revenue_eur": 5000},
         "timeline": {"file_before": "2027-05-01", "interest_from": null, "interest_rate": null}},
       "recurring": {"rows": [{"key": "a", "label": "Gym", "cadence": "monthly", "amount": 40, "per_year": 480, "next_due": "2026-03-01", "call": null, "proposed_call": "keep", "overdue": true}],
         "per_year": 480, "count": 1},
       "calendar": null}}
    """
    guard let look = try? JSONDecoder().decode(Look.self, from: Data(json.utf8)) else {
        check("the answer of nx_look decodes", false)
        return
    }
    check("the answer of nx_look decodes, and an unreadable section leaves out only its own table",
          look.facts.assignment == nil && look.facts.tax?.to_date?["to_pay"] == 1500 && look.facts.spend.categories.count == 5)
    check("figures keep their numbers and bracket rates and skip the rest",
          look.facts.tax?.to_date?.rates == [0.3582, 0.3748] && look.facts.tax?.to_date?.has("indicative") == false)

    check("money is worded as the database words it",
          LookMath.eur0(-19635.86) == "\u{2212}\u{20AC}19,636" && LookMath.eur2(22879.05) == "\u{20AC}22,879.05"
              && LookMath.eur0(0) == "\u{20AC}0" && LookMath.eur0(-1342.5) == "\u{2212}\u{20AC}1,343" && LookMath.num(1920) == "1,920"
              && LookMath.num(211.5) == "211.5")
    check("days read short, with the year only when it differs",
          LookMath.dayShort("2026-12-15", "2026-03-15") == "15 Dec" && LookMath.dayShort("2027-05-01", "2026-03-15") == "1 May 2027"
              && LookMath.day("2026-12-15", "2026-03-15") == "Tue 15 Dec" && LookMath.monthName("2026-02-01") == "February")

    let rings = LookMath.rings(look, onBudget: false)
    check("three rings: what is yours, an average month and inside living costs",
          rings.map(\.key) == ["yours", "month", "living"] && rings[0].centre == 34000 && rings[2].centre == 2200
              && rings[2].caption == "a month, December to February")
    check("the living ring splits by class and puts the rest together",
          rings[2].slices.map { [$0.key: $0.amount] } == [["discretionary": 800], ["fixed": 1000], ["variable": 300], ["other": 100]])
    check("on budget moves what the month leaves", LookMath.rings(look, onBudget: true)[1].centre == 2800)
    check("every slice opens a table",
          rings.allSatisfy { ring in ring.slices.allSatisfy { LookMath.topic(for: ring.key, slice: $0.key) != nil } }
              && LookMath.topic(for: "yours", slice: "yours") == "hold" && LookMath.topic(for: "month", slice: "left") == "levers")

    let topics = LookMath.topics(look)
    check("tables with nothing behind them are left out",
          topics.map(\.key) == ["hold", "tax", "living", "slipping", "recurring"])

    let hold = LookMath.holdTopic(look)
    check("hold lists accounts by balance with where each comes from",
          hold.rows.prefix(3).map(\.label) == ["Savings", "Current", "Card (owed)"]
              && hold.rows[0].detail == "Savings, from your transfers, 15 Mar" && hold.rows[0].amount == "\u{20AC}79,000.00")
    check("an invoice still to come counts, one already paid shows without counting",
          hold.rows.contains { $0.label == "INV-2, February" && $0.amount == "\u{20AC}20,000.00" && $0.detail == "160 hours, CAD 31,080, due Mon 30 Mar" }
              && hold.rows.contains { $0.label == "INV-1, January" && $0.amount.isEmpty && $0.detail.hasPrefix("Paid into your bank 14 Mar") })
    check("hold ends on the tax and what is yours",
          hold.rows.suffix(2).map(\.amount) == ["\u{2212}\u{20AC}88,000.00", "\u{20AC}34,000.00"]
              && hold.note == "Cash of \u{20AC}77,000 plus \u{20AC}20,000 owed to you and \u{20AC}25,000 at the broker, less \u{20AC}88,000 of tax. That leaves \u{20AC}34,000.")
    check("the broker row names the rate and that it is all in cash",
          hold.rows.first { $0.label == "Broker" }?.detail == "USD 27,931.76, all in cash, at 0.89342, ECB rate of 9 Mar")

    let living = LookMath.livingTopic(look)
    check("living lists every category with its own lines to open, and a total",
          living.rows.count == 6 && living.rows[0].category == "Rent" && living.rows.last?.label == "Total" && living.rows.last?.category == nil)
    let fixed = LookMath.livingTopic(look, slice: rings[2].slices[1])
    check("a living slice opens only its own categories, with their total",
          fixed.rows.map(\.label) == ["Rent", "Total"] && fixed.title == "Living costs: Fixed" && fixed.rows.last?.amount == "\u{20AC}1,000")
    let other = LookMath.livingTopic(look, slice: rings[2].slices[3])
    check("the other slice holds the classes without a name and categories without a class",
          other.rows.map(\.label) == ["Card (merchant not visible)", "Food staples", "Total"])

    let tax = LookMath.taxTopic(look)
    check("the tax table starts from what was billed and names the brackets",
          tax?.rows.first?.label == "Billed to 28 Feb" && tax?.rows.first?.detail == "2 invoices, 100 hours"
              && tax?.rows.contains { $0.label == "Income tax" && $0.detail == "Brackets of 35.82%, 37.48%" } == true
              && tax?.note == "Nexus's own estimate, not a filing. File before Sat 1 May 2027.")
    let arcs = GlanceMath.arcs(look.glance.today.slices)
    func tap(_ x: Double, _ y: Double) -> String? { GlanceMath.arc(x: x, y: y, width: 200, height: 200, lineWidth: 14, arcs: arcs) }
    check("a tap on the ring picks the arc under it, clockwise from the top",
          tap(100, 7) == "tax" && tap(193, 100) == "tax" && tap(7, 100) == "yours" && tap(60, 12) == "yours")
    check("a tap a stroke's width off the ring still counts, the middle and the corners do not",
          tap(100, 28) == "tax" && tap(100, 100) == nil && tap(2, 2) == nil)
    check("a recurring charge says its rhythm and the proposal",
          LookMath.recurringTopic(look).rows.first?.detail == "Monthly, was due 1 Mar. Nexus proposes: keep")
}
