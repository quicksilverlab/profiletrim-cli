// @quicksilverlab/profiletrim-cli — 100% local, zero-dependency Klaviyo billing & suppression engine.
// Zero network imports. Zero telemetry. Reference USD rates only. Verify each quote in Billing. https://www.klaviyo.com/pricing (2026-12-09).

export const KLAVIYO_TIERS = [
  [500, 20], [1000, 30], [1500, 45], [2500, 60], [3000, 70], [3500, 80],
  [5000, 100], [5500, 110], [6000, 130], [6500, 140], [10000, 150], [10500, 175],
  [11000, 200], [11500, 225], [12000, 250], [12500, 275], [13000, 300], [13500, 325],
  [15000, 350], [20000, 375], [25000, 400], [26000, 425], [27000, 450], [28000, 475],
  [30000, 500], [35000, 550], [40000, 600], [45000, 650], [50000, 720], [55000, 790],
  [60000, 860], [65000, 930], [70000, 1000], [75000, 1070], [80000, 1140], [85000, 1205],
  [90000, 1265], [95000, 1325], [100000, 1380], [105000, 1440], [110000, 1495], [115000, 1555],
  [120000, 1610], [125000, 1670], [130000, 1725], [135000, 1785], [140000, 1840], [145000, 1900],
  [150000, 1955]
];

export const ALL_TIERS = [[250, 0], ...KLAVIYO_TIERS];

export const SAMPLE_PROFILES_CSV = [
  "Email,Profile Created On,Last Open,Last Click,Email Suppression,Tags,VIP,Order Count,Last Order Date",
  "active.buyer@example.com,2025-04-12,2025-05-01,2025-05-01,false,,false,1,2026-11-10",
  'vip.member@example.com,2024-09-01,2024-10-01,2024-10-01,false,"VIP, Early Access",true,0,',
  "new.signup@example.com,2026-12-01,,,false,,false,0,",
  "recent.clicker@example.com,2025-01-10,2026-11-18,2026-11-18,false,,false,0,",
  "apple.mpp.ghost@example.com,2024-06-15,2026-11-25,2024-11-25,false,,false,0,",
  "truly.dormant.1@example.com,2024-03-10,2025-01-12,2025-01-12,false,,false,1,2025-02-01",
  "missing.history@example.com,2024-08-22,,,false,,false,0,",
  "already.suppressed@example.com,2024-01-05,,,UNSUBSCRIBED,,false,0,"
].join("\n") + "\n";

export const SAMPLE_ORDERS_CSV = [
  "Name,Email,Financial Status,Paid at,Total",
  "#1041,active.buyer@example.com,paid,2026-11-10T14:22:00Z,148.00",
  "#1042,missing.history@example.com,refunded,2026-11-12T09:10:00Z,64.00",
  "#1043,truly.dormant.1@example.com,paid,2025-02-01T11:00:00Z,89.00"
].join("\n") + "\n";

export const formatCount = (v) => Number(v).toLocaleString("en-US");
export const formatUsd = (v) =>
  Number(v).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 2 });

function optionalNumber(value, label, isMoney = false) {
  if (value == null || value === "") return null;
  const pattern = isMoney ? /^\d+(?:\.\d{1,2})?$/ : /^\d+$/;
  if (!["string", "number"].includes(typeof value) || !pattern.test(String(value)) ||
      !Number.isSafeInteger(isMoney ? Math.round(Number(value) * 100) * 12 : Number(value) * 10)) {
    throw new RangeError(`Enter a valid ${label}.`);
  }
  return Number(value);
}

function milestones(iso) {
  if (!iso) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== iso || iso < "0001-01-08") {
    throw new RangeError("Enter a valid renewal date (YYYY-MM-DD).");
  }
  const before = (days) => new Date(date.getTime() - days * 86400000).toISOString().slice(0, 10);
  return { previewIso: before(7), approvalIso: before(5), finalCheckIso: before(2) };
}

