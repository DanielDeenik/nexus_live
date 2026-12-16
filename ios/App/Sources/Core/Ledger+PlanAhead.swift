import Foundation

/// Plan ahead reads one answer from the database, the same one the web page reads.
extension Ledger {
    /// Loads nx_plan_ahead. It fails on its own: the other tabs keep working when it cannot load.
    func reloadPlanAhead() async {
        do {
            let raw = try await backend.rpc("nx_plan_ahead", [:])
            planAhead = try JSONDecoder().decode(PlanAhead.self, from: JSONSerialization.data(withJSONObject: raw))
            planAheadError = nil
        } catch {
            planAheadError = error.localizedDescription
        }
    }
}
