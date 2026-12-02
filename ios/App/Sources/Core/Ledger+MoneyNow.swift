import Foundation

/// Money now reads one answer from the database, the same one the web start page reads.
extension Ledger {
    /// Loads nx_money_now. It fails on its own: the other tabs keep working when it cannot load.
    func reloadMoneyNow() async {
        do {
            let raw = try await backend.rpc("nx_money_now", [:])
            moneyNow = try JSONDecoder().decode(MoneyNow.self, from: JSONSerialization.data(withJSONObject: raw))
            moneyNowError = nil
        } catch {
            moneyNowError = error.localizedDescription
        }
    }

    /// Fetches the banks again while you are looking, which the bank allows. Without `force` the
    /// server skips it when the last fetch is younger than accounts.refresh_min_minutes.
    func fetchBanks(force: Bool) async {
        guard !fetchingBanks else { return }
        fetchingBanks = true
        defer { fetchingBanks = false }
        do {
            let data = try await backend.function("accounts", ["action": force ? "sync" : "refresh"])
            let answer = try? JSONDecoder().decode(BankRefresh.self, from: data)
            if force || answer?.refreshed == true {
                // The rings read the same money, so they move with it.
                await reloadMoneyNow()
                await reloadGlance()
                await reloadLook()
            }
        } catch {
            moneyNowError = error.localizedDescription
        }
    }

    /// Loads nx_look, the facts behind the rings. It fails on its own, like the glance.
    func reloadLook() async {
        do {
            let raw = try await backend.rpc("nx_look", [:])
            look = try JSONDecoder().decode(Look.self, from: JSONSerialization.data(withJSONObject: raw))
            lookError = nil
        } catch {
            lookError = error.localizedDescription
        }
    }

    /// The spending lines of one category from a day on, newest first: what a look-through row is made of.
    func lines(category: String, from: String) -> [Transaction] {
        transactions.filter { $0.category == category && $0.booked_on >= from }
    }

    /// Marks an alert (such as a tax pot top-up) as done, so it no longer shows.
    func markAlertDone(_ id: String) async {
        do {
            try await backend.update("nx_alerts", id: id, ["seen_at": ISO8601DateFormatter().string(from: Date())])
            await reloadMoneyNow()
        } catch {
            moneyNowError = error.localizedDescription
        }
    }
}