export function analyzeTierGap(input) {
  // A spread analysis from an older release contains table values without provenance.
  // Only fresh input records can treat an unlabelled fee or cap as supplied.
  const prior = ["verdict", "canReachTarget", "sendLimit", "currentCap", "monthlyDropUsd",
    "profilesToDrop", "withinPlanSendLimit"].some(key => Object.hasOwn(input, key));
  const origin = prior ? "unknown" : "entered";
  const {
    activeProfiles, currentMonthlyFee, targetCap, targetMonthlyFee, plannedMonthlySends,
    candidateSuppressCount, renewalDateIso, currentPlanCap, usedMonthlySends, targetSendLimit,
    activeCountSource = prior ? "unknown" : "provided", currentFeeSource = origin,
    targetFeeSource = origin, targetCapSource = origin, sendLimitSource = origin, sample = false
  } = input;
  const active = optionalNumber(activeProfiles, "active profile count");
  if (active === null) throw new RangeError("Enter your active profile count.");
  const observedCap = optionalNumber(currentPlanCap, "current plan cap");
  if (observedCap !== null && (observedCap === 0 || observedCap < active)) {
    throw new RangeError("Confirm the active profile count and current plan cap.");
  }
  const currentCap = observedCap ?? ALL_TIERS.find(([cap]) => active <= cap)?.[0] ?? null;
  const currentRate = ALL_TIERS.find(([cap]) => cap === currentCap)?.[1];
  const next = ALL_TIERS.filter(([cap]) => cap < (currentCap ?? Infinity)).at(-1);
  const selectedCap = optionalNumber(targetCap, "target cap");
  const target = selectedCap ?? next?.[0] ?? 250;
  if (target === 0 || (currentCap !== null && target > currentCap && (observedCap !== null || activeCountSource === "provided"))) {
    throw new RangeError("Choose a positive target cap at or below your current tier.");
  }
  const targetRate = ALL_TIERS.find(([cap]) => cap === target)?.[1];
  // A prior result can carry a populated reference price. Never silently upgrade it to a quote.
  const currentEntry = optionalNumber(currentMonthlyFee, "current monthly fee", true);
  const targetEntry = optionalNumber(targetMonthlyFee, "target monthly fee", true);
  const currentQuoted = currentEntry !== null && currentFeeSource === "entered";
  const targetQuoted = targetEntry !== null && targetFeeSource === "entered";
  const current = currentQuoted ? currentEntry : currentRate ?? null;
  const fee = targetQuoted ? targetEntry : targetRate ?? null;
  const selected = selectedCap !== null && targetCapSource === "entered";
  const planned = optionalNumber(plannedMonthlySends, "planned monthly send count");
  const candidates = optionalNumber(candidateSuppressCount, "eligible candidate count");
  if (candidates !== null && candidates > active) throw new RangeError("Eligible candidates exceed the active profile count.");
  const gap = Math.max(0, active - target);
  const used = optionalNumber(usedMonthlySends, "sends already used");
  const explicitLimit = optionalNumber(targetSendLimit, "target send allowance");
  if (explicitLimit === 0) throw new RangeError("Enter a positive target send allowance.");
  // Profile caps (including 250) cannot establish actual send allowances.
  const required = Math.max(used ?? 0, planned ?? 0);
  const oldLimit = input.sendLimitSource === "entered" ? optionalNumber(input.sendLimit, "previous send allowance") : null;
  if (oldLimit === 0) throw new RangeError("Enter a positive target send allowance.");
  const changedLimit = oldLimit !== null && oldLimit !== explicitLimit;
  const changedCap = prior && Object.hasOwn(input, "currentPlanCap") &&
    input.currentCapSource === "entered" && observedCap !== input.currentCap;
  // Conflicting records cannot prove fit. Preserve an overage against either entered limit.
  const enteredLimit = sendLimitSource === "entered" ? explicitLimit : null;
  const blockingLimit = [oldLimit, prior && sendLimitSource === "unknown" ? explicitLimit : enteredLimit]
    .filter(limit => limit !== null && required > limit);
  const sendLimit = blockingLimit.length ? Math.min(...blockingLimit) : changedLimit || changedCap ? null : enteredLimit;
  // Observed sends must already be in this cycle's forecast. A known
  // overage is conclusive even if the forecast is also inconsistent.
  const conflict = planned !== null && used !== null && planned < used;
  const observed = activeCountSource === "provided";
  const complete = !sample && observed && selected && currentQuoted && targetQuoted &&
    sendLimit !== null && planned !== null && used !== null && !conflict;
  const safe = sendLimit !== null && required > sendLimit ? false : complete ? true : null;
  const enough = gap === 0 || (candidates === null ? null : candidates >= gap);
  const canReachTarget = safe === false || enough === false ? false : safe === true && enough === true ? true : null;
  const cents = canReachTarget === true ? Math.max(0, Math.round(current * 100) - Math.round(fee * 100)) : null;
  let verdict;
  if (safe === false) verdict = "SEND_CAPPED";
  else if (conflict) verdict = "FORECAST_CONFLICT";
  else if (enough === false) verdict = "INSUFFICIENT_CANDIDATES";
  else if (canReachTarget === null) verdict = "REVIEW_INPUTS";
  else if (observedCap === 250 && current === 0 && gap === 0) verdict = "ALREADY_AT_FLOOR";
  else if (gap === 0) verdict = "REVIEW_PLAN";
  else if (cents === 0) verdict = "NO_SAVINGS";
  else if (cents <= 1900) verdict = "DIY_BETTER";
  else verdict = "READY_FOR_REVIEW";
  return {
    activeProfiles: active, currentCap, currentMonthlyFee: current, targetCap: target, targetMonthlyFee: fee,
    activeCountSource: observed ? "provided" : "csv_estimate", sample: Boolean(sample),
    currentCapSource: observedCap !== null ? "entered" : currentCap === null ? "unknown" : "table",
    targetCapSource: selected ? "entered" : "table",
    currentFeeSource: currentQuoted ? "entered" : current === null ? "unknown" : "table",
    targetFeeSource: targetQuoted ? "entered" : fee === null ? "unknown" : "table",
    sendLimitSource: sendLimit === null ? "unknown" : "entered",
    profilesToDrop: gap, monthlyDropUsd: cents === null ? null : cents / 100,
    annualizedDropUsd: cents === null ? null : cents * 12 / 100,
    plannedMonthlySends: planned, usedMonthlySends: used, sendLimit, sendCapSafe: safe,
    withinPlanSendLimit: safe, candidateSuppressCount: candidates, hasEnoughCandidates: enough, canReachTarget,
    renewalDateIso: renewalDateIso || null, renewalMilestones: milestones(renewalDateIso), verdict
  };
}

