#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  SAMPLE_ORDERS_CSV,
  SAMPLE_PROFILES_CSV,
  analyzeTierGap,
  auditProfilesCsv,
  buildRenewalWorksheetMarkdown,
  decisionText,
  formatCount,
  formatUsd,
  toCsv
} from "../src/index.mjs";

const VERSION = "1.0.0";

function printHelp() {
  console.log(`profiletrim v${VERSION} — 100% local Klaviyo billing tier-cliff & safe-suppression CLI
Zero network requests. Zero telemetry. Zero customer emails leave your machine.

USAGE:
  profiletrim tier --active <n> [options]
  profiletrim audit --profiles <klaviyo.csv> [--orders <shopify.csv>] [options]

COMMANDS:
  tier     Calculate exact 2026 Klaviyo tier cliff, 10x send-cap headroom, and fee drop
  audit    Parse a local Klaviyo profile CSV (+ optional Shopify orders CSV), apply
           purchaser/VIP/onboarding/Apple-MPP safety exclusions, and export a ready-to-upload
           Klaviyo bulk-suppression CSV + Finance/Ops renewal worksheet.

COMMON OPTIONS:
  --active <n>                Active billable profile count (required for 'tier')
  --sends <n>                 Planned monthly email sends (checks 10x plan send limit)
  --current-plan-cap <n>      Override current contracted profile tier cap
  --current-fee <usd>         Override current contracted monthly USD fee
  --target-cap <n>            Override target lower profile tier cap
  --target-fee <usd>          Override target lower monthly USD fee
  --renewal-date <YYYY-MM-DD> Billing renewal date (computes T-7, T-5, T-48h schedule)
  --out-worksheet <file.md>   Write Two-Person Finance + Ops Renewal Worksheet Markdown
  --json                      Emit machine-readable JSON to stdout

AUDIT OPTIONS:
  --profiles <path.csv>       Path to Klaviyo profile export CSV (or pass --sample)
  --orders <path.csv>         Optional Shopify Orders export CSV (protects recent buyers)
  --sample                    Run immediately on built-in synthetic Klaviyo + Shopify fixtures
  --as-of <YYYY-MM-DD>        Reference date for inactivity windows (default: today UTC)
  --inactive-days <n>         Days without engagement to flag inactive (default: 180)
  --purchaser-window-days <n> Protect buyers with paid orders in last N days (default: 90)
  --min-age-days <n>          Protect profiles created within last N days (default: 30)
  --ignore-opens              Ignore email opens (defeats Apple MPP machine-open inflation)
  --vip-tags <a,b,c>          Comma-separated protected tags (default: vip,wholesale,staff,employee,ambassador)
  --out-suppress <file.csv>   Write bulk-suppression CSV of eligible emails only

EXAMPLES:
  profiletrim tier --active 52400 --sends 420000 --renewal-date 2026-12-28
  profiletrim audit --profiles examples/sample-klaviyo-profiles.csv \\
    --orders examples/sample-shopify-orders.csv --ignore-opens \\
    --out-suppress ./suppress.csv --out-worksheet ./renewal-worksheet.md

More tools: https://profiletrim.com`);
}

function parseArgs(argv) {
  const flags = {};
  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      flags.help = true;
    } else if (arg === "-v" || arg === "--version") {
      flags.version = true;
    } else if (arg === "--json" || arg === "--ignore-opens" || arg === "--sample") {
      flags[arg.slice(2)] = true;
    } else if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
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
  return { command: positionals[0] || "", flags };
}

function parsePositiveInt(val, name, fallback) {
  if (val === undefined) return fallback;
  if (!/^\d+$/.test(String(val))) throw new RangeError(`--${name} must be a non-negative integer.`);
  return Number(val);
}

