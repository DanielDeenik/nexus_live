// Checks for Plan ahead on made-up figures: the answer of nx_plan_ahead decodes as the database
// writes it, the first month with room, and the line that says when a cost fits (the same wording
// as the web page). Runs without Xcode: ios/scripts/check-core.sh
import Foundation

func planAheadChecks() {
    let json = """
    {"as_of": "2026-12-16T10:12:37.773941+00:00", "forecast_at": "2026-12-16T05:47:02.904+00:00", "currency": "EUR",
     "start_eur": -1000.00, "buffer_months": 1, "buffer_eur": 500,
     "kinds": [{"key": "holiday", "label": "Holiday"}, {"key": "big_cost", "label": "Bigger cost"}],
     "months": [
       {"month": "2027-01", "in_eur": 3000, "living_eur": 0, "invest_eur": 0, "planned_eur": 0, "free_eur": 2000, "room_eur": 0},
       {"month": "2027-02", "in_eur": 4000, "living_eur": 2000, "invest_eur": 1000, "planned_eur": 0.00, "free_eur": 3000, "room_eur": 250.5}],
     "costs": [
       {"id": "a", "kind": "holiday", "title": "Summer", "amount_eur": 3000, "wanted_month": "2027-07", "status": "planned", "note": null,
        "state": "later", "fits_from": "2027-10", "paid_in": "2027-10", "wanted_after_horizon": false, "invest_cut_eur": 400},
       {"id": "b", "kind": "big_cost", "title": "Sofa", "amount_eur": 1200, "wanted_month": null, "status": "booked", "note": "in store",
        "state": "fits", "fits_from": "2027-05", "paid_in": "2027-05", "wanted_after_horizon": false, "invest_cut_eur": null}],
     "done": [{"id": "c", "kind": "holiday", "title": "Ski", "amount_eur": 900, "wanted_month": "2026-02", "status": "paid", "note": null}]}
    """
    guard let plan = try? JSONDecoder().decode(PlanAhead.self, from: Data(json.utf8)) else {
        check("the answer of nx_plan_ahead decodes", false)
        return
    }
    check("the answer of nx_plan_ahead decodes", plan.months.count == 2 && plan.costs.count == 2 && plan.done.first?.state == nil)
    check("plan ahead: the first month with room", plan.firstRoom?.month == "2027-02")
    check("plan ahead: investing a month is the most of any month", plan.investPerMonth == 1000)
    check("plan ahead: kind labels from the answer", plan.kindLabel("big_cost") == "Bigger cost" && plan.kindLabel("other") == "other")

    let en = Locale(identifier: "en_US")
    check("plan ahead: month label", PlanAhead.monthLabel("2027-07", locale: en) == "Jul 2027")
    check("plan ahead: no label for a bad month", PlanAhead.monthLabel("2027-13", locale: en) == "" && PlanAhead.monthLabel(nil) == "")

    let money: (Double) -> String = { "EUR \(Int($0))" }
    check("plan ahead: a cost wanted too early says when it fits and the investing cut",
          PlanAhead.fitLine(plan.costs[0], money: money, locale: en)
              == "Not by Jul 2027: fits from Oct 2027. Invest EUR 400 less a month until then and it fits.")
    check("plan ahead: a cost with no month wanted fits from its month",
          PlanAhead.fitLine(plan.costs[1], money: money, locale: en) == "Fits from May 2027.")
}
