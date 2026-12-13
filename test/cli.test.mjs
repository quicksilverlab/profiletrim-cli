import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SAMPLE_ORDERS_CSV, SAMPLE_PROFILES_CSV, analyzeTierGap, auditProfilesCsv, parseCsv, decisionText, buildRenewalWorksheetMarkdown } from "../src/index.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

test("2026 Klaviyo tier math: 52,400 active profiles drops 2,400 to save $70/mo ($840/yr)", () => {
  const res = analyzeTierGap({
    activeProfiles: 52400, currentPlanCap: 55000, currentMonthlyFee: 790,
    targetCap: 50000, targetMonthlyFee: 720, targetSendLimit: 500000,
    plannedMonthlySends: 420000, usedMonthlySends: 0, candidateSuppressCount: 2400,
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
  assert.equal(res.verdict, "READY_FOR_REVIEW");
  const pending = analyzeTierGap({...res, candidateSuppressCount:null, targetSendLimit:500000});
  assert.equal(pending.verdict, "REVIEW_INPUTS");
  assert.match(decisionText(pending), /eligible profiles/);
  assert.deepEqual(res.renewalMilestones, {
    previewIso: "2026-12-21",
    approvalIso: "2026-12-23",
    finalCheckIso: "2026-12-26"
  });
});

test("Free tier floor (250 profiles / 500 sends) and SEND_CAPPED guard", () => {
  const freeFloor = analyzeTierGap({ activeProfiles: 180, plannedMonthlySends: 400, currentPlanCap: 250,
    currentMonthlyFee: 0, targetCap: 250, targetMonthlyFee: 0, targetSendLimit: 500, usedMonthlySends: 0 });
  assert.equal(freeFloor.currentCap, 250);
  assert.equal(freeFloor.currentMonthlyFee, 0);
  assert.equal(freeFloor.sendLimit, 500);
  assert.equal(freeFloor.verdict, "ALREADY_AT_FLOOR");

  const capped = analyzeTierGap({ activeProfiles: 52400, plannedMonthlySends: 540000, targetSendLimit: 500000 });
  assert.equal(capped.withinPlanSendLimit, false);
  assert.equal(capped.verdict, "SEND_CAPPED");
});

test("Honest DIY_BETTER verdict when monthly drop is <= $19/mo", () => {
  const res = analyzeTierGap({
    activeProfiles: 950,
    currentMonthlyFee: 30,
    targetCap: 500,
    targetMonthlyFee: 20,
    candidateSuppressCount: 450,
    plannedMonthlySends: 4000, usedMonthlySends: 0, targetSendLimit: 5000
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

test("Local CSV audit protects Shopify buyers, VIPs, young profiles, and ignores all opens when --ignore-opens is set", () => {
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
  assert.equal(withOpens.exclusions.eligibleCandidates, 1);
  assert.equal(withOpens.exclusions.needsReview, 1);

  const ignoreMpp = auditProfilesCsv(profiles, {
    ordersCsvText: orders,
    asOfIso: "2026-12-10",
    ignoreOpens: true
  });
  assert.equal(ignoreMpp.exclusions.protectedRecentEngagement, 1); // only recent.clicker
  assert.equal(ignoreMpp.exclusions.eligibleCandidates, 2); // adds apple.mpp.ghost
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
    assert.equal(payload.candidateCount, 2);
    assert.doesNotMatch(jsonOut, /@example\.com/);
    const suppressCsv = readFileSync(outSuppress, "utf8");
    assert.match(suppressCsv, /apple\.mpp\.ghost@example\.com/);
    assert.doesNotMatch(suppressCsv, /active\.buyer@example\.com/);
    assert.doesNotMatch(suppressCsv, /vip\.member@example\.com/);
    assert.doesNotMatch(suppressCsv, /missing\.history@example\.com/);
    const worksheet = readFileSync(outWorksheet, "utf8");
    assert.match(worksheet, /T-7 Preview · 2026-12-21/);
    assert.match(worksheet, /72 hours/);
    assert.match(worksheet, /Protected: Recent purchasers \| 1/);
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

test("shortfall, missing data and exhausted allowances override fee savings", () => {
  const full = {activeProfiles: 52400, plannedMonthlySends: 420000, candidateSuppressCount: 2400,
    currentMonthlyFee: 790, targetMonthlyFee: 720, targetCap: 50000, targetSendLimit: 500000, usedMonthlySends: 0};
  for (const [changes, verdict, reachable] of [
    [{candidateSuppressCount: 300}, "INSUFFICIENT_CANDIDATES", false],
    [{candidateSuppressCount: 0}, "INSUFFICIENT_CANDIDATES", false],
    [{candidateSuppressCount: null}, "REVIEW_INPUTS", null],
    [{plannedMonthlySends: null}, "REVIEW_INPUTS", null],
    [{plannedMonthlySends: 500001}, "SEND_CAPPED", false],
    [{usedMonthlySends: 500001}, "SEND_CAPPED", false],
    [{targetCap: 50001, targetMonthlyFee: 700, targetSendLimit: null}, "REVIEW_INPUTS", null],
    [{targetCap: 50001, targetMonthlyFee: 700, targetSendLimit: 390000}, "SEND_CAPPED", false],
    [{}, "READY_FOR_REVIEW", true]
  ]) {
    const a = analyzeTierGap({...full, ...changes});
    assert.deepEqual([a.verdict, a.canReachTarget], [verdict, reachable]);
    assert.equal(a.sendCapSafe, a.withinPlanSendLimit);
    assert.ok(decisionText(a).length);
  }
  assert.match(decisionText(analyzeTierGap({...full, candidateSuppressCount: 300})), /2,100 more/);
  const free = analyzeTierGap({activeProfiles: 400, candidateSuppressCount: 150, plannedMonthlySends: 501, targetSendLimit: 500});
  assert.deepEqual([free.sendCapSafe, free.withinPlanSendLimit, free.canReachTarget], [false,false,false]);
  assert.throws(() => analyzeTierGap({...full, candidateSuppressCount: 52401}), /exceed/);
});

const auditAsOf = {asOfIso: "2026-12-12"};
const header = "Email,Created,Last Click,Last Open,Suppressed,VIP,Tags,Orders";
const row = ["example@example.org", "2024-01-01", "2024-03-03", "2024-04-04", "no", "false", "general", "0"];
const fixture = (...rows) => [header, ...rows.map(fields => fields.join(","))].join("\n");
const change = (i, value) => row.map((field, j) => i === j ? value : field);

test("only known old activity, verified age, purchaser, VIP and status evidence reach review CSV", () => {
  assert.equal(auditProfilesCsv(fixture(row), auditAsOf).candidates.length, 1);
  for (const csv of [
    "Email\nexample@example.org", "Email,VIP\nexample@example.org,true",
    ...[[1,""],[1,"2026-02-29"],[1,"2026-10-10"],[1,"2027-01-01"],[2,""],[2,"-"],
      [2,"bad"],[2,"2025-02-29"],[2,"2023-12-01"],[2,"2027-01-01"],[3,""],[3,"3/2/25"],
      [4,""],[4,"unknown"],[4,"YES"],[5,""],[5,"uncertain"],[7,""],[7,"1"]]
      .map(([i,v]) => fixture(change(i,v)))
  ]) {
    const out = auditProfilesCsv(csv, auditAsOf);
    assert.equal(out.exclusions.eligibleCandidates, 0, csv);
    assert.equal(out.candidates.length, 0);
  }
  const ignored = {...auditAsOf, ignoreOpens:true};
  assert.equal(auditProfilesCsv(fixture(change(2,"")), ignored).candidates.length, 0);
  assert.equal(auditProfilesCsv(fixture(change(3,"")), ignored).candidates.length, 1);
  assert.equal(auditProfilesCsv(fixture(change(3,"")), auditAsOf).exclusions.needsReview, 1);
  assert.match(buildRenewalWorksheetMarkdown(auditProfilesCsv(fixture(row), auditAsOf).analysis), /Confirm actual/);
});

test("VIP flags win over ordinary tags, protected tags win over a false flag, duplicates cannot clear protection", () => {
  for (const value of ["true", "1", "yes", "Y", "VIP"]) {
    const p = auditProfilesCsv(fixture(change(5,value)), {...auditAsOf, vipTags:["platinum"]});
    assert.equal(p.exclusions.protectedVip, 1);
    assert.equal(p.candidates.length, 0);
  }
  for (const tag of ["VIP", "wholesale", "staff", "platinum"]) {
    assert.equal(auditProfilesCsv(fixture(change(6,tag)), {...auditAsOf, vipTags:["platinum"]}).candidates.length, 0);
  }
  const danger = change(5,"true");
  danger[0] = danger[0].toUpperCase();
  for (const csv of [fixture(row, danger), fixture(danger, row)]) {
    const out = auditProfilesCsv(csv, auditAsOf);
    assert.equal(out.exclusions.duplicateOrInvalidRows, 1);
    assert.equal(out.exclusions.needsReview, 1);
    assert.equal(out.candidates.length, 0);
  }
});

test("recent or undated paid orders protect a profile despite export order count of zero", () => {
  for (const when of ["2026-12-10", "", "2026-02-29", "invalid"]) {
    const ordersCsvText = "Email,Financial Status,Paid at\nexample@example.org,paid," + when;
    const out = auditProfilesCsv(fixture(row), {...auditAsOf, ordersCsvText});
    assert.equal(out.exclusions.protectedPurchasers, 1);
    assert.equal(out.candidates.length, 0);
  }
});

test("reject ambiguous inputs instead of guessing column positions, dates or protection windows", () => {
  for (const invalid of ["Tags\nhello", "Email,Email\na,b", "Email,VIP\na", 'Email\n"a', 'Email\na"b', "Email,Email Address\na,b"]) {
    assert.throws(() => auditProfilesCsv(invalid, auditAsOf));
  }
  for (const extra of [{asOfIso:"2026-02-29"}, {asOfIso:"foo"}, {inactiveDays:0}, {purchaserWindowDays:-1},
    {minAgeDays:NaN}, {ignoreOpens:"false"}, {ordersCsvText:"First Name\nExample"}]) {
    assert.throws(() => auditProfilesCsv(fixture(row), {...auditAsOf, ...extra}));
  }
});

test("an audited segment can use actual Billing totals instead of implying a free plan", () => {
  const out = auditProfilesCsv(fixture(row), {...auditAsOf, activeProfiles:52400, plannedMonthlySends:420000});
  assert.equal(out.analysis.activeCountSource, "provided");
  assert.equal(out.analysis.profilesToDrop, 2400);
  assert.equal(out.analysis.verdict, "INSUFFICIENT_CANDIDATES");
  assert.equal(auditProfilesCsv(fixture(row), auditAsOf).analysis.activeCountSource, "csv_estimate");
  assert.throws(() => auditProfilesCsv(header, auditAsOf), /no records/);
});

test("CLI rejects ambiguous flags rather than silently weakening protections", () => {
  for (const argv of [["--ignore-opens=false"], ["--ignore-opens","false"], ["--inactive-days","0"],
    ["--inactive-day", "1"], ["--vip-tags="], ["--orders","example.csv"]]) {
    assert.throws(() => execFileSync(process.execPath, [join(ROOT,"bin/profiletrim.mjs"),"audit","--sample",...argv], {stdio:"pipe"}));
  }
});

test("repeated flags and a current cap below the active count cannot generate positive guidance", () => {
  const cli = join(ROOT, "bin/profiletrim.mjs");
  const tier = ["tier", "--active", "50185", "--candidates", "270", "--sends", "500001"];
  for (const argv of [
    [...tier, "--sends", "420000"], [...tier, "--sends=420000"], [...tier, "--current-plan-cap", "50000"],
    ["audit", "--sample", "--ignore-opens", "--ignore-opens"],
    ["audit", "--sample", "--vip-tags=partner", "--vip-tags", "other"]
  ]) assert.throws(() => execFileSync(process.execPath, [cli, ...argv], { stdio: "pipe" }));
  assert.throws(() => analyzeTierGap({ activeProfiles: 0, currentPlanCap: 0 }), /current plan cap/);
});

test("placeholder-only tags cannot substitute for VIP evidence", () => {
  const withoutVip = "Email,Created,Last Click,Last Open,Suppressed,Tags,Orders\nexample@example.org,2024-01-01,2024-03-03,2024-04-04,no,";
  for (const tag of ["[]", "[ ]", "{}", "-", "None", "n/a", "unknown"]) {
    const result = auditProfilesCsv(withoutVip + tag + ",0", auditAsOf);
    assert.equal(result.exclusions.needsReview, 1);
    assert.equal(result.candidates.length, 0);
  }
});

test("audit output keeps private labels out of JSON and writes only new private files", () => {
  const dir = mkdtempSync(join(tmpdir(), "profiletrim-cli-test-"));
  const output = join(dir, "review.csv");
  const run = (...args) => execFileSync(process.execPath, [
    join(ROOT, "bin/profiletrim.mjs"), "audit", "--sample", "--as-of", "2026-12-10", "--json", ...args
  ], { encoding: "utf8", stdio: "pipe" });
  try {
    assert.throws(() => run("--out-suppress", output, "--out-worksheet", output));
    assert.deepEqual(readdirSync(dir), []);
    const json = run("--out-suppress", output, "--vip-tags", "marker@example.test");
    assert.doesNotMatch(json, /marker|@/);
    assert.equal(JSON.parse(json).options.vipTagCount, 6);
    if (process.platform !== "win32") assert.equal(statSync(output).mode & 0o077, 0);
    const contents = readFileSync(output, "utf8");
    assert.throws(() => run("--out-worksheet", output));
    assert.throws(() => run("--out-suppress", output));
    assert.equal(readFileSync(output, "utf8"), contents);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an incomplete full-cycle forecast cannot establish headroom or unlock a fee estimate", () => {
  const full = {activeProfiles: 10300, currentPlanCap: 11000, targetCap: 10000,
    currentMonthlyFee: 230, targetMonthlyFee: 180, targetSendLimit: 100000,
    candidateSuppressCount: 300, plannedMonthlySends: 95000};
  for (const [sent, planned, verdict, allowed] of [
    [95000,95000,"READY_FOR_REVIEW",true], [95001,95000,"FORECAST_CONFLICT",null],
    [1,0,"FORECAST_CONFLICT",null], [100000,100000,"READY_FOR_REVIEW",true],
    [100001,95000,"SEND_CAPPED",false], [95000,104000,"SEND_CAPPED",false],
  ]) {
    const row = analyzeTierGap({...full, usedMonthlySends:sent, plannedMonthlySends:planned});
    assert.deepEqual([row.verdict,row.canReachTarget,row.sendCapSafe],[verdict,allowed,allowed]);
    const md = buildRenewalWorksheetMarkdown(row);
    if (!allowed) assert.doesNotMatch(md,/Within limit|Potential gross fee drop|sends of headroom/);
    if (verdict === "FORECAST_CONFLICT") assert.match(md,/Hold.*already made/);
  }
  assert.throws(() => analyzeTierGap({...full,currentPlanCap:10299}), /current plan cap/);
  assert.throws(() => analyzeTierGap({...full,usedMonthlySends:0,plannedMonthlySends:0,targetSendLimit:0}), /positive target send allowance/);
  const fits = analyzeTierGap({...full,activeProfiles:9900,usedMonthlySends:96000});
  assert.equal(fits.verdict, "FORECAST_CONFLICT");
  assert.doesNotMatch(decisionText(fits), /already fits/);
});
