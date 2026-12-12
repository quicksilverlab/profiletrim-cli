import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { reviewPortfolio, formatPortfolio, PortfolioInputError } from "../src/portfolio.mjs";

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const command = fileURLToPath(new URL("../bin/profiletrim.mjs", import.meta.url));
const sample = JSON.parse(read("examples/renewals.json"));
const base = sample[0];
const review = changes => reviewPortfolio([{...base, ...changes}])[0];
const run = (args, input = "") => spawnSync(process.execPath, [command, "portfolio", ...args], {encoding:"utf8", input});

test("ten synthetic renewals produce a single review, six holds, three declines and no observed change", () => {
  const rows = reviewPortfolio(sample);
  assert.deepEqual(rows.map(r => r.decision), [
    "Review", "Hold", "Hold", "No sale", "Hold", "Hold", "No sale", "Hold", "Hold", "No sale"
  ]);
  assert.equal(rows[0].family, "A");
  assert.deepEqual([rows[0].gap, rows[0].buffered_gap, rows[0].candidate_cushion, rows[0].send_headroom, rows[0].net_if_lower_cents],
    [185, 245, 25, 80000, 5100]);
  assert.equal(rows[6].net_if_lower_cents, -400);
  assert.equal(rows[7].buffered_gap, 345);
  assert.ok(rows.every(r => r.observed_net_change_cents === null && r.observed_bill_delta_cents === null &&
    r.incremental_vs_baseline_cents === null));
  assert.match(formatPortfolio(rows, true), /Synthetic examples/);
});

test("the higher of used and planned sends, growth, documented candidates, age and lead time all matter", () => {
  const boundary = {active:50240, eligible_documented:300, sends_observed:500000, sends_projected:500000,
    meter_age_hours:24, hours_to_renew:73};
  assert.equal(review(boundary).decision, "Review");
  for (const change of [{active:50241}, {eligible_documented:299}, {sends_observed:500001}, {sends_projected:500001},
    {new_profiles_buffer:61}, {meter_age_hours:25}, {hours_to_renew:72}]) {
    assert.equal(review({...boundary, ...change}).decision, "Hold");
  }
  assert.equal(review({new_profiles_buffer:85}).decision, "Review");
  assert.equal(review({new_profiles_buffer:86}).decision, "Hold");
  assert.equal(review({active:49940}).decision, "No sale");
  assert.equal(review({active:49941}).buffered_gap, 1);
});

test("native alternative, already sufficient room and fee break-even all decline a sale", () => {
  assert.equal(review({same_result_free:true}).decision, "No sale");
  assert.equal(review({active:49000,eligible_documented:0}).decision, "No sale");
  assert.equal(review({current_cents:73900}).decision, "No sale");
  assert.equal(review({current_cents:73901}).net_if_lower_cents, 1);
  assert.equal(review({current_cents:73901}).decision, "Review");
});

test("the pre-sale screen compares a checked alternative with quote plus fee, independently of invoice math", () => {
  for (const [amount, decision, delta] of [
    [73000,"No sale",-900], [73900,"No sale",0], [73901,"Review",1],
    [null,"Hold",null], [-1,"Hold",null], [true,"Hold",null]
  ]) {
    const row = review({ baseline_checked: true, without_service_cents: amount });
    assert.equal(row.decision, decision);
    assert.equal(row.projected_vs_baseline_cents, delta);
    assert.equal(row.incremental_vs_baseline_cents, null);
    assert.equal(row.observed_bill_delta_cents, null);
  }
  assert.equal(review({ baseline_checked: true }).decision, "Hold");
  assert.equal(review({ baseline_checked: 1, without_service_cents: 73000 }).decision, "Hold");
  assert.equal(review({ baseline_checked: false, without_service_cents: 73000 }).projected_vs_baseline_cents, null);
  const conflict = review({ baseline_checked: true, without_service_cents: 79000, same_result_free: true });
  assert.equal(conflict.decision, "No sale");
  assert.equal(conflict.projected_vs_baseline_cents, null);
  assert.match(conflict.reason, /disagree/);
  const row = review({ baseline_checked: true, without_service_cents: 73000 });
  assert.match(formatPortfolio([row], false), /51\.00.*−.*9\.00/);
  const actual = review({ baseline_checked: true, without_service_cents: 73000, new_bill_cents: 72000, comparable_bill: true });
  assert.equal(actual.decision, "Reconciled");
  assert.equal(actual.projected_vs_baseline_cents, null);
  assert.equal(actual.incremental_vs_baseline_cents, -900);
});

