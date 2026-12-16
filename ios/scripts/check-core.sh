#!/usr/bin/env bash
# Compiles the UI-free core files with plain swiftc (Linux or macOS, no Xcode) and runs their checks.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
swiftc -O -o "$out/checks" App/Sources/Core/PlanMath.swift App/Sources/Core/Deeplink.swift App/Sources/Core/Models.swift App/Sources/Core/SpendModels.swift App/Sources/Core/Glance.swift App/Sources/Core/MoneyNow.swift App/Sources/Core/Look.swift App/Sources/Core/PlanAhead.swift Checks/plan_math_checks.swift Checks/deeplink_checks.swift Checks/spend_checks.swift Checks/glance_checks.swift Checks/subscription_checks.swift Checks/tag_checks.swift Checks/money_now_checks.swift Checks/look_checks.swift Checks/plan_ahead_checks.swift Checks/main.swift
"$out/checks"