// Render from evidence, never from a cached verdict, headroom or fee difference.
// A worksheet produced by an older build cannot prove which fields were entered.
function checkedAnalysis(a) {
  return analyzeTierGap({
    ...a,
    activeCountSource: a.activeCountSource ?? "unknown",
    currentPlanCap: Object.hasOwn(a, "currentPlanCap") ? a.currentPlanCap : a.currentCapSource === "entered" ? a.currentCap : null,
    targetCapSource: a.targetCapSource ?? "unknown",
    currentFeeSource: a.currentFeeSource ?? "unknown",
    targetFeeSource: a.targetFeeSource ?? "unknown",
    targetSendLimit: Object.hasOwn(a, "targetSendLimit") ? a.targetSendLimit : a.sendLimitSource === "entered" ? a.sendLimit : null,
    sendLimitSource: a.sendLimitSource ?? "unknown"
  });
}

export function decisionText(analysis) {
  return decision(checkedAnalysis(analysis));
}

function decision(a) {
  const required = Math.max(a.usedMonthlySends ?? 0, a.plannedMonthlySends ?? 0);
  if (a.withinPlanSendLimit === false) {
    const excess = required - a.sendLimit;
    return `Hold. ${formatCount(excess)} ${excess === 1 ? "send" : "sends"} over the target limit.`;
  }
  if (a.verdict === "FORECAST_CONFLICT") return "Hold. The forecast omits sends already made. Check the billing cycle and include all sends.";
  if (a.hasEnoughCandidates === false) {
    return `Hold. ${formatCount(a.profilesToDrop - a.candidateSuppressCount)} more eligible profiles needed.`;
  }
  if (a.sample) return "Hold. The CSV is synthetic. Keep entered terms private. Use actual records for a billing review.";
  const missing = [];
  if (a.activeCountSource !== "provided") missing.push("the active profile count from Billing");
  if (a.targetCapSource !== "entered") missing.push("the quoted target profile cap");
  if (a.sendLimit === null) missing.push("the quoted target send allowance");
  if (a.usedMonthlySends === null) missing.push("sends already used");
  if (a.plannedMonthlySends === null) missing.push("the full-cycle forecast");
  if (a.currentFeeSource !== "entered" || a.targetFeeSource !== "entered") missing.push("both monthly fees against the quotes");
  if (a.hasEnoughCandidates === null) missing.push("eligible profiles after exclusions");
  if (missing.length) return "Hold. Confirm " + missing.join(", ") + ".";
  if (a.verdict === "ALREADY_AT_FLOOR") return "Already at the free tier in this model. Verify usage in Billing.";
  if (!a.profilesToDrop) return "Your count already fits. Check the send allowance and rate in Billing.";
  if (a.verdict === "NO_SAVINGS") return "Hold. The target monthly fee saves nothing.";
  if (a.verdict === "DIY_BETTER") return "Review manually. Gross savings are $19/mo or less.";
  return `${formatCount(a.sendLimit - required)} sends of headroom. Verify fees, exclusions and limits in Billing.`;
}

