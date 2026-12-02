# Money now

The start page of Nexus Decision. It begins with what the bank says you have, and every number says when it is from.

## What it shows

| Block | Where it comes from |
|---|---|
| Cash | Each account's balance: the bank's own figure where the bank feeds it (Enable Banking); for an account in `money.followed_accounts` (a savings account the bank feed cannot show), its last figure plus every transfer to or from it seen on your other accounts since; else opening balance plus the lines Nexus has. Accounts at zero without a feed (closed) are left out. An account older than `accounts.stale_days` is flagged. |
| Tax to set aside | The live tax forecast (`nx_tax_forecast_live`), as the rest of Nexus counts it. |
| Free to spend now | Cash less tax to set aside less fixed costs still due this month. |
| Free once invoices are paid | The same plus the invoices you sent that are not paid yet, with their due dates. An invoice whose payment is already in the bank (a line of a class in `money.payment_match`, within its tolerance of the euro amount, on or after the invoice period) no longer counts, and the page asks you to mark it paid in Moneybird. |
| This month | Money in and out by the Notion Category (`category_group`, else `notion.category_groups`), leaving out own transfers and `money.transfer_groups`. |
| Business costs | The expense agent's `expenses`: this month, this year, and how many have no receipt since `moneybird.sync_from`. |
| Tax | Owed on income so far, by year end, and the filing date. |
| Investments and net worth | eToro and Wise at the newest ECB rate; net worth is cash plus investments less tax to set aside, the same sum the snapshot table works out itself. Invoices still due are not in it. A snapshot a night (`nexus-net-worth`, 23:55) builds the trend over `money.trend_days`. |
| How fresh | When each feed last brought in new figures. |

All of it comes from one call, `nx_money_now()`. Every amount on the page carries its sign: plus and green for money in, minus and red for money out.

## How fresh the figures are

| Feed | How often |
|---|---|
| Banks (Enable Banking) | Four background fetches a day (`nexus-accounts-sync`), plus a fetch whenever Money now opens and the last one is at least `accounts.refresh_min_minutes` old. That fetch carries your own address and browser (`Psu-Ip-Address`, `Psu-User-Agent`), so the bank counts it as you looking and its background limit does not apply. Scheduled fetches never carry them. |
| eToro | Every quarter hour (`nexus-etoro`). |
| Moneybird | Every quarter hour (`nexus-sync-moneybird`). |
| Notion | Every ten minutes (`nexus-notion`). |
| Amex | No feed yet: monthly statement import. |

## Tax pot

The tax to set aside lives in a Wise jar whose name matches `money.tax_pot.jar_match` (a EUR jar named Tax). Money now shows what is in it, what is needed (the tax to set aside) and what is still short.

When a client payment lands in Wise, the quarter-hour job (`nexus-etoro`, action `quick`) sees a main balance rise by an open invoice's amount, within `money.payment_match.tolerance`, and raises an alert: put the payment times the forecast's set-aside rate in the tax jar; the rest is free to move on. Wise lets a personal API token read balances but not statements, and not move invested money, so you make the move in the Wise app. Mark the alert done on Money now.

Turn on Wise Interest for the jar's currency in the Wise app if you want the pot invested until the tax is due: it is a money market fund, not a deposit.

## The rings and the look-through use the same money

What you hold and owe behind the rings (the phone's Today ring, the web look-through and
`nx_glance`) takes cash, the accounts, the invoices still to come and free to spend from Money
now (`nx_glance_hold` over `nx_glance_facts`, migration `20261202000005`). So the ring counts
savings followed through transfers, never counts an invoice already paid into the bank, and
"Yours" is cash plus invoices still to come plus investments, less the tax to set aside. The
assignment's pot and runway move by the same difference. `nx_money_now_from(facts)` is Money
now worked out from facts already read, so the look-through reads the facts once.
