# ProfileTrim CLI (`@quicksilverlab/profiletrim-cli`)

**100% local, zero-dependency CLI to calculate 2026 Klaviyo billing tier cliffs, cross-reference Shopify purchaser exports, strip Apple Mail Privacy Protection (MPP) false opens, and generate ready-to-upload bulk-suppression CSVs + Two-Person Finance/Ops renewal worksheets.**

- **Zero customer data uploaded:** Pure Node.js (`>=18`) with zero runtime dependencies and zero network API calls (enforced by automated tests).
- **Exact 2026 Klaviyo published Email tier schedule** (250/500 free floor through 150,000 profiles) plus contracted-rate overrides (`--current-fee`, `--target-fee`).
- **10× monthly send-cap guard:** Warns before a downgrade would send-cap your monthly campaign volume.
- **Shopify purchaser & safety exclusions:** Automatically protects recent Shopify buyers (ignoring refunded/cancelled orders), VIP/wholesale tags, young onboarding profiles, and active clickers.
- **Apple MPP defense (`--ignore-opens`):** Optionally ignore machine-inflated opens and suppress strictly on click/order inactivity.
- **Honest Renewal Worksheet:** Generates a Markdown sign-off checklist for Finance + Marketing Ops with UTC `T-7 / T-5 / T-48h` milestones and Klaviyo's up-to-72-hour billing count-lag warning.

> Prefer a browser-local visual UI instead of the terminal? Use **[profiletrim.com](https://profiletrim.com)** (also 100% browser-local — zero bytes uploaded).

---

## Quick Start

Run directly with Node `>=18` (no install or clone required):

```bash
# 1. Instant 2026 Klaviyo tier-cliff + 10x send-cap check
npx github:quicksilverlab/profiletrim-cli tier --active 52400 --sends 420000 --renewal-date 2026-12-28

# 2. Try local CSV audit + Shopify buyer protection + Apple MPP defense on built-in sample data
npx github:quicksilverlab/profiletrim-cli audit --sample --as-of 2026-12-10 --ignore-opens --renewal-date 2026-12-28
```

---

## Commands

### 1. `tier` — Offline Tier-Cliff & Send-Cap Check

Answers one concrete question before renewal: **"How many active profiles separate us from the next cheaper Klaviyo plan, and is our monthly send volume safe on that lower tier?"**

```bash
node ./bin/profiletrim.mjs tier \
  --active 52400 \
  --sends 420000 \
  --renewal-date 2026-12-28 \
  --out-worksheet ./renewal-worksheet.md
```

Supports negotiated/legacy contracts via `--current-plan-cap`, `--current-fee`, `--target-cap`, and `--target-fee`.

### 2. `audit` — Local Klaviyo CSV + Shopify Purchaser Exclusion Audit

Processes arbitrarily large Klaviyo profile CSV exports strictly on your machine and emits:
1. Terminal tier-cliff & safety exclusion summary (or `--json` for CI/pipelines)
2. `--out-suppress <file.csv>` — filtered list of eligible emails ready for Klaviyo Bulk Suppress
3. `--out-worksheet <file.md>` — Finance + Ops pre-renewal sign-off worksheet

```bash
node ./bin/profiletrim.mjs audit \
  --profiles ./klaviyo-profiles.csv \
  --orders ./shopify-orders.csv \
  --inactive-days 180 \
  --purchaser-window-days 90 \
  --min-age-days 30 \
  --ignore-opens \
  --vip-tags "vip,wholesale,ambassador,staff" \
  --sends 420000 \
  --renewal-date 2026-12-28 \
  --out-suppress ./ready-to-suppress.csv \
  --out-worksheet ./renewal-worksheet.md
```

#### Important Klaviyo Billing Notes Built Into Every Audit
- **Unsubscribed != Suppressed:** Profiles with `NEVER_SUBSCRIBED` or `UNSUBSCRIBED` consent still count as billable active profiles in Klaviyo unless explicitly suppressed.
- **Up to 72-hour billing count lag:** Large bulk suppressions can take up to 72 hours to reflect in Klaviyo's billing count, which is why the generated worksheet schedules `T-7 Preview → T-5 Approval → T-48h Final Check`.
- **Honest DIY guardrail:** If the potential gross fee drop is `$19/mo` or less, the CLI explicitly recommends keeping suppression DIY rather than paying for recurring tooling.

---

## Programmatic API

```js
import { analyzeTierGap, auditProfilesCsv } from "@quicksilverlab/profiletrim-cli";

const result = analyzeTierGap({
  activeProfiles: 52400,
  plannedMonthlySends: 420000,
  renewalDateIso: "2026-12-28"
});
console.log(result.profilesToDrop, result.monthlyDropUsd, result.verdict);
// 2400 70 'DROP_NOW'
```

## Development & Verification

```bash
npm test
```

All tests verify 2026 tier math, free-tier floor (`250` profiles / `500` sends), `10×` send-cap protection, RFC-4180 CSV edge cases, Shopify purchaser & Apple MPP exclusion rules, and assert **zero network imports** anywhere in `bin/` or `src/`.

## License

MIT © 2026 Quicksilver Lab · [profiletrim.com](https://profiletrim.com) · Contact: `hello@profiletrim.com`