export function parseCsv(text) {
  const input = String(text || "").replace(/^\uFEFF/, "");
  if (/[\0\uFFFD]/.test(input)) throw new Error("Export the CSV as UTF-8.");
  const rows = [];
  let row = [], field = "", inQuotes = false, closed = false;
  const finish = () => { row.push(field); field = ""; closed = false; };
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch !== '"') field += ch;
      else if (input[i + 1] === '"') { field += '"'; i++; }
      else { inQuotes = false; closed = true; }
    } else if (ch === ",") finish();
    else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && input[i + 1] === "\n") i++;
      finish();
      if (row.length !== 1 || row[0].trim()) rows.push(row);
      row = [];
    } else if (ch === '"' && !field && !closed) inQuotes = true;
    else if (ch === '"' || closed) throw new Error("Invalid CSV quoting.");
    else field += ch;
  }
  if (inQuotes) throw new Error("Unclosed CSV quote.");
  if (field.length || row.length || closed) { finish(); rows.push(row); }
  if (!rows.length) return { headers: [], records: [] };
  const headers = rows[0].map((h) => h.trim());
  const keys = headers.map(normKey);
  if (new Set(keys).size !== keys.length) throw new Error("Duplicate CSV column. Keep one unambiguous column per field.");
  const records = [];
  for (let r = 1; r < rows.length; r++) {
    const cols = rows[r];
    if (cols.length !== headers.length) throw new Error("Unexpected column count in CSV record " + (r + 1) + ".");
    records.push(Object.fromEntries(headers.map((h, i) => [h, cols[i].trim()])));
  }
  return { headers, records };
}

export function csvEscape(value) {
  const s = value == null ? "" : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers, rows) {
  return [headers.map(csvEscape).join(","), ...rows.map((r) => headers.map((h) => csvEscape(r[h])).join(","))].join("\n") + "\n";
}

const normKey = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const DAY = 86400000;
const DEFAULT_TAGS = ["vip", "wholesale", "staff", "employee", "ambassador"];
const EMAIL_ALIASES = ["email", "emailaddress", "profileemail", "customeremail", "customeremailaddress"];

