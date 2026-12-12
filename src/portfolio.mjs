// One anonymous, independently billed family per row. All amounts are USD cents for a single cycle.
const quantities = [
  "active", "current_cap", "lower_cap", "new_profiles_buffer", "eligible_documented",
  "sends_observed", "sends_projected", "lower_send_cap", "current_cents", "lower_cents",
  "fee_cents", "hours_to_renew", "meter_age_hours"
];
const fields = new Set([...quantities, "family", "contract_checked", "coverage_checked",
  "downgrade_path_checked", "same_result_free", "comparable_bill", "new_bill_cents",
  "without_service_cents", "baseline_checked"]);
const whole = value => Number.isSafeInteger(value) && value >= 0;
const maxBatch = 300;

// Messages are fixed and safe for terminal output. Never interpolate user input or parser errors.
export class PortfolioInputError extends Error {}

export function reviewPortfolio(records) {
  if (!Array.isArray(records) || !records.length) {
    throw new PortfolioInputError("Expected a non-empty JSON array of aggregate billing records.");
  }
  const copies = new Map();
  for (const r of records) {
    if (!r || typeof r !== "object" || Array.isArray(r) ||
        typeof r.family !== "string" || !/^[A-Z][0-9]{0,3}$/.test(r.family) ||
        Object.keys(r).some(key => !fields.has(key)) ||
        Object.entries(r).some(([k,v]) => k !== "family" && v != null && !["boolean","number"].includes(typeof v))) {
      throw new PortfolioInputError("Use only anonymous family labels, aggregate counts, cents and flags. See the example schema.");
    }
    copies.set(r.family, (copies.get(r.family) ?? 0) + 1);
  }
  return records.map(r => reviewFamily(r, copies.get(r.family) > 1));
}