test("missing and implausible evidence never creates a paid review", () => {
  for (const key of Object.keys(base).filter(k => !["family","new_bill_cents","comparable_bill"].includes(k))) {
    const row = {...base};
    delete row[key];
    assert.equal(reviewPortfolio([row])[0].decision, "Hold", key);
    assert.equal(review({[key]:null}).decision, "Hold", key);
  }
  for (const change of [{contract_checked:false}, {coverage_checked:false}, {downgrade_path_checked:false},
    {same_result_free:0}, {active:true}, {active:-1}, {active:55001}, {lower_cap:55000},
    {lower_cap:0}, {lower_send_cap:0}, {eligible_documented:50186}, {new_profiles_buffer:Number.MAX_SAFE_INTEGER},
    {fee_cents:0.1}, {current_cents:Infinity}, {meter_age_hours:-1}, {new_bill_cents:true},
    {comparable_bill:true,new_bill_cents:null}, {current_cents:0,fee_cents:Number.MAX_SAFE_INTEGER}]) {
    assert.equal(review(change).decision, "Hold", JSON.stringify(change));
  }
});

test("every duplicate family is withheld without amounts even when one row has an invoice", () => {
  const rows = reviewPortfolio([base, {...base, family:"Z999"}, {...base, comparable_bill:true, new_bill_cents:72000}]);
  assert.deepEqual(rows.map(r => r.decision), ["Hold","Review","Hold"]);
  for (const i of [0,2]) {
    assert.equal(rows[i].net_if_lower_cents, null);
    assert.equal(rows[i].observed_net_change_cents, null);
    assert.equal(rows[i].gap, null);
  }
});

test("comparable invoice changes stay separate from the forecast and incremental comparison", () => {
  assert.equal(review({new_bill_cents:72000}).observed_bill_delta_cents, null);
  for (const [bill, expected] of [[72000,5100],[73500,3600],[79000,-1900],[80000,-2900]]) {
    const row = review({new_bill_cents:bill,comparable_bill:true,meter_age_hours:48,hours_to_renew:0});
    assert.equal(row.decision, "Reconciled");
    assert.equal(row.net_if_lower_cents, null);
    assert.equal(row.observed_bill_delta_cents, 79000-bill);
    assert.equal(row.observed_net_change_cents, expected);
    assert.equal(row.incremental_vs_baseline_cents, null);
  }
  const paid = {new_bill_cents:72000, comparable_bill:true, without_service_cents:72000};
  assert.equal(review(paid).incremental_vs_baseline_cents, null);
  assert.equal(review({...paid,baseline_checked:true,same_result_free:true}).incremental_vs_baseline_cents, -1900);
  assert.equal(review({...paid,baseline_checked:true,without_service_cents:79000}).incremental_vs_baseline_cents, 5100);
  assert.equal(review({...paid,baseline_checked:true,without_service_cents:-1}).incremental_vs_baseline_cents, null);
  assert.equal(review({...paid,baseline_checked:true,without_service_cents:true}).incremental_vs_baseline_cents, null);
});

test("only aggregate inputs and short anonymous family labels are accepted", () => {
  for (const bad of [[], {}, [null], [1], ["A"], [{...base,other_field:1}], [{...base,family:"1"}],
    [{...base,family:"A0000"}], [{...base,family:"ABC"}], [{...base,family:"A\n"}],
    [{...base,family:["A"]}], [{...base,active:"1000"}], [{...base,coverage_checked:{}}]]) {
    assert.throws(() => reviewPortfolio(bad), PortfolioInputError);
  }
});

test("sample command, file and stdin agree, without a write or network interface", () => {
  const manifest = JSON.parse(read("package.json"));
  assert.ok(manifest.files.includes("examples/renewals.json"));
  assert.doesNotMatch(read("src/portfolio.mjs"), /\b(?:import|require|console|process|fetch|writeFileSync)\b/);
  const input = read("examples/renewals.json");
  const path = fileURLToPath(new URL("../examples/renewals.json", import.meta.url));
  for (const args of [["--sample","--json"], ["--input",path,"--json"], ["--json","--input","-"]]) {
    const out = run(args,input);
    assert.equal(out.status,0);
    assert.equal(out.stderr,"");
    const result = JSON.parse(out.stdout);
    assert.equal(result.sample,args.includes("--sample"));
    assert.deepEqual(result.results,reviewPortfolio(sample));
  }
  assert.match(run(["--sample"]).stdout, /Candidate cushion/);
});