// Ambiguous aliases can hide a newer click or a second email. Require one source per signal.
function column(headers, aliases) {
  const keys = headers.filter(h => aliases.includes(normKey(h)));
  if (keys.length > 1) throw new Error("Ambiguous CSV columns for " + aliases[0] + ". Keep one.");
  return row => keys.length ? row[keys[0]] : undefined;
}
function emailColumn(headers) {
  if (!headers.some(h => EMAIL_ALIASES.includes(normKey(h)))) throw new Error("CSV needs an Email column.");
  const read = column(headers, EMAIL_ALIASES);
  return row => {
    const email = read(row).toLowerCase();
    return /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(email) && !/^[=+\-]/.test(email) ? email : "";
  };
}

function parseDateMs(raw) {
  // Date.parse alone normalizes impossible dates and guesses regional date formats.
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ]((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?)(Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?$/.exec(raw || "");
  if (!match) return null;
  const [, day, time = "00:00", zone = "Z"] = match;
  const midnight = Date.parse(day + "T00:00:00Z");
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== day) return null;
  const ms = Date.parse(day + "T" + time + zone);
  return Number.isFinite(ms) ? ms : null;
}

function flag(value, positive = [], negative = []) {
  const v = (value ?? "").toLowerCase();
  if (["true", "1", "yes", "y", ...positive].includes(v)) return true;
  if (["false", "0", "no", "n", ...negative].includes(v)) return false;
  return null;
}
function validateDays(days) {
  if (!Number.isSafeInteger(days) || days < 1 || !Number.isSafeInteger(days * DAY)) {
    throw new RangeError("History windows must be positive whole days.");
  }
}

export function parseShopifyPurchasers(ordersCsvText, { asOfMs = Date.now(), purchaserWindowDays = 90 } = {}) {
  const purchasers = new Map();
  if (!ordersCsvText) return purchasers;
  validateDays(purchaserWindowDays);
  const { headers, records } = parseCsv(ordersCsvText);
  const emailOf = emailColumn(headers);
  const statusOf = column(headers, ["financialstatus", "paymentstatus"]);
  const dateOf = column(headers, ["paidat"]);
  const cutoffMs = asOfMs - purchaserWindowDays * DAY;
  for (const rec of records) {
    const email = emailOf(rec);
    if (!email) continue;
    const finStatus = statusOf(rec)?.toLowerCase();
    if (["voided", "refunded", "cancelled", "canceled"].includes(finStatus)) continue;
    // A missing payment date is not evidence that an order is old.
    const paidAt = parseDateMs(dateOf(rec));
    if (paidAt !== null && paidAt < cutoffMs) continue;
    purchasers.set(email, Math.max(purchasers.get(email) ?? 0, paidAt ?? asOfMs));
  }
  return purchasers;
}

