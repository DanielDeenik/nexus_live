# Notion Money link

Every bank line from `notion.sync_from` on is a page in a Notion database. You classify there; Nexus follows.

## Who owns what

| Field | Owner | In Notion |
|---|---|---|
| Item, Date, Amount, Type, Account, Description, Signed amount | the bank (Nexus) | written by Nexus; an edit is written back over |
| Nexus category | Notion | change it and the rules leave the line alone; clear it and the rules take it back |
| Category (group) | Notion | a shop rule (`notion.shop_groups`) first, else the category through `notion.category_groups`; set it by hand and it stays |
| Serves, Project, Worth it | Notion | tags of `tags.dimensions`; a cleared tag goes back to the rules |
| Reviewed | Notion | ticked with a Worth it tag, the line is confirmed |
| Nexus ID | Nexus | the key of the line; do not edit |

Amount is the size of the line; Type carries its kind (Income, Expense, Transfer for own-account moves). Signed amount, when `notion.properties` names it, is the amount with its sign: minus for money out, plus for money in.
Pages you add yourself (assets, liabilities) have no Nexus ID and are left alone. A page you delete is not made again.

## How a run works

`nexus/notion` runs every ten minutes (cron job `nexus-notion`, logged as agent `notion_sync`):

1. Reads the pages edited since the last run and compares each with what both sides last agreed (`nx_notion_links.synced`). A difference is a Notion edit; classification edits go into Nexus through `nx_notion_apply` and win over a Nexus change to the same field.
2. Writes the pages whose line changed in Nexus and makes pages for new lines, at most `notion.max_writes_per_run` a run at `notion.requests_per_second`. The first fill spreads over several runs.

## Connect

1. Notion, Settings, Connections, Develop or manage integrations: a new internal integration with read and update content.
2. The Money database, its menu, Connections: add the integration.
3. Nexus Decision, Settings, Notion Money: paste the secret. Nexus checks the database has the properties named in `notion.properties` and keeps the secret in Vault.

## Settings (app_config)

In the migration: `notion.api_base`, `notion.api_version`, `notion.requests_per_second`, `notion.max_writes_per_run`, `notion.max_reads_per_run`, `notion.run_lock_seconds`, `notion.pull_overlap_seconds`, `notion.properties`, `notion.types`.

Personal, loaded with SQL and not in the repo: `notion.data_source_id`, `notion.sync_from`, `notion.category_groups` (Nexus category to group), `notion.shop_groups` (shop rules: a regex on shop, payee or description, the group, optionally only money out or in).
