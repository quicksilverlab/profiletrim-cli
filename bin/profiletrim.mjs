#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { formatPortfolio, PortfolioInputError, reviewPortfolio } from "../src/portfolio.mjs";
import {
  SAMPLE_ORDERS_CSV,
  SAMPLE_PROFILES_CSV,
  analyzeTierGap,
  auditProfilesCsv,
  buildRenewalWorksheetMarkdown,
  decisionText,
  formatCount,
  formatEvidence,
  formatUsd,
  toCsv
} from "../src/index.mjs";

const VERSION = "2.0.2";

function printHelp() {
  console.log(`profiletrim v${VERSION} — local Klaviyo tier estimate and profile review
Zero network requests. Zero telemetry. Zero customer emails leave your machine.

USAGE:
  profiletrim portfolio (--sample | --input <aggregate.json> | --input -) [--json]
  profiletrim tier --active <n> [options]
  profiletrim audit --profiles <klaviyo.csv> [--orders <shopify.csv>] [options]

COMMANDS:
  portfolio  Review independent billing families using anonymous counts and USD cents.
             Read-only. Use --input - for standard input.
  tier     Estimate profile gap, send headroom and potential fee difference
  audit    Parse a local Klaviyo profile CSV (+ optional Shopify orders CSV), apply
           purchaser, VIP, age and engagement checks, and export candidates for manual
           review plus a Finance/Ops renewal worksheet.

TIER AND AUDIT OPTIONS:
  A positive review requires a Billing count, quoted target cap and send limit,
  both fees, actual usage, full-cycle forecast and enough reviewed candidates.
  Reference prices and file counts alone cannot establish plan fit.
  --active <n>                Billing count. Required for tier, overrides the CSV estimate for audit
  --sends <n>                 Planned monthly sends, including sends already used
  --used-sends <n>            Sends already used this cycle
  --target-send-limit <n>     Quoted send allowance for this target, including free tiers
  --candidates <n>            Reviewed eligible profile count (tier only)
  --current-plan-cap <n>      Override current contracted profile tier cap
  --current-fee <usd>         Current monthly USD charge from Billing
  --target-cap <n>            Quoted target profile cap
  --target-fee <usd>          Quoted target monthly USD fee
  --renewal-date <YYYY-MM-DD> Billing renewal date (computes T-7, T-5, T-48h schedule)
  --out-worksheet <file.md>   Write Two-Person Finance + Ops Renewal Worksheet Markdown
  --json                      Emit machine-readable JSON to stdout

AUDIT OPTIONS:
  --profiles <path.csv>       Path to Klaviyo profile export CSV (or pass --sample)
  --orders <path.csv>         Optional Shopify Orders export CSV (protects recent buyers)
  --sample                    Run immediately on built-in synthetic Klaviyo + Shopify fixtures
  --as-of <YYYY-MM-DD>        Reference date for inactivity windows (default: today UTC)
  --inactive-days <n>         Minimum recorded inactivity and profile age (default: 180)
  --purchaser-window-days <n> Protect buyers with paid orders in last N days (default: 90)
  --min-age-days <n>          Additional minimum age in days (default: 30)
  --ignore-opens              Ignore all opens, including human opens. Click dates still required.
  --vip-tags <a,b,c>          Add protected tags to vip, wholesale, staff, employee, ambassador
  --out-suppress <file.csv>   Write candidates for manual review only. Never auto-upload.

EXAMPLES:
  profiletrim portfolio --sample
  profiletrim tier --active 52400 --sends 420000 --used-sends 60000 --candidates 300 \\
    --current-plan-cap 55000 --current-fee 790 --target-cap 50000 \\
    --target-fee 720 --target-send-limit 500000 --renewal-date 2026-12-28
  profiletrim audit --profiles profiles.csv \\
    --orders orders.csv --ignore-opens \\
    --out-suppress ./review.csv --out-worksheet ./renewal-worksheet.md

More tools: https://profiletrim.com`);
}

