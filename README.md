# ProfileTrim CLI

Estimate a Klaviyo email tier change and prepare a shortlist for manual review. The CLI works offline with Node.js 18 or newer. It makes no requests, changes no profiles and has no runtime dependencies.

## Give your client a renewal decision

**A final campaign puts the lower quote 4,000 sends over its limit.** [Read the one-page client brief (PDF)](examples/renewal-decision.pdf). The fictional example shows which decision to make, what would change it and how to check the next invoice.

**Would moving it to next month help?** [Compare both bills](examples/campaign-cost-review.md). In this fictional extension, postponing the whole campaign creates a different shortfall. See when splitting the audience could help and how to tell if the work is worth it.

**Missing a store or a quote?** [Copy a request for one billing owner](examples/billing-handoff.md). A filtered billing export can still include other clients. Keep the file private.

1. Before looking at the result, write down what your team would have done. [Check the numbers](examples/agency-renewal.md) or [download the free worksheet](https://raw.githubusercontent.com/quicksilverlab/profiletrim-cli/main/examples/renewal.xlsx). Use a local spreadsheet app. Keep all client records on your machine.
2. [Copy the blank client note](examples/client-note.md) into your own report or adapt the [printable source](examples/renewal-decision.html). Replace every example and check the arithmetic before sharing. You can deliver the resulting client note under your agency’s name. No referral, logo, signup or payment required.
3. **For US lifecycle teams** · Try this as a second check on your next ten monthly renewals in order. Start with one. If it helps, use it for the next client. [Tell the makers](mailto:hello@profiletrim.com) only whether your decision changed, the minutes spent and whether you used it twice. Keep names, counts, prices and files private. Email reveals your sender address.

## Run locally

Download and extract the [current source](https://github.com/quicksilverlab/profiletrim-cli/archive/refs/heads/main.zip). Check that `node ./bin/profiletrim.mjs --version` reports `2.0.2` or later before using the CLI. Run the sample from the extracted directory. No installation, account, API key or customer data is needed.

**If you used tier or audit in 2.0.1 or earlier**, set aside the old decision, worksheet and JSON. Earlier versions could infer a send allowance from profile count, use a reference price or show headroom without actual usage. Rerun with the [billing inputs below](#check-a-tier) before acting. A 10,000-profile cap alone cannot tell you whether 90,001 sends fit. If the quoted allowance is 90,000, the forecast is one send over.

**If you used 2.0.0**, rerun any check where observed sends exceeded the forecast, the alternative cost more than staying put, or an invoice and a proposal appeared together. Those cases could show an unsupported benefit.

## Review the next ten renewals

Run these commands from the package directory. They use [ten synthetic billing families](examples/renewals.json) with no customer records.

```bash
node ./bin/profiletrim.mjs portfolio --sample
node ./bin/profiletrim.mjs portfolio --input ./examples/renewals.json --json
```

**Start with A.** The active count is 185 over the lower cap. Allowing for 60 more profiles raises the gap to 245. The operator has documented 270 eligible profiles, leaving a cushion of 25. One more campaign could consume the 80,000 sends left. Finance should verify the lower quote and the account owner should compare the value of future purchases at risk plus staff time with the possible \$51 benefit for this cycle.

**Decline D, G and J.** D has room already. G would cost \$4 more after the fee. J can get the same outcome free. Use the existing tools and check the next invoice. Hold the six remaining cases. For example, H starts 285 profiles above the target. Growth takes it to 345, beyond the pilot’s limit. These examples test boundary conditions and say nothing about how common an opportunity is.

### Prepare a private portfolio

Before running the report, record what each owner planned to do without the service. Consolidate a parent and its billed children into **one row per independent billing family**. Use only anonymous monthly totals. Keep the file and any label mapping outside source control. The command accepts either a local JSON file or standard input and writes only the report to standard output.

```bash
node ./bin/profiletrim.mjs portfolio --input - < /path/to/anonymous-renewals.json
```

Use a JSON array with the fields below. All counts, hours and USD cents must be nonnegative whole numbers. Supply actual contract limits. The portfolio check never guesses a send allowance from the profile cap.

| Input | Meaning |
|---|---|
| `family` | Anonymous uppercase letter, optionally followed by up to three digits. Repeated labels put every copy on hold. Different labels for the same family cannot be detected. |
| `active`, `current_cap`, `lower_cap` | Latest billable count, current profile limit and quoted lower limit. |
| `new_profiles_buffer`, `eligible_documented` | Conservative growth estimate through renewal and count reviewed for eligibility. |
| `sends_observed`, `sends_projected`, `lower_send_cap` | Sends used, full-cycle forecast and quoted allowance. Use one cycle. The forecast must include the sends already made and fit a positive allowance. |
| `current_cents`, `lower_cents`, `fee_cents` | Same billing component and period, current charge, lower quote and proposed or actual service charge. |
| `meter_age_hours`, `hours_to_renew` | Age of the reading, rounded up, and time remaining, rounded down. |
| `contract_checked`, `coverage_checked`, `downgrade_path_checked` | Set each to true only after verifying the contract, candidate history and consent exclusions, and how the lower tier would take effect. |
| `same_result_free` | Set true if an existing tool or process can achieve the same outcome free. Use null if uncertain. |
| `new_bill_cents`, `comparable_bill` | Leave null and false until the next bill is available. Verify period, rates, plan components, taxes and credits before marking it comparable. |
| `without_service_cents`, `baseline_checked` | Optional documented cost of the best comparable alternative, excluding the service fee. Include staying put. Missing evidence leaves the comparison blank. |

Any extra field or unrecognized label rejects the entire file. Do not include names, account IDs, credentials, individual profiles, raw invoices or notes. The CLI cannot verify that the counts or flags are truthful.

### Make the decision

- **Hold** when data is missing, the meter is over 24 hours old, sends exceed the allowance, fewer candidates qualify than needed, the buffered gap exceeds 300 profiles or renewal is 72 hours away or closer. The timing rule is a conservative screen. More time does not guarantee a billing change.
- **No sale** when the owner can achieve the same outcome free, there is no buffered gap or the fee consumes the price difference. A documented alternative costing at most the lower quote plus the fee also rules out a sale. Marking a baseline as checked without a valid amount puts the proposal on hold.
- **Review** means a billing owner should check the trade-off. Decline if staff cost and lost contribution would consume the benefit. The CLI leaves those costs for the owner. Use the worksheet to include them. Review can appear without a checked alternative and never authorizes a plan change or profile suppression.
- **Reconciled** compares a supplied, checked invoice independently of the planning screen. Use the actual service fee in this step. The proposal columns stay blank. A comparison against doing it yourself also requires a checked baseline, downgrade path and free option. No value is annualized.

### Separate a smaller bill from value added

For A, try setting `new_bill_cents` to `72000`, `comparable_bill` to `true`, `without_service_cents` to `72000` and `baseline_checked` to `true`. With a \$790 starting charge and \$19 fee, the report shows three different results.

| Question | Calculation | Result |
|---|---|---:|
| How much did the bill fall? | Current charge less the new charge | \$70 |
| What changed after the fee? | Bill decrease less the fee | \$51 |
| What did the service add against the documented alternative? | No-service cost less new charge and fee | −\$19 |

A baseline comparison is conditional on the owner’s evidence. Before renewal, `projected_vs_baseline_cents` compares the checked alternative with the quote and fee. After renewal, `incremental_vs_baseline_cents` uses the confirmed bill and fee. Track staff time and lost contribution separately. A smaller bill alone cannot establish cause.

## Check a tier

Run this fictional example from the package directory. Replace every value with evidence from one billing family and cycle for an actual review.

```bash
node ./bin/profiletrim.mjs tier \
  --active 52400 --sends 420000 --used-sends 60000 --candidates 300 \
  --current-plan-cap 55000 --current-fee 790 --target-cap 50000 \
  --target-fee 720 --target-send-limit 500000 \
  --renewal-date 2026-12-28 --out-worksheet ./renewal-worksheet.md
```

At 52,400 active profiles, reaching 50,000 requires 2,400 eligible profiles. With only 300 candidates, the verdict is `INSUFFICIENT_CANDIDATES`. The remaining gap is 2,100 and the fee reduction is unverified.

For a review, enter the current Billing count (`--active`), current charge (`--current-fee`), quoted target profile cap (`--target-cap`), monthly fee (`--target-fee`) and send allowance (`--target-send-limit`). Use the same USD billing component. Supply `--current-plan-cap` to replace the reference current cap. The reference table is illustrative. It never supplies an allowance or proves a fee difference.

Read `--used-sends` from Billing. Only enter zero if the meter shows zero. Include those sends in the full-cycle `--sends` forecast. Either count exceeding the quoted allowance gives `SEND_CAPPED`, even if the other count is missing. A forecast below usage gives `FORECAST_CONFLICT` unless an overage already blocks the change. A zero quoted allowance is invalid.

For a positive profile gap, supply enough eligible `--candidates` after exclusions or use the audit. Missing evidence withholds a positive decision. The tool cannot verify entered figures. Confirm the plan terms, renewal date and exclusions before changing anything in Klaviyo.

## Audit local files

```bash
node ./bin/profiletrim.mjs audit --sample --as-of 2026-12-10 --json

node ./bin/profiletrim.mjs audit \
  --profiles ./klaviyo-profiles.csv --orders ./shopify-orders.csv \
  --inactive-days 180 --purchaser-window-days 90 --min-age-days 30 \
  --vip-tags "partner,founder" --sends 420000 \
  --out-suppress ./review.csv --out-worksheet ./renewal-worksheet.md
```

Use a complete UTF-8 export with unambiguous columns. The CSV parser holds the entire file in memory. The commands above demonstrate a synthetic sample and a shortlist, respectively. Neither establishes plan fit. For a billing review, include the same [billing inputs](#check-a-tier) as `tier`, including `--active`. The audit derives the candidate count from the file. A file estimate alone cannot establish billable active profiles.

```csv
Email,Profile Created On,Last Open,Last Click,Email Suppression,VIP,Tags,Order Count,Last Order Date
example@example.org,2024-01-01,2024-05-01,2024-04-15,false,false,standard,0,
```

- Use ISO dates or timestamps. Missing, impossible, future or out-of-order activity dates are held for review. A profile must be old enough to cover the full inactivity window and minimum age.
- A candidate needs a known active or unsuppressed status, evidence of VIP status or meaningful tags, and either a zero order count or a dated purchase outside the protection window. Recent purchasers are protected. The optional Shopify orders file adds exclusions. An unmatched address alone cannot establish that someone has never bought.
- VIP flags override ordinary tags. Additional tags extend the built-in protection for VIP, wholesale, staff, employee and ambassador tags. Duplicate email records are withheld together.
- `--ignore-opens` ignores **all** opens, including human opens. It cannot identify Apple Mail Privacy Protection opens. A valid last click date remains required.
- `--out-suppress` writes a **manual review file** containing email addresses. Never auto-upload it. Keep the file private and verify each record before acting. JSON and worksheet output contain counts and no candidate addresses.

## Programmatic use

```js
import { analyzeTierGap, auditProfilesCsv } from "@quicksilverlab/profiletrim-cli";

const result = analyzeTierGap({
  activeProfiles: 52400,
  currentPlanCap: 55000, currentMonthlyFee: 790,
  targetCap: 50000, targetMonthlyFee: 720, targetSendLimit: 500000,
  usedMonthlySends: 60000, plannedMonthlySends: 420000,
  candidateSuppressCount: 300
});
console.log(result.profilesToDrop, result.canReachTarget, result.verdict);
// 2400 false INSUFFICIENT_CANDIDATES
```

Consumers should treat `canReachTarget` as a three-state value. It is true only when the target fits the supplied send and profile constraints. It is false when either constraint fails and null when evidence is missing or contradictory. The single-tier check omits future growth, time to renewal and the cost of the best alternative. Use the portfolio and worksheet for those questions. `monthlyDropUsd` and `annualizedDropUsd` are null unless `canReachTarget` is true. They are potential gross rate differences. Neither measures realized savings. Check `currentFeeSource`, `targetFeeSource`, `targetCapSource` and `sendLimitSource` for `entered`. Never pass table values back as quoted inputs. `hasEnoughCandidates` describes profile coverage alone. `READY_FOR_REVIEW` replaces `DROP_NOW`. Review the returned `exclusions.needsReview` and `exclusions.reviewReasons` before using any candidate data.

### Migrating from version 1

Each flag may appear once. Supply a distinct new path for each output file. Existing files are protected from overwrites. Audit JSON now reports `options.vipTagCount` in place of private tag names. Discard old recommendations and rerun with current terms before a manual decision.

## Verification

Run `npm test` with Node.js 20.11 or newer.

MIT © 2026 Quicksilver Lab · [Browser calculator](https://profiletrim.com)
