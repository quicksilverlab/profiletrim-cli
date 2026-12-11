// @quicksilverlab/profiletrim-cli — 100% local, zero-dependency Klaviyo billing & suppression engine.
// Zero network imports. Zero telemetry. Published USD starting rates: https://www.klaviyo.com/pricing (2026-12-09).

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
  "Email,Profile Created On,Last Open,Last Click,Email Suppression,Tags",
  "active.buyer@example.com,2025-04-12,2025-05-01,,false,",
  'vip.member@example.com,2024-09-01,2024-10-01,,false,"VIP, Early Access"',
  "new.signup@example.com,2026-12-01,,,false,",
  "recent.clicker@example.com,2025-01-10,2026-11-18,2026-11-18,false,",
  "apple.mpp.ghost@example.com,2024-06-15,2026-11-25,,false,",
  "truly.dormant.1@example.com,2024-03-10,2025-01-12,,false,",
  "truly.dormant.2@example.com,2024-08-22,,,false,",
  "already.suppressed@example.com,2024-01-05,,,UNSUBSCRIBED,"
].join("\n") + "\n";

export const SAMPLE_ORDERS_CSV = [
  "Name,Email,Financial Status,Paid at,Total",
  "#1041,active.buyer@example.com,paid,2026-11-10T14:22:00Z,148.00",
  "#1042,truly.dormant.2@example.com,refunded,2026-11-12T09:10:00Z,64.00",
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

export function analyzeTierGap({
  activeProfiles, currentMonthlyFee, targetCap, targetMonthlyFee,
  plannedMonthlySends, candidateSuppressCount, renewalDateIso, currentPlanCap
}) {
  const active = optionalNumber(activeProfiles, "active profile count");
  if (active === null) throw new RangeError("Enter your active profile count.");
  const observedCap = optionalNumber(currentPlanCap, "current plan cap");
  const currentCap = observedCap ?? ALL_TIERS.find(([cap]) => active <= cap)?.[0] ?? null;
  const currentRate = ALL_TIERS.find(([cap]) => cap === currentCap)?.[1];
  const next = ALL_TIERS.filter(([cap]) => cap < (currentCap ?? Infinity)).at(-1);
  const target = optionalNumber(targetCap, "target cap") ?? next?.[0] ?? 250;
  if (target === 0 || (currentCap !== null && target > currentCap)) {
    throw new RangeError("Choose a positive target cap at or below your current tier.");
  }
  const targetRate = ALL_TIERS.find(([cap]) => cap === target)?.[1];
  const current = optionalNumber(currentMonthlyFee, "current monthly fee", true) ?? currentRate;
  const fee = optionalNumber(targetMonthlyFee, "target monthly fee", true) ?? targetRate;
  if (current == null) throw new RangeError("Enter your contracted current monthly fee (--current-fee).");
  if (fee == null) throw new RangeError("Enter the monthly fee for your custom target (--target-fee).");
  const planned = optionalNumber(plannedMonthlySends, "planned monthly send count");
  const candidates = optionalNumber(candidateSuppressCount, "eligible candidate count");
  const gap = Math.max(0, active - target);
  const cents = Math.max(0, Math.round(current * 100) - Math.round(fee * 100));
  const sendLimit = target === 250 && fee === 0 ? 500 : target * 10;
  const safe = planned === null ? null : planned <= sendLimit;
  let verdict = "DROP_NOW";
  if (currentCap === 250 && current === 0 && gap === 0) verdict = "ALREADY_AT_FLOOR";
  else if (safe === false) verdict = "SEND_CAPPED";
  else if (cents <= 1900 || gap === 0) verdict = "DIY_BETTER";
  return {
    activeProfiles: active, currentCap, currentMonthlyFee: current, targetCap: target, targetMonthlyFee: fee,
    profilesToDrop: gap, monthlyDropUsd: cents / 100, annualizedDropUsd: (cents * 12) / 100,
    plannedMonthlySends: planned, sendLimit, sendCapSafe: planned === null ? null : planned <= target * 10,
    withinPlanSendLimit: safe, candidateSuppressCount: candidates,
    canReachTarget: candidates === null ? null : candidates >= gap,
    renewalDateIso: renewalDateIso || null, renewalMilestones: milestones(renewalDateIso), verdict
  };
}

export function decisionText(a) {
  if (a.withinPlanSendLimit === false) {
    const excess = a.plannedMonthlySends - a.sendLimit;
    return `Send-capped: ${formatCount(excess)} ${excess === 1 ? "send" : "sends"} over the target monthly limit (${formatCount(a.sendLimit)}).`;
  }
  if (a.verdict === "ALREADY_AT_FLOOR") return "Already on the free tier (250 profiles / 500 sends). Stay put.";
  if (!a.profilesToDrop) return "Your active count already fits the target tier. Review your plan in Klaviyo Billing.";
  if (a.verdict === "DIY_BETTER") return "Keep it DIY: gross monthly fee drop is $19/mo or less.";
  if (a.canReachTarget === false) return "Eligible candidates after safety exclusions fall short of the target tier.";
  if (a.withinPlanSendLimit === null) return "Pass --sends <n> to verify monthly send headroom on the target tier.";
  return `${formatCount(a.sendLimit - a.plannedMonthlySends)} sends of monthly headroom on the target tier.`;
}

export function parseCsv(text) {
  const input = String(text || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [], field = "", inQuotes = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\r") { if (input[i + 1] === "\n") i++; row.push(field); rows.push(row); row = []; field = ""; }
    else if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else field += ch;
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  if (!rows.length) return { headers: [], records: [] };
  const headers = rows[0].map((h) => h.trim());
  const records = [];
  for (let r = 1; r < rows.length; r++) {
    const cols = rows[r];
    if (cols.length === 1 && cols[0].trim() === "") continue;
    const obj = {};
    for (let c = 0; c < headers.length; c++) obj[headers[c]] = (cols[c] ?? "").trim();
    records.push(obj);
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
const buildKeyMap = (headers) => new Map(headers.map((h) => [normKey(h), h]));
function pickField(record, keyMap, candidates) {
  for (const c of candidates) {
    const k = keyMap.get(c);
    if (k !== undefined && record[k] !== undefined && record[k] !== "") return record[k];
  }
  return "";
}
function parseDateMs(raw) {
  if (!raw) return null;
  const t = String(raw).trim();
  if (!t || t === "-" || t.toLowerCase() === "never") return null;
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? ms : null;
}
function isTruthySuppressed(raw) {
  if (!raw) return false;
  const v = String(raw).trim().toLowerCase();
  return !["", "false", "0", "no", "none", "active", "subscribed"].includes(v);
}

export function parseShopifyPurchasers(ordersCsvText, { asOfMs, purchaserWindowDays = 90 } = {}) {
  const purchasers = new Map();
  if (!ordersCsvText) return purchasers;
  const { headers, records } = parseCsv(ordersCsvText);
  const keyMap = buildKeyMap(headers);
  const cutoffMs = asOfMs - purchaserWindowDays * 86400000;
  for (const rec of records) {
    const email = pickField(rec, keyMap, ["email", "customeremail"]).toLowerCase();
    if (!email || !email.includes("@")) continue;
    const finStatus = pickField(rec, keyMap, ["financialstatus", "paymentstatus"]).toLowerCase();
    if (finStatus && ["voided", "refunded", "cancelled", "canceled"].includes(finStatus)) continue;
    const paidAt = parseDateMs(pickField(rec, keyMap, ["paidat", "createdat", "orderdate", "processedat"]));
    if (paidAt !== null && paidAt < cutoffMs) continue;
    purchasers.set(email, Math.max(purchasers.get(email) ?? 0, paidAt ?? asOfMs));
  }
  return purchasers;
}

export function auditProfilesCsv(
  profilesCsvText,
  {
    ordersCsvText = "", asOfIso = new Date().toISOString().slice(0, 10),
    inactiveDays = 180, purchaserWindowDays = 90, minAgeDays = 30, ignoreOpens = false,
    vipTags = ["vip", "wholesale", "staff", "employee", "ambassador"],
    currentMonthlyFee = null, targetCap = null, targetMonthlyFee = null,
    plannedMonthlySends = null, renewalDateIso = null, currentPlanCap = null
  } = {}
) {
  const asOfMs = Date.parse(`${asOfIso}T23:59:59Z`);
  if (!Number.isFinite(asOfMs)) throw new RangeError("Invalid --as-of date (use YYYY-MM-DD).");
  const { headers, records } = parseCsv(profilesCsvText);
  const keyMap = buildKeyMap(headers);
  const purchasers = parseShopifyPurchasers(ordersCsvText, { asOfMs, purchaserWindowDays });
  const inactiveCutoffMs = asOfMs - inactiveDays * 86400000;
  const youngCutoffMs = asOfMs - minAgeDays * 86400000;
  const normalizedVip = vipTags.map((t) => t.trim().toLowerCase()).filter(Boolean);
  const seenEmails = new Set();
  const exclusions = {
    totalRows: 0, duplicateOrInvalidRows: 0, alreadySuppressed: 0, activeProfiles: 0,
    protectedPurchasers: 0, protectedVip: 0, protectedRecentEngagement: 0,
    protectedYoungProfile: 0, eligibleCandidates: 0
  };
  const candidates = [];

  for (const rec of records) {
    exclusions.totalRows++;
    const email = pickField(rec, keyMap, ["email", "emailaddress", "profileemail"]).toLowerCase();
    if (!email || !email.includes("@") || seenEmails.has(email)) { exclusions.duplicateOrInvalidRows++; continue; }
    seenEmails.add(email);
    const hasSuppCol = ["emailsuppression", "suppressionreason", "suppressed", "issuppressed"].some((k) => keyMap.has(k));
    if (hasSuppCol && isTruthySuppressed(pickField(rec, keyMap, ["emailsuppression", "suppressionreason", "suppressed", "issuppressed"]))) {
      exclusions.alreadySuppressed++; continue;
    }
    exclusions.activeProfiles++;
    if (purchasers.has(email)) { exclusions.protectedPurchasers++; continue; }
    const tagsRaw = pickField(rec, keyMap, ["tags", "customertags", "klaviyotags", "segment", "vip"]).toLowerCase();
    if (normalizedVip.length && tagsRaw && normalizedVip.some((t) => tagsRaw.includes(t))) { exclusions.protectedVip++; continue; }
    const createdMs = parseDateMs(pickField(rec, keyMap, ["profilecreatedon", "created", "createdat", "dateadded", "firstactive"]));
    if (createdMs !== null && createdMs >= youngCutoffMs) { exclusions.protectedYoungProfile++; continue; }
    const lastOrderMs = parseDateMs(pickField(rec, keyMap, ["lastorderdate", "lastplacedorder", "placedorder"]));
    if (lastOrderMs !== null && lastOrderMs >= asOfMs - purchaserWindowDays * 86400000) { exclusions.protectedPurchasers++; continue; }
    const lastClickMs = parseDateMs(pickField(rec, keyMap, ["lastclick", "lastemailclick", "lastclicked"]));
    const lastOpenMs = ignoreOpens ? null : parseDateMs(pickField(rec, keyMap, ["lastopen", "lastemailopen", "lastopened"]));
    const latestMs = [lastClickMs, lastOpenMs].filter((v) => v !== null).sort((a, b) => b - a)[0] ?? null;
    if (latestMs !== null && latestMs >= inactiveCutoffMs) { exclusions.protectedRecentEngagement++; continue; }

    exclusions.eligibleCandidates++;
    candidates.push({
      Email: email,
      Reason: ignoreOpens ? `No click >=${inactiveDays}d (Apple MPP opens ignored)` : `No open/click >=${inactiveDays}d`,
      LastClick: lastClickMs ? new Date(lastClickMs).toISOString().slice(0, 10) : "",
      LastOpen: lastOpenMs ? new Date(lastOpenMs).toISOString().slice(0, 10) : "",
      ProfileCreated: createdMs ? new Date(createdMs).toISOString().slice(0, 10) : ""
    });
  }

  const analysis = analyzeTierGap({
    activeProfiles: exclusions.activeProfiles, currentMonthlyFee, targetCap, targetMonthlyFee,
    plannedMonthlySends, candidateSuppressCount: exclusions.eligibleCandidates, renewalDateIso, currentPlanCap
  });
  return { asOfIso, options: { inactiveDays, purchaserWindowDays, minAgeDays, ignoreOpens, vipTags: normalizedVip }, exclusions, analysis, candidates };
}

export function buildRenewalWorksheetMarkdown(a, context = {}) {
  const n = formatCount, usd = formatUsd, m = a.renewalMilestones;
  const sendCheck = a.withinPlanSendLimit === null ? "Pending forecast" : a.withinPlanSendLimit ? "Within limit" : "Over limit";
  const source = context.sourceLabel || "Local CSV + CLI analysis (zero data uploaded)";
  const lines = [
    "# ProfileTrim · Finance + Ops Renewal Worksheet", "",
    `Input source: ${source}. Amounts in USD.`, "",
    "| Billing check | Current | Target |", "| --- | ---: | ---: |",
    `| Profile cap | ${a.currentCap === null ? "Contracted" : n(a.currentCap)} | ${n(a.targetCap)} |`,
    `| Monthly fee | ${usd(a.currentMonthlyFee)} | ${usd(a.targetMonthlyFee)} |`, "",
    `**${n(a.activeProfiles)} active profiles. ${n(a.profilesToDrop)} profiles to trim to reach the target.**`,
    `Potential gross fee drop: ${usd(a.monthlyDropUsd)}/mo (${usd(a.annualizedDropUsd)}/yr at the same rate).`,
    `Planned monthly sends: ${a.plannedMonthlySends === null ? "Unknown" : n(a.plannedMonthlySends)}. Target limit: ${n(a.sendLimit)}. ${sendCheck}.`,
    `Eligible candidates after exclusions: ${a.candidateSuppressCount === null ? "To be reviewed" : n(a.candidateSuppressCount)}.`,
    decisionText(a), ""
  ];
  if (context.exclusions) {
    const ex = context.exclusions;
    lines.push(
      "## Local Exclusion Audit Summary", "", "| Category | Count |", "| --- | ---: |",
      `| Total rows scanned | ${n(ex.totalRows)} |`,
      `| Already suppressed in Klaviyo | ${n(ex.alreadySuppressed)} |`,
      `| Active billable profiles | ${n(ex.activeProfiles)} |`,
      `| Protected: Shopify purchasers | ${n(ex.protectedPurchasers)} |`,
      `| Protected: VIP / tag match | ${n(ex.protectedVip)} |`,
      `| Protected: Recent engagement | ${n(ex.protectedRecentEngagement)} |`,
      `| Protected: Young onboarding profile | ${n(ex.protectedYoungProfile)} |`,
      `| **Eligible suppression candidates** | **${n(ex.eligibleCandidates)}** |`, ""
    );
  }
  lines.push(
    "## Ops · Exclusion review", "",
    "- [ ] Protect recent Shopify purchasers.", "- [ ] Protect VIP, wholesale, and internal staff tags.",
    "- [ ] Protect recent clickers (ignore Apple MPP machine opens if `--ignore-opens` was enabled).",
    "- [ ] Protect young profiles still inside welcome/onboarding flows.",
    "- [ ] Confirm eligible candidate count meets or exceeds the profile gap.", "",
    "## Finance + Ops · Renewal schedule (UTC)", "",
    `Renewal: ${a.renewalDateIso ?? "Pass --renewal-date YYYY-MM-DD"}`, "",
    `- [ ] T-7 Preview · ${m?.previewIso ?? "Unscheduled"} · Ops reviews exclusions and projected monthly sends.`,
    `- [ ] T-5 Approval · ${m?.approvalIso ?? "Unscheduled"} · Finance confirms both fees. Ops applies approved bulk suppression.`,
    `- [ ] T-48h Final Check · ${m?.finalCheckIso ?? "Unscheduled"} · Both owners verify the refreshed active profile count in Billing.`, "",
    "Large suppressions can take up to 72 hours to reflect in Klaviyo billing counts. Leave buffer time between approval and the final check.",
    "- [ ] Verify Auto-Downgrade in Klaviyo Billing (or select the lower plan manually before renewal).",
    "- [ ] Finance reconciles the next invoice.", "", "---",
    "Generated offline by `@quicksilverlab/profiletrim-cli` · Interactive browser calculator & renewal guard: https://profiletrim.com"
  );
  return lines.join("\n") + "\n";
}