function parseArgs(argv) {
  const flags = Object.create(null);
  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--") && Object.hasOwn(flags, arg.slice(2).split("=", 1)[0])) {
      throw new Error("Duplicate option. Supply each option only once.");
    }
    if (arg === "-h" || arg === "--help") {
      flags.help = true;
    } else if (arg === "-v" || arg === "--version") {
      flags.version = true;
    } else if (arg === "--json" || arg === "--ignore-opens" || arg === "--sample") {
      flags[arg.slice(2)] = true;
    } else if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1 && ["--ignore-opens", "--sample", "--json"].includes(arg.slice(0, eq))) {
        throw new Error("Boolean switches do not accept values. Omit the switch to disable it.");
      }
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next === undefined || next.startsWith("--")) {
          throw new Error(`Missing value for --${key}`);
        }
        flags[key] = next;
        i++;
      }
    } else {
      positionals.push(arg);
    }
  }
  if (positionals.length > 1) throw new Error("Unexpected positional argument. Boolean switches accept no value.");
  const shared = ["help", "version", "json", "active", "sends", "used-sends", "target-send-limit", "current-plan-cap",
    "current-fee", "target-cap", "target-fee", "renewal-date", "out-worksheet"];
  const options = positionals[0] === "audit"
    ? ["profiles", "orders", "sample", "as-of", "inactive-days", "purchaser-window-days", "min-age-days", "ignore-opens", "vip-tags", "out-suppress"]
    : ["candidates"];
  for (const [name, value] of Object.entries(flags)) {
    if (!shared.includes(name) && !options.includes(name)) throw new Error("Unknown option --" + name);
    if (value === "") throw new Error("Missing value for --" + name);
  }
  const outputs = [flags["out-suppress"], flags["out-worksheet"]].filter(Boolean).map(file => resolve(file));
  if (new Set(outputs).size !== outputs.length || outputs.some(file => existsSync(file))) {
    throw new Error("Choose a separate new file for each output.");
  }
  return { command: positionals[0] || "", flags };
}

function writeReport(path, text) {
  // Never replace an input, a previous report or a file created after the preflight check.
  writeFileSync(resolve(path), text, { encoding: "utf8", mode: 0o600, flag: "wx" });
}

function parsePositiveInt(val, name, fallback) {
  if (val === undefined) return fallback;
  if (!/^\d+$/.test(String(val)) || Number(val) < 1) throw new RangeError(`--${name} must be a positive integer.`);
  return Number(val);
}

function renderSummary(analysis, exclusions = null) {
  const lines = [
    "",
    "ProfileTrim · 2026 Klaviyo Billing Tier Audit (100% Local)",
    "──────────────────────────────────────────────────────────",
    ...(analysis.sample ? ["The CSV is synthetic. Other entries may be private. Do not use this sample for a billing decision."] : []),
    `Active profiles:         ${formatCount(analysis.activeProfiles)}${analysis.activeCountSource === "csv_estimate" ? " (file estimate, verify in Billing)" : ""}`,
    `Current plan cap / fee:  ${formatEvidence(analysis.currentCap, analysis.currentCapSource, formatCount)} profiles · ${formatEvidence(analysis.currentMonthlyFee, analysis.currentFeeSource, formatUsd)}/mo`,
    `Target plan cap / fee:   ${formatEvidence(analysis.targetCap, analysis.targetCapSource, formatCount)} profiles · ${formatEvidence(analysis.targetMonthlyFee, analysis.targetFeeSource, formatUsd)}/mo`,
    `Profiles to trim:        ${formatCount(analysis.profilesToDrop)} by count alone. Manual review required.`,
    analysis.canReachTarget !== true ? "Gross monthly fee drop:  Unverified" :
      `Gross monthly fee drop:  ${formatUsd(analysis.monthlyDropUsd)}/mo (${formatUsd(analysis.annualizedDropUsd)}/yr)`,
    `Target monthly send cap: ${formatEvidence(analysis.sendLimit, analysis.sendLimitSource, formatCount)}`,
    `Used / forecast:         ${analysis.usedMonthlySends === null ? "Unknown" : formatCount(analysis.usedMonthlySends)} / ${analysis.plannedMonthlySends === null ? "Unknown" : formatCount(analysis.plannedMonthlySends)}`,
    `Verdict:                 ${analysis.verdict} — ${decisionText(analysis)}`
  ];

  if (exclusions) {
    lines.push(
      "",
      "Local Safety Exclusions",
      "───────────────────────",
      `Total CSV rows scanned:       ${formatCount(exclusions.totalRows)}`,
      `Suppressed or inactive:       ${formatCount(exclusions.alreadySuppressed)}`,
      `Protected (recent buyers):    ${formatCount(exclusions.protectedPurchasers)}`,
      `Protected (VIP/tags):         ${formatCount(exclusions.protectedVip)}`,
      `Protected (recent activity):  ${formatCount(exclusions.protectedRecentEngagement)}`,
      `Protected (young onboarding): ${formatCount(exclusions.protectedYoungProfile)}`,
      `Invalid or duplicate rows:    ${formatCount(exclusions.duplicateOrInvalidRows)}`,
      `Withheld pending review:      ${formatCount(exclusions.needsReview)}`,
      ...Object.entries(exclusions.reviewReasons).map(([reason, count]) => `  ${reason} · ${formatCount(count)}`),
      `Candidates for manual review: ${formatCount(exclusions.eligibleCandidates)}`,
      "Confirm purchaser history, VIP flags and engagement before making changes."
    );
  }

  if (analysis.renewalMilestones) {
    const m = analysis.renewalMilestones;
    lines.push(
      "",
      `Renewal Schedule (UTC — renewal ${analysis.renewalDateIso})`,
      "───────────────────────────────────────────",
      `T-7 Preview:     ${m.previewIso}`,
      `T-5 Approval:    ${m.approvalIso}`,
      `T-48h Final:     ${m.finalCheckIso} (allow up to 72h for Klaviyo billing count lag)`
    );
  }
  lines.push("");
  return lines.join("\n");
}