export function auditProfilesCsv(profilesCsvText, options = {}) {
  const {
    ordersCsvText = "", asOfIso = new Date().toISOString().slice(0, 10),
    inactiveDays = 180, purchaserWindowDays = 90, minAgeDays = 30, ignoreOpens = false,
    vipTags = [], activeProfiles, activeCountSource, sample = false, ...billing
  } = options;
  const day = parseDateMs(asOfIso);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfIso) || day === null) throw new RangeError("Invalid --as-of date (use YYYY-MM-DD).");
  const asOfMs = day + DAY - 1;
  [inactiveDays, purchaserWindowDays, minAgeDays].forEach(validateDays);
  if (typeof ignoreOpens !== "boolean") throw new TypeError("ignoreOpens must be true or false.");
  const { headers, records } = parseCsv(profilesCsvText);
  const emailOf = emailColumn(headers);
  if (!records.length) throw new Error("Profiles CSV has no records to review.");
  const created = column(headers, ["profilecreatedon", "profilecreated", "profilecreatedat", "created", "createdon", "createdat", "dateadded", "firstactive"]);
  const click = column(headers, ["lastclick", "lastemailclick", "lastclicked", "lastclickdate", "lastclickedemail", "lastclickedat"]);
  const open = column(headers, ["lastopen", "lastemailopen", "lastopened", "lastopendate", "lastopenedemail", "lastopenedat"]);
  const order = column(headers, ["lastorderdate", "lastplacedorder", "placedorder", "lastorderat", "lastpurchase", "lastpurchasedate"]);
  const orders = column(headers, ["orders", "totalorders", "ordercount", "numberoforders", "placedordercount", "lifetimeorders"]);
  const active = column(headers, ["active", "activeprofile", "isactive", "isactiveprofile", "billable", "canreceiveemailmarketing"]);
  const suppression = column(headers, ["emailsuppression", "suppressed", "emailsuppressed", "issuppressed", "emailsuppressionstatus"]);
  const reason = column(headers, ["suppressionreason", "emailsuppressionreason"]);
  const consent = column(headers, ["emailconsent", "emailmarketingconsent", "emailmarketingstatus"]);
  const vipFields = headers.filter(h => ["vip", "isvip", "vipstatus", "vipflag"].includes(normKey(h)));
  const tagFields = headers.filter(h => ["tags", "customertags", "profiletags", "klaviyotags", "segment"].includes(normKey(h)));
  const normalizedVip = [...new Set([...DEFAULT_TAGS, ...vipTags.map(t => t.trim().toLowerCase()).filter(Boolean)])];
  const purchasers = parseShopifyPurchasers(ordersCsvText, { asOfMs, purchaserWindowDays });
  const inactiveCutoff = asOfMs - inactiveDays * DAY;
  const youngCutoff = asOfMs - Math.max(minAgeDays, inactiveDays) * DAY;
  const buyerCutoff = asOfMs - purchaserWindowDays * DAY;
  const exclusions = {
    totalRows: records.length, duplicateOrInvalidRows: 0, alreadySuppressed: 0, activeProfiles: 0,
    protectedPurchasers: 0, protectedVip: 0, protectedRecentEngagement: 0,
    protectedYoungProfile: 0, needsReview: 0, reviewReasons: {}, eligibleCandidates: 0
  };
  function review(reason) {
    exclusions.needsReview++;
    const counts = exclusions.reviewReasons;
    counts[reason] = (counts[reason] ?? 0) + 1;
  }
  // Withhold the entire duplicate group. A later row may contain a protection missing on the first.
  const profiles = new Map();
  for (const rec of records) {
    const email = emailOf(rec);
    if (!email) { exclusions.duplicateOrInvalidRows++; continue; }
    if (profiles.has(email)) { exclusions.duplicateOrInvalidRows++; profiles.set(email, null); }
    else profiles.set(email, rec);
  }
  const candidates = [];
  for (const [email, rec] of profiles) {
    if (!rec) { exclusions.activeProfiles++; review("duplicate email"); continue; }
    const suppressed = flag(suppression(rec), ["suppressed", "unsubscribed"], ["none", "active", "subscribed", "unsuppressed", "not suppressed"]);
    const billable = flag(active(rec), ["active", "billable"], ["inactive", "suppressed"]);
    const consentValue = normKey(consent(rec));
    if (suppressed === true || billable === false || reason(rec) || consentValue === "unsubscribed") {
      exclusions.alreadySuppressed++; continue;
    }
    exclusions.activeProfiles++;
    const lastOrder = parseDateMs(order(rec));
    if (purchasers.has(email) || (lastOrder !== null && lastOrder >= buyerCutoff)) {
      exclusions.protectedPurchasers++; continue;
    }
    const vip = vipFields.map(h => flag(rec[h], ["vip"], ["non-vip", "not vip"]));
    const tags = tagFields.map(h => rec[h].toLowerCase()).filter(Boolean);
    if (vip.includes(true) || tags.some(value => normalizedVip.some(tag => value.includes(tag)))) {
      exclusions.protectedVip++; continue;
    }
    const createdMs = parseDateMs(created(rec));
    if (createdMs === null || createdMs > asOfMs) { review("missing or invalid creation date"); continue; }
    if (createdMs >= youngCutoff) { exclusions.protectedYoungProfile++; continue; }
    const lastClickMs = parseDateMs(click(rec));
    const lastOpenMs = ignoreOpens ? null : parseDateMs(open(rec));
    const dates = ignoreOpens ? [lastClickMs] : [lastClickMs, lastOpenMs];
    if (dates.some(ms => ms === null || ms > asOfMs || ms < createdMs)) {
      review("missing or invalid engagement history"); continue;
    }
    if (dates.some(ms => ms >= inactiveCutoff)) { exclusions.protectedRecentEngagement++; continue; }
    if ((suppressed !== false && billable !== true) || (suppression(rec) !== undefined && suppressed === null) ||
        (active(rec) !== undefined && billable === null) || (consent(rec) !== undefined && consentValue !== "subscribed")) {
      review("unconfirmed active status"); continue;
    }
    const hasTagEvidence = tags.some(tag => /[\p{L}\p{N}]/u.test(tag) &&
      !["n/a", "na", "none", "unknown", "null", "undefined"].includes(tag));
    if (vip.includes(null) || (!vip.length && !hasTagEvidence)) { review("unconfirmed VIP status"); continue; }
    // A Shopify orders file is an additional exclusion list. Absence from a partial export
    // cannot establish that a profile has never purchased.
    const count = orders(rec);
    if ((count && !/^\d+$/.test(count)) || (order(rec) && lastOrder === null) ||
        (lastOrder === null && !/^0+$/.test(count ?? "")) ||
        (lastOrder !== null && (lastOrder < createdMs || /^0+$/.test(count ?? "")))) {
      review("missing or invalid purchase history"); continue;
    }

    exclusions.eligibleCandidates++;
    candidates.push({
      Email: email,
      Reason: ignoreOpens ? "Review stale clicks (all opens ignored)" : "Review stale clicks and opens",
      LastClick: new Date(lastClickMs).toISOString().slice(0, 10),
      LastOpen: ignoreOpens ? "" : new Date(lastOpenMs).toISOString().slice(0, 10),
      ProfileCreated: new Date(createdMs).toISOString().slice(0, 10)
    });
  }

  const analysis = analyzeTierGap({
    ...billing,
    activeProfiles: activeProfiles ?? exclusions.activeProfiles,
    activeCountSource: activeProfiles == null ? "csv_estimate" : activeCountSource,
    sample: sample || profilesCsvText === SAMPLE_PROFILES_CSV,
    candidateSuppressCount: exclusions.eligibleCandidates
  });
  return { asOfIso, options: { inactiveDays, purchaserWindowDays, minAgeDays, ignoreOpens, vipTags: normalizedVip }, exclusions, analysis, candidates };
}

