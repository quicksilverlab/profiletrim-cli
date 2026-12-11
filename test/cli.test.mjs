import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { SAMPLE_ORDERS_CSV, SAMPLE_PROFILES_CSV, analyzeTierGap, auditProfilesCsv, parseCsv, buildRenewalWorksheetMarkdown } from "../src/index.mjs";

const ROOT = resolve(import.meta.dirname, "..");

test("2026 Klaviyo tier math: 52,400 active profiles drops 2,400 to save $70/mo ($840/yr)", () => {
  const res = analyzeTierGap({
    activeProfiles: 52400,
    plannedMonthlySends: 420000,
    renewalDateIso: "2026-12-28"
  });
  assert.equal(res.currentCap, 55000);
  assert.equal(res.currentMonthlyFee, 790);
  assert.equal(res.targetCap, 50000);
  assert.equal(res.targetMonthlyFee, 720);
  assert.equal(res.profilesToDrop, 2400);
  assert.equal(res.monthlyDropUsd, 70);
  assert.equal(res.annualizedDropUsd, 840);
  assert.equal(res.sendLimit, 500000);
  assert.equal(res.withinPlanSendLimit, true);
  assert.equal(res.verdict, "DROP_NOW");
  assert.deepEqual(res.renewalMilestones, {
    previewIso: "2026-12-21",
    approvalIso: "2026-12-23",
    finalCheckIso: "2026-12-26"
  });
});

test("Free tier floor (250 profiles / 500 sends) and SEND_CAPPED guard", () => {
  const freeFloor = analyzeTierGap({ activeProfiles: 180, plannedMonthlySends: 400 });
  assert.equal(freeFloor.currentCap, 250);
  assert.equal(freeFloor.currentMonthlyFee, 0);
  assert.equal(freeFloor.sendLimit, 500);
  assert.equal(freeFloor.verdict, "ALREADY_AT_FLOOR");

  const capped = analyzeTierGap({ activeProfiles: 52400, plannedMonthlySends: 540000 });
  assert.equal(capped.withinPlanSendLimit, false);
  assert.equal(capped.verdict, "SEND_CAPPED");
});

test("Honest DIY_BETTER verdict when monthly drop is <= $19/mo", () => {
  const res = analyzeTierGap({
    activeProfiles: 950,
    currentMonthlyFee: 30,
    targetCap: 500,
    targetMonthlyFee: 20,
    plannedMonthlySends: 4000
  });
  assert.equal(res.monthlyDropUsd, 10);
  assert.equal(res.verdict, "DIY_BETTER");
});

test("RFC-4180 CSV parser handles BOM, quoted commas, and escaped double quotes", () => {
  const csv = '\uFEFFEmail,Tags\r\n"a@example.com","VIP, ""Founding"" Member"\r\nb@example.com,Standard\n';
  const parsed = parseCsv(csv);
  assert.equal(parsed.records.length, 2);
  assert.equal(parsed.records[0].Email, "a@example.com");
  assert.equal(parsed.records[0].Tags, 'VIP, "Founding" Member');
});

test("Local CSV audit protects Shopify buyers, VIPs, young profiles, and flags Apple MPP opens when --ignore-opens is set", () => {
  const profiles = SAMPLE_PROFILES_CSV;
  const orders = SAMPLE_ORDERS_CSV;

  const withOpens = auditProfilesCsv(profiles, {
    ordersCsvText: orders,
    asOfIso: "2026-12-10",
    ignoreOpens: false
  });
  assert.equal(withOpens.exclusions.totalRows, 8);
  assert.equal(withOpens.exclusions.alreadySuppressed, 1);
  assert.equal(withOpens.exclusions.activeProfiles, 7);
  assert.equal(withOpens.exclusions.protectedPurchasers, 1); // active.buyer@example.com (paid within 90d; refunded & 2025 orders NOT protected)
  assert.equal(withOpens.exclusions.protectedVip, 1); // vip.member@example.com
  assert.equal(withOpens.exclusions.protectedYoungProfile, 1); // new.signup@example.com
  assert.equal(withOpens.exclusions.protectedRecentEngagement, 2); // recent.clicker + apple.mpp.ghost
  assert.equal(withOpens.exclusions.eligibleCandidates, 2); // truly.dormant.1 & truly.dormant.2

  const ignoreMpp = auditProfilesCsv(profiles, {
    ordersCsvText: orders,
    asOfIso: "2026-12-10",
    ignoreOpens: true
  });
  assert.equal(ignoreMpp.exclusions.protectedRecentEngagement, 1); // only recent.clicker
  assert.equal(ignoreMpp.exclusions.eligibleCandidates, 3); // adds apple.mpp.ghost
  assert.ok(ignoreMpp.candidates.some((c) => c.Email === "apple.mpp.ghost@example.com"));
});

test("CLI end-to-end executes tier + audit and writes suppression CSV & renewal worksheet", () => {
  const dir = mkdtempSync(join(tmpdir(), "profiletrim-cli-test-"));
  try {
    const outSuppress = join(dir, "suppress.csv");
    const outWorksheet = join(dir, "worksheet.md");
    const jsonOut = execFileSync(
      process.execPath,
      [
        join(ROOT, "bin/profiletrim.mjs"),
        "audit",
        "--sample",
        "--as-of",
        "2026-12-10",
        "--ignore-opens",
        "--renewal-date",
        "2026-12-28",
        "--out-suppress",
        outSuppress,
        "--out-worksheet",
        outWorksheet,
        "--json"
      ],
      { encoding: "utf8" }
    );
    const payload = JSON.parse(jsonOut);
    assert.equal(payload.candidateCount, 3);
    const suppressCsv = readFileSync(outSuppress, "utf8");
    assert.match(suppressCsv, /apple\.mpp\.ghost@example\.com/);
    assert.doesNotMatch(suppressCsv, /active\.buyer@example\.com/);
    assert.doesNotMatch(suppressCsv, /vip\.member@example\.com/);
    const worksheet = readFileSync(outWorksheet, "utf8");
    assert.match(worksheet, /T-7 Preview · 2026-12-21/);
    assert.match(worksheet, /72 hours/);
    assert.match(worksheet, /Protected: Shopify purchasers \| 1/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Renewal worksheet markdown includes mandatory 72h count-lag note", () => {
  const analysis = analyzeTierGap({ activeProfiles: 52400, renewalDateIso: "2026-12-28" });
  const md = buildRenewalWorksheetMarkdown(analysis);
  assert.match(md, /up to 72 hours/i);
  assert.match(md, /2,400 profiles to trim/);
});

test("Privacy guarantee: zero network imports or fetch calls in bin/ or src/", () => {
  const dirs = [join(ROOT, "bin"), join(ROOT, "src")];
  const forbidden = /\b(fetch|http|https|net|dgram|tls|XMLHttpRequest|WebSocket)\b/;
  for (const d of dirs) {
    for (const file of readdirSync(d)) {
      const code = readFileSync(join(d, file), "utf8");
      // strip URLs inside comments/strings before scanning for code tokens
      const stripped = code.replace(/https?:\/\/[^\s"'`]+/g, "");
      assert.doesNotMatch(stripped, forbidden, `Unexpected network token in ${file}`);
    }
  }
});