// Separate read-only command. Never route untrusted arguments through generic CLI diagnostics.
function portfolio(args) {
  const usage = "Use portfolio --sample or portfolio --input <aggregate.json> with optional --json.";
  try {
    if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
      console.log(usage + " Use --input - to read from stdin. Only anonymous aggregate records are accepted.");
      return;
    }
    const json = args.includes("--json");
    if (json) args.splice(args.indexOf("--json"), 1);
    const sample = args.length === 1 && args[0] === "--sample";
    if (!sample && !(args.length === 2 && args[0] === "--input" && args[1] && !args[1].startsWith("--"))) {
      throw new PortfolioInputError(usage);
    }
    const file = sample ? new URL("../examples/renewals.json", import.meta.url) : args[1] === "-" ? 0 : args[1];
    let input;
    try { input = readFileSync(file, "utf8"); }
    catch { throw new PortfolioInputError("Cannot read the local aggregate file. Check the file or use --input -."); }
    let records;
    try { records = JSON.parse(input.replace(/^\uFEFF/, "")); }
    catch { throw new PortfolioInputError("Invalid JSON. Supply one array of aggregate billing records."); }
    const results = reviewPortfolio(records);
    // Flat anonymous records permit only number, boolean, null and label values.
    // More raw separators than parsed keys means JSON.parse silently discarded a duplicate field.
    const expectedKeys = records.reduce((n, record) => n + Object.keys(record).length, 0);
    if ((input.match(/:/g) ?? []).length !== expectedKeys) {
      throw new PortfolioInputError("Duplicate or ambiguous fields. Use one value per aggregate field.");
    }
    console.log(json ? JSON.stringify({sample, currency:"USD", results}, null, 2) : formatPortfolio(results, sample));
  } catch (error) {
    console.error(error instanceof PortfolioInputError ? error.message : "Cannot review these records. Check the example schema.");
    process.exitCode = 1;
  }
}