export function formatEvidence(value, source, formatter) {
  if (value === null) return "Unknown";
  const label = source === "table" ? "reference table" : source === "entered" ? "entered" : "unknown source";
  return `${formatter(value)} (${label}, unverified)`;
}

export function buildRenewalWorksheetMarkdown(analysis, context = {}) {
  const a = checkedAnalysis(analysis);
  const n = formatCount, usd = formatUsd, m = a.renewalMilestones;
  const sendCheck = a.withinPlanSendLimit === false ? "Over limit"
    : a.verdict === "FORECAST_CONFLICT" ? "Inconsistent forecast"
    : a.canReachTarget === true ? "Within limit" : "Unverified";
  const source = context.sourceLabel || "Local CSV + CLI analysis (zero data uploaded)";
  const lines = [
    "# ProfileTrim · Finance + Ops Renewal Worksheet", "",
    `Input source: ${source}. Amounts in USD. Verify both quotes in Billing.`, "",
    ...(a.sample ? ["**The CSV is synthetic. Other entries may be private. Do not use this sample for a billing decision.**", ""] : []),
    "| Billing check | Current | Target |", "| --- | ---: | ---: |",
    `| Profile cap | ${formatEvidence(a.currentCap, a.currentCapSource, n)} | ${formatEvidence(a.targetCap, a.targetCapSource, n)} |`,
    `| Monthly fee | ${formatEvidence(a.currentMonthlyFee, a.currentFeeSource, usd)} | ${formatEvidence(a.targetMonthlyFee, a.targetFeeSource, usd)} |`, "",
    `**${n(a.activeProfiles)} active profiles${a.activeCountSource === "provided" ? "" : " (file estimate)"}. ${n(a.profilesToDrop)} profiles to trim by count alone. Manual review required.**`,
    a.canReachTarget !== true ? "Fee reduction unverified. Check both rates, the candidate count and send allowance." :
      `Potential gross fee drop: ${usd(a.monthlyDropUsd)}/mo (${usd(a.annualizedDropUsd)}/yr at the same rate).`,
    `Planned monthly sends: ${a.plannedMonthlySends === null ? "Unknown" : n(a.plannedMonthlySends)}. Already used: ${a.usedMonthlySends == null ? "Unknown" : n(a.usedMonthlySends)}. Target limit: ${formatEvidence(a.sendLimit, a.sendLimitSource, n)}. ${sendCheck}.`,
    `Eligible candidates after exclusions: ${a.candidateSuppressCount === null ? "To be reviewed" : n(a.candidateSuppressCount)}.`,
    decision(a), "This is a planning estimate. Confirm actual profile counts, exclusions, rates and send limits before making changes.", ""
  ];
  if (context.exclusions) {
    const ex = context.exclusions;
    lines.push(
      "## Local Exclusion Audit Summary", "", "| Category | Count |", "| --- | ---: |",
      `| Total rows scanned | ${n(ex.totalRows)} |`,
      `| Suppressed or inactive | ${n(ex.alreadySuppressed)} |`,
      `| Estimated active profiles in this file | ${n(ex.activeProfiles)} |`,
      `| Protected: Recent purchasers | ${n(ex.protectedPurchasers)} |`,
      `| Protected: VIP / tag match | ${n(ex.protectedVip)} |`,
      `| Protected: Recent engagement | ${n(ex.protectedRecentEngagement)} |`,
      `| Protected: Young onboarding profile | ${n(ex.protectedYoungProfile)} |`,
      `| Incomplete or duplicate records held for review | ${n(ex.needsReview)} |`,
      `| **Candidates for manual review** | **${n(ex.eligibleCandidates)}** |`, ""
    );
  }
  lines.push(
    "## Ops · Exclusion review", "",
    "- [ ] Protect recent Shopify purchasers.", "- [ ] Protect VIP, wholesale, and internal staff tags.",
    "- [ ] Protect recent clickers. The --ignore-opens option ignores every open, including human opens.",
    "- [ ] Protect young profiles still inside welcome/onboarding flows.",
    "- [ ] Confirm eligible candidate count meets or exceeds the profile gap.", "",
    "## Finance + Ops · Renewal schedule (UTC)", "",
    `Renewal: ${a.renewalDateIso ?? "Pass --renewal-date YYYY-MM-DD"}`, "",
    `- [ ] T-7 Preview · ${m?.previewIso ?? "Unscheduled"} · Ops reviews exclusions and projected monthly sends.`,
    `- [ ] T-5 Approval · ${m?.approvalIso ?? "Unscheduled"} · Finance confirms both fees. Ops confirms exclusions before any change.`,
    `- [ ] T-48h Final Check · ${m?.finalCheckIso ?? "Unscheduled"} · Both owners verify the refreshed active profile count in Billing.`, "",
    "Large suppressions can take up to 72 hours to reflect in Klaviyo billing counts. Leave buffer time between approval and the final check.",
    "- [ ] Verify Auto-Downgrade in Klaviyo Billing (or select the lower plan manually before renewal).",
    "- [ ] Finance reconciles the next invoice.", "", "---",
    "Generated offline by `@quicksilverlab/profiletrim-cli` · Interactive browser calculator & renewal guard: https://profiletrim.com"
  );
  return lines.join("\n") + "\n";
}