function reviewFamily(r, duplicate) {
  const values = {
    family: r.family, gap: null, buffered_gap: null, candidate_cushion: null, send_headroom: null,
    net_if_lower_cents: null, observed_bill_delta_cents: null, observed_net_change_cents: null,
    projected_vs_baseline_cents: null, incremental_vs_baseline_cents: null
  };
  const finish = (decision, reason) => ({...values, decision, reason});
  const hold = reason => finish("Hold", reason);
  if (duplicate) return hold("Consolidate the parent and billed children into one row.");
  if (!quantities.every(key => whole(r[key]))) return hold("Supply all counts, hours and USD cents as nonnegative whole numbers.");
  if (r.contract_checked !== true || r.lower_cap <= 0 || r.lower_cap >= r.current_cap ||
      r.active > r.current_cap || r.lower_send_cap <= 0 || r.eligible_documented > r.active) {
    return hold("Confirm contract, quantities and tier limits.");
  }
  const projected = r.active + r.new_profiles_buffer;
  const conditionalAmount = r.current_cents - r.lower_cents - r.fee_cents;
  if (!whole(projected) || !Number.isSafeInteger(conditionalAmount)) return hold("Check the range of counts and charges.");
  values.gap = Math.max(0, r.active - r.lower_cap);
  values.buffered_gap = Math.max(0, projected - r.lower_cap);
  values.candidate_cushion = r.eligible_documented - values.buffered_gap;
  values.send_headroom = r.lower_send_cap - Math.max(r.sends_observed, r.sends_projected);
  // A bill comparison can be valid even when a new forecast would be stale.
  if (r.new_bill_cents != null || r.comparable_bill === true) {
    if (!whole(r.new_bill_cents) || r.comparable_bill !== true) {
      return hold("Confirm comparable plan, period, taxes and credits before comparing bills.");
    }
    const delta = r.current_cents - r.new_bill_cents;
    if (!Number.isSafeInteger(delta - r.fee_cents)) return hold("Check invoice amounts and fee.");
    // The fee now belongs to the actual bill. Never reuse it in a proposal.
    values.observed_bill_delta_cents = delta;
    values.observed_net_change_cents = delta - r.fee_cents;
    if (r.baseline_checked === true && whole(r.without_service_cents) &&
        r.downgrade_path_checked === true && typeof r.same_result_free === "boolean") {
      if (r.without_service_cents > r.current_cents) {
        return finish("Reconciled", "The alternative costs more than staying put. Recheck the comparison.");
      }
      if (r.same_result_free === true && (r.without_service_cents !== r.new_bill_cents ||
          r.without_service_cents !== r.lower_cents)) {
        return finish("Reconciled", "Recheck the baseline. The free route and the documented alternative disagree.");
      }
      const incremental = r.without_service_cents - r.new_bill_cents - r.fee_cents;
      if (Number.isSafeInteger(incremental)) values.incremental_vs_baseline_cents = incremental;
    }
    return finish("Reconciled", values.incremental_vs_baseline_cents === null
      ? "Confirm the no-service baseline. The bill alone cannot establish added value."
      : "Compare with the documented alternative. Check retention impact and staff time separately.");
  }

  // Keep the historical bill comparison independent of an outdated forecast.
  if (r.sends_projected < r.sends_observed) {
    return hold(values.send_headroom < 0 ? "Observed sends exceed the lower plan allowance."
      : "Include sends already made in the full-cycle forecast.");
  }
  if (r.comparable_bill != null && typeof r.comparable_bill !== "boolean") return hold("Confirm whether a comparable bill exists.");
  if ((r.baseline_checked != null && typeof r.baseline_checked !== "boolean") ||
      (r.baseline_checked === true && !whole(r.without_service_cents))) {
    return hold("Confirm the no-service baseline.");
  }
  // Withhold projections until a lower plan is feasible.
  if (r.meter_age_hours > 24) return hold("Refresh the billing meter.");
  if (values.send_headroom < 0) return hold("Send volume exceeds the lower plan allowance.");
  if (r.hours_to_renew <= 72) return hold("Too close to renewal. Revisit next cycle.");
  if (typeof r.same_result_free !== "boolean" || r.downgrade_path_checked !== true)
    return hold("Check the free alternative and downgrade path.");
  if (r.coverage_checked !== true) return hold("Verify history, exclusions and consent coverage.");
  if (values.buffered_gap > maxBatch) return hold("Growth-adjusted gap exceeds the 300-profile pilot limit.");
  if (values.candidate_cushion < 0) return hold("Documented candidates fall short after growth.");
  if (r.baseline_checked === true) {
    if (r.without_service_cents > r.current_cents)
      return hold("The alternative costs more than staying put. Check the cheapest comparable terms.");
    if (r.same_result_free && r.without_service_cents !== r.lower_cents)
      return finish("No sale", "Recheck the baseline. The free route and the documented alternative disagree.");
    if (values.buffered_gap > 0) {
      const projectedDelta = r.without_service_cents - r.lower_cents - r.fee_cents;
      if (!Number.isSafeInteger(projectedDelta)) return hold("Check the range of counts and charges.");
      values.projected_vs_baseline_cents = projectedDelta;
    }
  }
  if (values.buffered_gap === 0 || r.same_result_free)
    return finish("No sale", "Use the native route and check the next bill.");
  values.net_if_lower_cents = conditionalAmount;
  if (conditionalAmount <= 0) return finish("No sale", "The fee consumes the price difference.");
  if (values.projected_vs_baseline_cents !== null && values.projected_vs_baseline_cents <= 0)
    return finish("No sale", "The lower quote and fee do not beat the documented alternative.");
  return finish("Review", "Check lost contribution and staff cost with the billing owner. Verify the next bill.");
}

function usd(value) {
  if (value === null) return "—";
  const amount = Math.abs(value);
  return (value < 0 ? "−" : "") + "\\$" + Math.floor(amount / 100) + "." + String(amount % 100).padStart(2, "0");
}

export function formatPortfolio(rows, sample) {
  const cells = values => "| " + values.map(value => value ?? "—").join(" | ") + " |";
  const counts = ["Review", "Hold", "No sale", "Reconciled"].map(
    label => label + " " + rows.filter(row => row.decision === label).length
  );
  const report = [
    sample ? "Synthetic examples. No observed results." : "Local planning review. Verify source records before acting.",
    "One billing cycle in USD. Review requires an owner check.", "",
    counts.join(" · ") + " (rows)", "",
    "| Family | Decision | Gap | With growth | Candidate cushion | Sends left | If lower, after fee | Projected vs. no service | Next step |",
    "|---|---|---:|---:|---:|---:|---:|---:|---|",
    ...rows.map(row => cells([
      row.family, row.decision, row.gap, row.buffered_gap, row.candidate_cushion, row.send_headroom,
      usd(row.net_if_lower_cents), usd(row.projected_vs_baseline_cents), row.reason
    ]))
  ];
  const actuals = rows.filter(row => row.decision === "Reconciled");
  if (actuals.length) report.push(
    "", "A lower invoice alone does not establish added value. A blank comparison means the baseline needs review.", "",
    "| Family | Bill decrease | Change after fee | Change vs. no service |",
    "|---|---:|---:|---:|",
    ...actuals.map(row => cells([row.family, usd(row.observed_bill_delta_cents),
      usd(row.observed_net_change_cents), usd(row.incremental_vs_baseline_cents)]))
  );
  return report.join("\n");
}
