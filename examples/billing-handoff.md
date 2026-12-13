# A store is missing from the renewal review

**Keep the decision open.** If the billing parent isn’t linked to the portfolio, its whole family can disappear from the billing table. A [filtered Klaviyo billing export](https://help.klaviyo.com/hc/en-us/articles/25185090871963) can still include every other client in the table. Never forward that file.

## Copy just this request into the client’s private workspace

Use one request per bill. Fill in the brackets and keep only the questions you need. If the recipients lack permission to see the whole bill, send their individual questions privately and let the billing owner compare the answers.

> **Can the email plan cover our next campaign?**
>
> [Team] is reviewing [one billing group] for [period start through end, time zone]. Please reply here by [decision deadline] with the figures you can verify for this bill alone. Leave anything uncertain marked “unknown.” No account changes or new access needed.
>
> **Billing owner** · Does the parent total include all stores sharing the allowance? Count the group once. Confirm the current usage period, meter cutoff with time zone, active profiles and sends so far, each with its limit.
>
> **Campaign lead** · How many sends have gone out since the meter cutoff? Add any earlier sends still missing from that reading. Give remaining send counts for campaigns and flows separately. Count every send once. For a later cycle, give its full forecast separately. How much profile growth should we allow for?
>
> **Finance** · For the period under review, what would staying and switching each cost? Please confirm written prices, currency, dates, both limits, discounts, fees, extra capacity terms and the cutoff for changes.
>
> Keep the figures here. Please leave out customer records, screenshots, invoices, exports, credentials and other clients’ information.

## Before signing off

Match each bill due to one [family total](https://help.klaviyo.com/hc/en-us/articles/6199831051035). Exclude unrelated rows. A missing row or a [denied usage read](https://developers.klaviyo.com/en/reference/billing) leaves usage unknown. A missing quote leaves cost unknown. Report how many bills have both.

The CLI counts only the rows supplied. For each incomplete bill, keep one unique anonymous entry like `{"family":"B"}` in your private input array. It will show **Hold**. Replace it when verified. Never fill gaps with zero.

**Fictional example** · The store has 4,000 active profiles against a 10,000 limit. The meter shows 81,000 sends. Another 2,000 have gone out since. A campaign and flows still need 7,000 and 3,000 respectively. That leaves 7,000 of 100,000 sends. If next cycle also needs 93,000, an 80,000-send quote falls short by **13,000**.

Recheck the dates, usage and calendar before the cutoff. Hold if counts might overlap. Record the decision or the missing fact and its owner in a fresh [single-client note](client-note.md).