function renderSummary(analysis, exclusions = null) {
  const lines = [
    "",
    "ProfileTrim · 2026 Klaviyo Billing Tier Audit (100% Local)",
    "──────────────────────────────────────────────────────────",
    `Active profiles:         ${formatCount(analysis.activeProfiles)}`,
    `Current plan cap / fee:  ${analysis.currentCap === null ? "Contracted" : formatCount(analysis.currentCap)} profiles · ${formatUsd(analysis.currentMonthlyFee)}/mo`,
    `Target plan cap / fee:   ${formatCount(analysis.targetCap)} profiles · ${formatUsd(analysis.targetMonthlyFee)}/mo`,
    `Profiles to trim:        ${formatCount(analysis.profilesToDrop)}`,
    `Gross monthly fee drop:  ${formatUsd(analysis.monthlyDropUsd)}/mo (${formatUsd(analysis.annualizedDropUsd)}/yr)`,
    `Target monthly send cap: ${formatCount(analysis.sendLimit)}${analysis.plannedMonthlySends !== null ? ` (planned: ${formatCount(analysis.plannedMonthlySends)})` : ""}`,
    `Verdict:                 ${analysis.verdict} — ${decisionText(analysis)}`
  ];

  if (exclusions) {
    lines.push(
      "",
      "Local Safety Exclusions",
      "───────────────────────",
      `Total CSV rows scanned:       ${formatCount(exclusions.totalRows)}`,
      `Already suppressed:           ${formatCount(exclusions.alreadySuppressed)}`,
      `Protected (Shopify buyers):   ${formatCount(exclusions.protectedPurchasers)}`,
      `Protected (VIP/tags):         ${formatCount(exclusions.protectedVip)}`,
      `Protected (recent activity):  ${formatCount(exclusions.protectedRecentEngagement)}`,
      `Protected (young onboarding): ${formatCount(exclusions.protectedYoungProfile)}`,
      `Eligible to suppress:         ${formatCount(exclusions.eligibleCandidates)} (${analysis.canReachTarget ? "ENOUGH to reach target" : "SHORT of target"})`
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

function main() {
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
      candidateSuppressCount: flags.candidates ?? null,
      renewalDateIso: flags["renewal-date"] ?? null
    });

    if (flags["out-worksheet"]) {
      const md = buildRenewalWorksheetMarkdown(analysis, { sourceLabel: "CLI tier calculation (offline)" });
      writeFileSync(resolve(flags["out-worksheet"]), md, "utf8");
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
    if (!flags.profiles && !flags.sample) {
      throw new Error("Missing required flag: --profiles <klaviyo-export.csv> (or pass --sample)");
    }
    const profilesCsvText = flags.sample ? SAMPLE_PROFILES_CSV : readFileSync(resolve(flags.profiles), "utf8");
    const ordersCsvText = flags.sample ? SAMPLE_ORDERS_CSV : flags.orders ? readFileSync(resolve(flags.orders), "utf8") : "";
    const vipTags = flags["vip-tags"]
      ? String(flags["vip-tags"])
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;

    const result = auditProfilesCsv(profilesCsvText, {
      ordersCsvText,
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
      renewalDateIso: flags["renewal-date"] ?? null
    });

    if (flags["out-suppress"]) {
      const csv = toCsv(["Email", "Reason", "LastClick", "LastOpen", "ProfileCreated"], result.candidates);
      writeFileSync(resolve(flags["out-suppress"]), csv, "utf8");
    }

    if (flags["out-worksheet"]) {
      const md = buildRenewalWorksheetMarkdown(result.analysis, {
        sourceLabel: flags.orders
          ? "Local Klaviyo profiles CSV + Shopify orders CSV (zero data uploaded)"
          : "Local Klaviyo profiles CSV (zero data uploaded)",
        exclusions: result.exclusions
      });
      writeFileSync(resolve(flags["out-worksheet"]), md, "utf8");
    }

    if (flags.json) {
      console.log(
        JSON.stringify(
          {
            asOfIso: result.asOfIso,
            options: result.options,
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
      if (flags["out-suppress"]) console.log(`Wrote ${result.candidates.length} suppression candidates -> ${resolve(flags["out-suppress"])}`);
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
