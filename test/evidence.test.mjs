import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeTierGap, auditProfilesCsv, buildRenewalWorksheetMarkdown, decisionText } from "../src/index.mjs";

const complete = {
  activeProfiles: 10300, currentPlanCap: 11000, targetCap: 10000, candidateSuppressCount: 300,
  currentMonthlyFee: 230, targetMonthlyFee: 180, plannedMonthlySends: 90001,
  usedMonthlySends: 0, targetSendLimit: 90001
};
const pending = {...complete, usedMonthlySends: null, targetSendLimit: null};
const csv = ["Email,Created,Last Click,Last Open,Suppressed,VIP,Tags,Orders",
  ...Array.from({length:300}, (_, i) => "profile" + i + "@example.org,2024-01-01,2024-03-03,2024-04-04,no,false,general,0")
].join("\n");
const audit = options => auditProfilesCsv(csv, {...options, asOfIso:"2026-12-12"}).analysis;
const positive = /Within limit|Potential gross fee drop|sends of headroom|already fits|READY_FOR_REVIEW|Gross monthly fee drop:\s*\$/i;

function withheld(a) {
  assert.notEqual(a.canReachTarget, true);
  assert.notEqual(a.sendCapSafe, true);
  assert.notEqual(a.withinPlanSendLimit, true);
  assert.deepEqual([a.monthlyDropUsd, a.annualizedDropUsd], [null, null]);
  assert.match(decisionText(a), /^Hold/);
  assert.doesNotMatch(buildRenewalWorksheetMarkdown(a), positive);
}

test("a 10,000 profile quote does not establish a 100,000 send allowance or a $50 drop", () => {
  for (const analyze of [analyzeTierGap, audit]) {
    const row = analyze(pending);
    withheld(row);
    assert.deepEqual([row.sendLimit, row.sendLimitSource], [null, "unknown"]);
    assert.match(decisionText(row), /quoted target send allowance.*already used/);
    const over = analyze({...pending, targetSendLimit:90000});
    withheld(over);
    assert.equal(over.verdict, "SEND_CAPPED");
    assert.match(decisionText(over), /1 send over/);
    assert.match(buildRenewalWorksheetMarkdown(over), /Over limit/);
    const usedOnly = analyze({...pending, targetSendLimit:90000, usedMonthlySends:90001, plannedMonthlySends:null});
    withheld(usedOnly);
    assert.equal(usedOnly.verdict, "SEND_CAPPED");
  }
});

test("omit any one quoted term or usage input, including at a zero profile gap", () => {
  for (const analyze of [analyzeTierGap, audit]) {
    for (const key of ["targetCap","targetSendLimit","usedMonthlySends","plannedMonthlySends","currentMonthlyFee","targetMonthlyFee"]) {
      for (const blank of [null, undefined, ""]) {
        for (const activeProfiles of [10300, 10000]) withheld(analyze({...complete, activeProfiles, [key]:blank}));
      }
    }
    const exact = analyze(complete);
    assert.equal(exact.canReachTarget, true);
    assert.equal(exact.verdict, "READY_FOR_REVIEW");
    assert.match(decisionText(exact), /0 sends of headroom/);
    assert.deepEqual([exact.monthlyDropUsd, exact.annualizedDropUsd], [50, 600]);
    assert.match(buildRenewalWorksheetMarkdown(exact), /Within limit/);
    const noActivity = analyze({...complete, plannedMonthlySends:0});
    assert.equal(noActivity.canReachTarget, true);
  }
  assert.throws(() => analyzeTierGap({...complete, activeProfiles:null}));
  const estimated = audit({...complete, activeProfiles:null, currentPlanCap:null});
  withheld(estimated);
  assert.match(buildRenewalWorksheetMarkdown(estimated), /file estimate/);
});

test("previous implicit paid, free, and low-delta examples now provide reference context only", () => {
  for (const raw of [
    {activeProfiles:52400, plannedMonthlySends:420000, renewalDateIso:"2026-12-28"},
    {activeProfiles:52400, plannedMonthlySends:420000, candidateSuppressCount:2400},
    {activeProfiles:52400, plannedMonthlySends:540000},
    {activeProfiles:180, plannedMonthlySends:400},
    {activeProfiles:400, candidateSuppressCount:150, plannedMonthlySends:501},
    {activeProfiles:950, currentMonthlyFee:30, targetCap:500, targetMonthlyFee:20,
      candidateSuppressCount:450, plannedMonthlySends:4000}
  ]) {
    const row = analyzeTierGap(raw);
    withheld(row);
    assert.equal(row.sendLimit, null);
    assert.match(buildRenewalWorksheetMarkdown(row), /reference table, unverified/);
  }
  const unknown = analyzeTierGap({...complete, currentPlanCap:11111, targetCap:10001,
    currentMonthlyFee:null, targetMonthlyFee:null});
  withheld(unknown);
  assert.match(buildRenewalWorksheetMarkdown(unknown), /Monthly fee \| Unknown \| Unknown/);
});

test("a reference fee stays a reference on reuse, and stale renderer inputs cannot unlock a benefit", () => {
  for (const analyze of [analyzeTierGap, audit]) {
    for (const key of ["currentMonthlyFee","targetMonthlyFee"]) {
      const row = analyze({...complete, [key]:null});
      assert.equal(row[key === "currentMonthlyFee" ? "currentFeeSource" : "targetFeeSource"], "table");
      withheld(analyze({...row, targetSendLimit:90001}));
    }
  }
  const legacy = {...analyzeTierGap(complete), sendLimit:100000, usedMonthlySends:null};
  for (const key of Object.keys(legacy)) if (key.endsWith("Source")) delete legacy[key];
  assert.match(decisionText(legacy), /Hold/);
  assert.doesNotMatch(buildRenewalWorksheetMarkdown(legacy), positive);
  for (const key of ["currentFeeSource","targetFeeSource","targetCapSource","sendLimitSource","activeCountSource"]) {
    const stale = {...analyzeTierGap(complete), [key]:undefined};
    assert.match(decisionText(stale), /Hold/);
    assert.doesNotMatch(buildRenewalWorksheetMarkdown(stale), positive);
  }
});