test("CLI failures do not print the filename, parser excerpts, unsupported fields, partial output or flags", () => {
  const marker = "PRIVATE_MARKER_MUST_NOT_PRINT";
  for (const [args,input] of [
    [["--input","-"],"[{" + marker],
    [["--input","-"],JSON.stringify([base,{...base,[marker]:true}])],
    [["--input","-"],JSON.stringify([base,{...base,family:marker}])],
    [["--input","-"],JSON.stringify([{...base,lower_cap:marker}])],
    [["--input",marker],"Enforce a generic file read error"],
    [["--sample","--out-worksheet",marker],""],
    [["--sample","--input",marker],""],
    [["--" + marker],""]
  ]) {
    const out = run(args,input);
    assert.notEqual(out.status,0);
    assert.equal(out.stdout,"");
    assert.ok(out.stderr.length > 0);
    assert.ok(!out.stderr.includes(marker));
  }
});

test("conflicting free-route evidence withholds the incremental result while retaining real invoice math", () => {
  const row = review({new_bill_cents:72000, comparable_bill:true, same_result_free:true,
    baseline_checked:true, without_service_cents:79000});
  assert.equal(row.decision,"Reconciled");
  assert.equal(row.observed_net_change_cents,5100);
  assert.equal(row.incremental_vs_baseline_cents,null);
  assert.match(row.reason,/disagree/);
  const output = formatPortfolio([row],false);
  assert.match(output,/Change vs. no service/);
  assert.match(output,/70\.00.*51\.00.*—/);
});

test("repeated JSON fields cannot overwrite a free alternative", () => {
  const data = JSON.stringify([base]).replace('"same_result_free":false','"same_result_free":true,"same_result_free":false');
  const out = run(["--input","-"],data);
  assert.notEqual(out.status,0);
  assert.equal(out.stdout,"");
  assert.match(out.stderr,/Duplicate/);
});

test("hold contradictory forecasts even below the allowance and preserve observed invoices", () => {
  for (const used of [1, 421000, 500000, 500001]) {
    const r = review({sends_observed:used, sends_projected:used-1, baseline_checked:true, without_service_cents:79000});
    assert.deepEqual([r.decision,r.net_if_lower_cents,r.projected_vs_baseline_cents],["Hold",null,null]);
    assert.match(r.reason,/sends/i);
  }
  assert.equal(review({sends_projected:382000}).decision,"Review");
  const actual = review({sends_projected:0,comparable_bill:true,new_bill_cents:72000});
  assert.equal(actual.decision,"Reconciled");
  assert.equal(actual.observed_net_change_cents,5100);
  assert.equal(actual.net_if_lower_cents,null);
  const rise = review({new_bill_cents:80000,fee_cents:1903,comparable_bill:true});
  assert.equal(rise.observed_net_change_cents,-2903);
  assert.equal(rise.net_if_lower_cents,null);
  assert.doesNotMatch(formatPortfolio([rise], false), /50\.97/);
});

test("do not credit an inflated alternative before or after invoicing", () => {
  for (const other of [79001,90000,Number.MAX_SAFE_INTEGER]) {
    const comparison = {baseline_checked:true,without_service_cents:other};
    const proposed = review(comparison);
    assert.deepEqual([proposed.decision,proposed.projected_vs_baseline_cents],["Hold",null]);
    const actual = review({...comparison,comparable_bill:true,new_bill_cents:72000});
    assert.equal(actual.observed_bill_delta_cents,7000);
    assert.equal(actual.observed_net_change_cents,5100);
    assert.equal(actual.incremental_vs_baseline_cents,null);
  }
  const paid = {comparable_bill:true,new_bill_cents:73000,baseline_checked:true,without_service_cents:73000};
  assert.equal(review({...paid,same_result_free:true}).incremental_vs_baseline_cents,null);
  assert.equal(review({...paid,lower_cents:73000,same_result_free:true}).incremental_vs_baseline_cents,-1900);
});

test("an infeasible proposal never gives finance a positive comparison", () => {
  const best = {baseline_checked:true,without_service_cents:79000};
  for (const change of [{sends_projected:500001},{same_result_free:null},{meter_age_hours:25},
    {eligible_documented:244},{hours_to_renew:72},{coverage_checked:false},{new_profiles_buffer:116},
    {downgrade_path_checked:false},{active:49000}]) {
    const row = review({...best,...change});
    assert.equal(row.decision, change.active ? "No sale" : "Hold");
    assert.equal(row.projected_vs_baseline_cents,null);
    assert.equal(row.net_if_lower_cents,null);
  }
  for (const change of [{same_result_free:null},{same_result_free:1},{downgrade_path_checked:false}]) {
    const row = review({...best,...change,comparable_bill:true,new_bill_cents:72000});
    assert.equal(row.observed_net_change_cents,5100);
    assert.equal(row.incremental_vs_baseline_cents,null);
  }
});
