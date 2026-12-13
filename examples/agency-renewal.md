# When a smaller Klaviyo list still needs the larger plan

The team has scheduled 95,000 emails. The last campaign on the calendar will add 9,000 more. Can finance sign off on a cheaper plan that includes 100,000 emails?

**Hold the change.** That campaign puts the forecast 4,000 over the allowance. Even if every profile on the review list qualifies, the quote still falls short.

[Download the offline worksheet](https://raw.githubusercontent.com/quicksilverlab/profiletrim-cli/main/examples/renewal.xlsx) · [Inspect the formulas](build_sheet.py) · [See ten more cases](renewals.json)

## Bring the campaign calendar to the renewal meeting

These are fictional monthly USD quotes for one billing family. Use the actual written terms for yours. The numbers below are illustrations, independent of Klaviyo's published prices.

| What the team checked | Current | Proposed |
| --- | ---: | ---: |
| Monthly email bill | \$230 | \$180 |
| Active profile limit | 11,000 | 10,000 |
| Planned emails the quote must cover | 104,000 | 104,000 |
| Emails included in the example quote | 110,000 | 100,000 |

**Account lead.** There are 10,300 active profiles. The team has reviewed 300 candidates after protecting recent buyers, VIPs and other exclusions. Even with zero growth, that leaves no room for one more subscriber or one more exclusion. A count alone never authorizes a suppression.

**Campaign lead.** Open **Worked example**. Change B16 from `95000` to `104000`. The decision moves to **Hold**. Keep the campaign in the forecast if it belongs in this billing cycle. Check the cost of enough volume before accepting any quote.

**Finance.** Suppose the campaign moves to a later cycle for business reasons. Restore `95000` and check that later cycle separately. This month now has 5,000 sends left. The decision changes to **No sale**. The account owner already documented a direct route to the same \$180 price.

## Why paying \$50 less can leave you \$19 worse off

Suppose someone charged \$19 to obtain that price anyway. This is a hypothetical fee. The worksheet is free.

| Question finance can answer | One cycle |
| --- | ---: |
| How far did the invoice fall? | \$230 − \$180 = \$50 |
| How much did we keep after the fee? | \$50 − \$19 = \$31 |
| What did the help add over the direct route? | \$180 − \$180 − \$19 = **−\$19** |

Try a different case. If the team has confirmed that staying at \$230 is its best independent option, set B23 to `No` and B28 to `230`. The fee leaves \$31 for the month before additional staff cost or lost contribution. Enter `31` in B29 and that advantage disappears.

## Use it on a real quote

1. **Write down your decision before running the check.** Save a fresh local copy and use the blank **Renewal** tab for one independently billed family. Use the same monthly email component throughout. Include required extras. This sheet assumes the current price is available again. Set aside contracts with changing renewal rates, uncertain overages or unclear account groupings.
2. **Enter values in blue.** Use whole counts, USD amounts with at most two decimal places and the Yes or No dropdowns. Leave unknowns blank. Use aggregates only. Avoid dates, percentages, formulas, pasted records and account identifiers. Count each email once, including automated flows. A future billing cycle starts with zero used sends.
3. **Read the reason beside the decision.** Hold means a limit or evidence needs attention. No sale means skip outside help on these figures. Review means the billing owner should check the trade-off. Verify the actual timing and consent before any action. Keep this sheet local and print just the active tab for an authorized colleague.
4. **Return when the invoice arrives.** Leave the original assumptions intact. Complete the last section only with a comparable bill and the actual fee. If the free route and observed price disagree, the sheet withholds the comparison. Review staff time and any lost contribution separately. Record whether the decision changed and whether the check helped on a second account.

The 300-profile review limit, 24-hour meter freshness rule and more than 72 hours of lead time are conservative worksheet limits. [Klaviyo's billing guide](https://help.klaviyo.com/hc/en-us/articles/115000976672) explains that a large cleanup can take up to 72 hours to appear in billing. Verify how and when a lower tier would take effect. The sheet cannot verify the facts you enter or change an account.

## Reproduce the checks

This macro-free workbook was tested by recalculating it in LibreOffice Calc. Use an app that supports `ISFORMULA` and automatic recalculation. Try the 104,000 case first. If the result fails to change to Hold, stop. The protection against accidental edits has no password and provides no privacy protection.

For a separate calculation of the profile gap and send allowance, follow the [local setup](../README.md#run-locally) with Node.js 18 or newer. Check that `node ./bin/profiletrim.mjs --version` reports 2.0.2 or later. These fictional cases start at zero observed sends. For an actual check, use the Billing meter and both written quotes.

```sh
for sends in 104000 95000
do
  node ./bin/profiletrim.mjs tier --active 10300 --sends "$sends" --used-sends 0 --candidates 300 \
    --current-plan-cap 11000 --current-fee 230 --target-cap 10000 \
    --target-fee 180 --target-send-limit 100000 --json
done
node ./bin/profiletrim.mjs portfolio --sample
```

The tier check returns `SEND_CAPPED` and `READY_FOR_REVIEW`. It compares the two quoted monthly charges. The service fee and cheaper direct route still need a separate check. The separate ten-family sample produces one review, six holds and three no-sale decisions. All are synthetic.

For the optional workbook tests, download the [current source](https://github.com/quicksilverlab/profiletrim-cli) and run `python3 examples/check_sheet.py` with openpyxl and LibreOffice's `soffice` on your path. Rebuild a fresh file with `python3 examples/build_sheet.py new.xlsx` and XlsxWriter 3.2.9. Neither Python nor Node is required to use the sheet.

Quicksilver Lab makes ProfileTrim. This independent example and the worksheet are available under the [MIT license](../LICENSE).