test("CLI tier and audit text, JSON and worksheet agree on incomplete, blocked, and complete inputs", () => {
  const dir = mkdtempSync(join(tmpdir(), "profiletrim-quote-"));
  const file = join(dir, "profiles.csv");
  const cli = fileURLToPath(new URL("../bin/profiletrim.mjs", import.meta.url));
  const run = (...args) => execFileSync(process.execPath, [cli, ...args], {encoding:"utf8"});
  try {
    writeFileSync(file, csv);
    const common = ["--active","10300","--current-plan-cap","11000","--target-cap","10000",
      "--sends","90001","--current-fee","230","--target-fee","180"];
    for (const kind of [["tier","--candidates","300"], ["audit","--profiles",file,"--as-of","2026-12-12"]]) {
      for (const [extra, expected] of [
        [[], "REVIEW_INPUTS"], [["--target-send-limit","90000"], "SEND_CAPPED"],
        [["--target-send-limit","90001","--used-sends","0"], "READY_FOR_REVIEW"]
      ]) {
        const path = join(dir, kind[0] + expected + ".md");
        const args = [...kind, ...common, ...extra];
        const out = run(...args);
        const result = JSON.parse(run(...args, "--json", "--out-worksheet", path));
        const worksheet = readFileSync(path, "utf8");
        assert.equal(result.analysis.verdict, expected);
        assert.equal(result.summary, decisionText(result.analysis));
        assert.ok(out.includes(expected) && worksheet.includes(result.summary));
        if (expected !== "READY_FOR_REVIEW") {
          withheld(result.analysis);
          assert.doesNotMatch(out + worksheet, positive);
        } else {
          assert.match(out, /\$50\/mo/);
          assert.match(worksheet, /Within limit/);
        }
      }
    }
    const sample = ["audit","--sample","--as-of","2026-12-12","--active","10001",
      ...common.slice(2),"--target-send-limit","90001","--used-sends","0"];
    const mixed = join(dir, "mixed.md");
    assert.match(run(...sample, "--out-worksheet", mixed), /CSV is synthetic. Other entries may be private/);
    assert.match(readFileSync(mixed, "utf8"), /Other entries may be private/);
    const row = JSON.parse(run(...sample,"--json")).analysis;
    assert.equal(row.sample, true);
    withheld(row);
    assert.match(run("tier","--active","52400"), /reference table, unverified/);
  } finally {
    rmSync(dir, {recursive:true, force:true});
  }
});

test("spreading an exact 2.0.1 result with new meter inputs cannot promote reference fees or caps to quotes", () => {
  // 2.0.1 output for 10,300 active, 300 candidates, 90,001 planned and no other inputs.
  const legacy = {
    activeProfiles:10300, currentCap:10500, currentMonthlyFee:175, targetCap:10000, targetMonthlyFee:150,
    profilesToDrop:300, monthlyDropUsd:25, annualizedDropUsd:300, plannedMonthlySends:90001,
    usedMonthlySends:null, sendLimit:100000, sendCapSafe:true, withinPlanSendLimit:true,
    candidateSuppressCount:300, hasEnoughCandidates:true, canReachTarget:true, renewalDateIso:null,
    renewalMilestones:null, verdict:"READY_FOR_REVIEW"
  };
  const mixed = {...legacy, usedMonthlySends:0, targetSendLimit:90001};
  for (const analyze of [analyzeTierGap, audit]) {
    const row = analyze(mixed);
    withheld(row);
    assert.deepEqual([row.currentFeeSource,row.targetFeeSource,row.targetCapSource], ["table","table","table"]);
    assert.equal(analyze({...mixed,targetSendLimit:90000}).verdict, "SEND_CAPPED");
    for (const key of ["currentFeeSource","targetFeeSource","targetCapSource","sendLimitSource","activeCountSource"]) {
      const partial = {...analyzeTierGap(complete), targetSendLimit:90001};
      delete partial[key];
      withheld(analyze(partial));
      assert.doesNotMatch(buildRenewalWorksheetMarkdown(partial), positive);
    }
  }
  assert.doesNotMatch(buildRenewalWorksheetMarkdown(mixed), positive);
});

test("inconsistent raw and derived limits cannot reuse a positive result or erase a known overage", () => {
  const snapshot = analyzeTierGap(complete);
  for (const changes of [{targetSendLimit:90000}, {targetSendLimit:null}, {targetSendLimit:90002},
    {currentPlanCap:12000}, {currentPlanCap:null}]) {
    const mixed = {...snapshot, ...changes};
    assert.match(decisionText(mixed), /^Hold/);
    assert.doesNotMatch(buildRenewalWorksheetMarkdown(mixed), positive);
    for (const analyze of [analyzeTierGap, audit]) withheld(analyze({...snapshot, targetSendLimit:90001, ...changes}));
  }
  const oldBlock = analyzeTierGap({...complete, targetSendLimit:90000});
  for (const mixed of [{...snapshot, targetSendLimit:90000}, {...oldBlock, targetSendLimit:90001}]) {
    assert.match(decisionText(mixed), /1 send over/);
    assert.equal(analyzeTierGap(mixed).verdict, "SEND_CAPPED");
  }
});