function main() {
  if (process.argv[2] === "portfolio") return portfolio(process.argv.slice(3));
  const { command, flags } = parseArgs(process.argv.slice(2));
  if (flags.version) {
    console.log(VERSION);
    return;
  }
  if (flags.help || !command || command === "help") {
    printHelp();
    return;
  }

  if (command === "tier") {
    const analysis = analyzeTierGap({
      activeProfiles: flags.active,
      currentMonthlyFee: flags["current-fee"] ?? null,
      currentPlanCap: flags["current-plan-cap"] ?? null,
      targetCap: flags["target-cap"] ?? null,
      targetMonthlyFee: flags["target-fee"] ?? null,
      plannedMonthlySends: flags.sends ?? null,
      usedMonthlySends: flags["used-sends"] ?? null,
      targetSendLimit: flags["target-send-limit"] ?? null,
      candidateSuppressCount: flags.candidates ?? null,
      renewalDateIso: flags["renewal-date"] ?? null
    });

    if (flags["out-worksheet"]) {
      const md = buildRenewalWorksheetMarkdown(analysis, { sourceLabel: "CLI tier calculation (offline)" });
      writeReport(flags["out-worksheet"], md);
    }

    if (flags.json) {
      console.log(JSON.stringify({ analysis, summary: decisionText(analysis) }, null, 2));
    } else {
      console.log(renderSummary(analysis));
      if (flags["out-worksheet"]) console.log(`Wrote renewal worksheet -> ${resolve(flags["out-worksheet"])}`);
    }
    return;
  }

  if (command === "audit") {
    if (flags.sample && (flags.profiles || flags.orders)) throw new Error("Choose either --sample or local CSV files.");
    if (!flags.profiles && !flags.sample) {
      throw new Error("Missing required flag: --profiles <klaviyo-export.csv> (or pass --sample)");
    }
    const profilesCsvText = flags.sample ? SAMPLE_PROFILES_CSV : readFileSync(resolve(flags.profiles), "utf8");
    const ordersCsvText = flags.sample ? SAMPLE_ORDERS_CSV : flags.orders ? readFileSync(resolve(flags.orders), "utf8") : "";
    if (flags.orders && !ordersCsvText.trim()) throw new Error("The orders CSV is empty.");
    const vipTags = flags["vip-tags"]
      ? String(flags["vip-tags"])
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;

    const result = auditProfilesCsv(profilesCsvText, {
      sample: Boolean(flags.sample), ordersCsvText,
      activeProfiles: flags.active ?? null,
      asOfIso: flags["as-of"] || new Date().toISOString().slice(0, 10),
      inactiveDays: parsePositiveInt(flags["inactive-days"], "inactive-days", 180),
      purchaserWindowDays: parsePositiveInt(flags["purchaser-window-days"], "purchaser-window-days", 90),
      minAgeDays: parsePositiveInt(flags["min-age-days"], "min-age-days", 30),
      ignoreOpens: Boolean(flags["ignore-opens"]),
      vipTags,
      currentMonthlyFee: flags["current-fee"] ?? null,
      currentPlanCap: flags["current-plan-cap"] ?? null,
      targetCap: flags["target-cap"] ?? null,
      targetMonthlyFee: flags["target-fee"] ?? null,
      plannedMonthlySends: flags.sends ?? null,
      usedMonthlySends: flags["used-sends"] ?? null,
      targetSendLimit: flags["target-send-limit"] ?? null,
      renewalDateIso: flags["renewal-date"] ?? null
    });

    if (flags["out-suppress"]) {
      const csv = toCsv(["Email", "Reason", "LastClick", "LastOpen", "ProfileCreated"], result.candidates);
      writeReport(flags["out-suppress"], csv);
    }

    if (flags["out-worksheet"]) {
      const md = buildRenewalWorksheetMarkdown(result.analysis, {
        sourceLabel: flags.sample ? "Synthetic candidate CSV with optional private inputs" : flags.orders
          ? "Local Klaviyo profiles CSV + Shopify orders CSV (zero data uploaded)"
          : "Local Klaviyo profiles CSV (zero data uploaded)",
        exclusions: result.exclusions
      });
      writeReport(flags["out-worksheet"], md);
    }

    if (flags.json) {
      console.log(
        JSON.stringify(
          {
            asOfIso: result.asOfIso,
            options: { ...result.options, vipTags: undefined, vipTagCount: result.options.vipTags.length },
            exclusions: result.exclusions,
            analysis: result.analysis,
            summary: decisionText(result.analysis),
            candidateCount: result.candidates.length
          },
          null,
          2
        )
      );
    } else {
      console.log(renderSummary(result.analysis, result.exclusions));
      if (flags["out-suppress"]) console.log(`Wrote ${result.candidates.length} candidates for manual review -> ${resolve(flags["out-suppress"])}`);
      if (flags["out-worksheet"]) console.log(`Wrote renewal worksheet -> ${resolve(flags["out-worksheet"])}`);
    }
    return;
  }

  throw new Error(`Unknown command "${command}". Run "profiletrim --help" for usage.`);
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
