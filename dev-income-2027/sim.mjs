#!/usr/bin/env node
/**
 * dev-income-2027: Deterministic 12-month & 24-month unit-economics simulator
 * for 6 developer side-income paths in 2027.
 *
 * Zero dependencies. Runs on Node 18+.
 * Verified against Dec 2026 published fee schedules (Polar.sh, Stripe,
 * Gumroad, Apple App Store Small Business, Google Play, GitHub Sponsors).
 *
 * Usage:
 *   node sim.mjs
 *   node sim.mjs --hours 12 --tax 0.30 --intl 0.50
 *   node sim.mjs --json
 */

const args = process.argv.slice(2);
function getFlag(name, fallback) {
  const idx = args.indexOf(`--${name}`);
  if (idx === -1 || idx + 1 >= args.length) return fallback;
  const val = Number(args[idx + 1]);
  return Number.isFinite(val) ? val : fallback;
}
const asJson = args.includes('--json');

const HOURS_PER_WEEK = getFlag('hours', 10);
const TAX_RATE = getFlag('tax', 0.25);
const INTL_SHARE = getFlag('intl', 0.40);
const YEAR_HOURS = HOURS_PER_WEEK * 52;
const MONTH_HOURS = YEAR_HOURS / 12;

// --- Verified Dec 2026 Payment & Platform Fee Models ---

function stripeStandardFee(gross, txCount, intlShare = INTL_SHARE) {
  if (gross <= 0 || txCount <= 0) return 0;
  return gross * (0.029 + 0.015 * intlShare) + txCount * 0.30;
}

function stripeManagedFee(gross, txCount, intlShare = INTL_SHARE) {
  // ~6.4% + $0.30 domestic MoR; +1.5% intl surcharge; ~37 supported countries only
  if (gross <= 0 || txCount <= 0) return 0;
  return gross * (0.064 + 0.015 * intlShare) + txCount * 0.30;
}

function polarStarterFee(gross, txCount, intlShare = INTL_SHARE) {
  if (gross <= 0 || txCount <= 0) return 0;
  const txFee = gross * (0.05 + 0.015 * intlShare) + txCount * 0.50;
  const payout = 2.0 + (gross - txFee) * 0.0025 + 0.25; // Stripe Connect payout pass-through
  return txFee + payout;
}

function polarProFee(gross, txCount, intlShare = INTL_SHARE) {
  if (gross <= 0 || txCount <= 0) return 20.0;
  const txFee = 20.0 + gross * (0.038 + 0.015 * intlShare) + txCount * 0.40;
  const payout = 2.0 + Math.max(0, gross - txFee) * 0.0025 + 0.25;
  return txFee + payout;
}

function polarOptimalFee(gross, txCount, intlShare = INTL_SHARE) {
  if (gross <= 0 || txCount <= 0) return 0;
  return Math.min(
    polarStarterFee(gross, txCount, intlShare),
    polarProFee(gross, txCount, intlShare)
  );
}

function gumroadDirectFee(gross, txCount, intlShare = INTL_SHARE) {
  // Official Gumroad Direct: 10% + $0.50 platform fee PLUS 2.9% + $0.30 card processing (+1.5% intl)
  if (gross <= 0 || txCount <= 0) return 0;
  return gross * (0.10 + 0.029 + 0.015 * intlShare) + txCount * (0.50 + 0.30);
}

function appStoreFee(gross, rate = 0.15) {
  return gross > 0 ? gross * rate : 0;
}

// --- 24-Month Stream Simulators ---

function runStream(name, rail, simulateMonth) {
  let y1 = { gross: 0, fees: 0, cogs: 0, fixed: 0, preTax: 0, afterTax: 0, endMrr: 0 };
  let y2 = { gross: 0, fees: 0, cogs: 0, fixed: 0, preTax: 0, afterTax: 0, endMrr: 0 };
  let cumPreTax = 0;
  let breakEvenMonth = null;
  let state = {};

  for (let m = 1; m <= 24; m++) {
    const res = simulateMonth(m, state);
    state = res.state ?? state;
    const preTax = res.gross - res.fees - res.cogs - res.fixed;
    cumPreTax += preTax;
    if (breakEvenMonth === null && cumPreTax > 0 && res.gross > 0) {
      breakEvenMonth = m;
    }
    const bucket = m <= 12 ? y1 : y2;
    bucket.gross += res.gross;
    bucket.fees += res.fees;
    bucket.cogs += res.cogs;
    bucket.fixed += res.fixed;
    bucket.preTax += preTax;
    bucket.endMrr = res.mrr ?? res.gross;
  }

  y1.afterTax = y1.preTax > 0 ? y1.preTax * (1 - TAX_RATE) : y1.preTax;
  y2.afterTax = y2.preTax > 0 ? y2.preTax * (1 - TAX_RATE) : y2.preTax;

  return {
    name,
    rail,
    breakEvenMonth,
    y1: {
      ...roundObj(y1),
      feePct: y1.gross > 0 ? round1((y1.fees / y1.gross) * 100) : 0,
      marginPct: y1.gross > 0 ? round1((y1.preTax / y1.gross) * 100) : 0,
      preTaxPerHr: round2(y1.preTax / YEAR_HOURS),
      afterTaxPerHr: round2(y1.afterTax / YEAR_HOURS),
    },
    y2: {
      ...roundObj(y2),
      feePct: y2.gross > 0 ? round1((y2.fees / y2.gross) * 100) : 0,
      marginPct: y2.gross > 0 ? round1((y2.preTax / y2.gross) * 100) : 0,
      preTaxPerHr: round2(y2.preTax / YEAR_HOURS),
      afterTaxPerHr: round2(y2.afterTax / YEAR_HOURS),
    },
  };
}

function round1(n) { return Math.round(n * 10) / 10; }
function round2(n) { return Math.round(n * 100) / 100; }
function roundObj(o) {
  const out = {};
  for (const [k, v] of Object.entries(o)) out[k] = round2(v);
  return out;
}

const streams = [
  // 1. Productized Technical Sprint (MCP / AI Audit or Migration Fix)
  runStream(
    'Productized Tech Sprint ($2,500 fixed)',
    'Stripe Standard invoice',
    (m) => {
      // M1-M2 setup/outreach, M3-M6 1 sprint every 2 mos (M4,M6), M7-M24 1 sprint/mo (fits ~35h inside 43.3h/mo)
      let sprints = 0;
      if (m === 4 || m === 6) sprints = 1;
      else if (m >= 7) sprints = 1;
      const gross = sprints * 2500;
      const fees = stripeStandardFee(gross, sprints);
      return { gross, fees, cogs: 0, fixed: 40, mrr: gross };
    }
  ),

  // 2. B2B Vertical Micro-SaaS ($49/mo hybrid metered with hard AI credit cap)
  runStream(
    'B2B Metered Micro-SaaS ($49/mo capped)',
    'Polar.sh (auto Starter->Pro)',
    (m, st) => {
      let active = st.active ?? 0;
      if (m >= 4) {
        active = active * (1 - 0.06) + 4; // +4 B2B customers/mo, 6% monthly churn
      }
      const paying = Math.round(active);
      const gross = paying * 49;
      const fees = polarOptimalFee(gross, paying);
      const cogs = paying * 3.50; // capped LLM/API budget per seat
      return { gross, fees, cogs, fixed: 35, mrr: gross, state: { active } };
    }
  ),

  // 3. Flat-Price AI Wrapper Micro-SaaS ($19/mo unlimited)
  runStream(
    'Flat-Price AI Wrapper ($19/mo unlimited)',
    'Polar.sh (auto Starter->Pro)',
    (m, st) => {
      let active = st.active ?? 0;
      if (m >= 3) {
        active = active * (1 - 0.14) + 12; // faster consumer growth, 14% monthly churn
      }
      const paying = Math.round(active);
      const gross = paying * 19;
      const fees = polarOptimalFee(gross, paying);
      // 85% normal users @ $1.80/mo + 15% power users @ $28.00/mo = $5.73 blended COGS
      const cogs = paying * (0.85 * 1.80 + 0.15 * 28.00);
      return { gross, fees, cogs, fixed: 45, mrr: gross, state: { active } };
    }
  ),

  // 4. Paid Dev Kit / Boilerplate ($39 one-time on Gumroad)
  runStream(
    'Paid Dev Kit / Boilerplate ($39 once)',
    'Gumroad Direct (10%+$0.50+card)',
    (m) => {
      let sales = 0;
      if (m === 3) sales = 35;       // launch spike
      else if (m >= 4 && m <= 12) sales = 10;
      else if (m >= 13) sales = 8;   // Year 2 decay without a second launch
      const gross = sales * 39;
      const fees = gumroadDirectFee(gross, sales);
      return { gross, fees, cogs: 0, fixed: 15, mrr: gross };
    }
  ),

  // 5. Mobile Utility App ($4.99/mo subscription, 15% Small Business tier)
  runStream(
    'Mobile Utility App ($4.99/mo, 15% tier)',
    'App Store / Play 15% Small Biz',
    (m, st) => {
      let active = st.active ?? 0;
      if (m >= 4) {
        active = active * (1 - 0.16) + 22; // +22 subs/mo, 16% monthly mobile churn
      }
      const paying = Math.round(active);
      const gross = paying * 4.99;
      const fees = appStoreFee(gross, 0.15);
      // $99/yr Apple Dev + $25 Google Play (Y1) + $25/mo backend
      const fixed = 25 + (m === 1 ? 124 : m === 13 ? 99 : 0);
      return { gross, fees, cogs: 0, fixed, mrr: gross, state: { active } };
    }
  ),

  // 6. Open-Source Tool + GitHub Sponsors & Tech Writing
  runStream(
    'Open-Source + GitHub Sponsors + Writing',
    'GitHub Sponsors (0% pers / 6% org)',
    (m) => {
      const personalSponsors = m < 4 ? 0 : Math.min(26, Math.floor((m - 3) * 1.5) + 1);
      const orgSponsors = m < 9 ? 0 : m < 16 ? 1 : 2;
      const writing = m < 4 ? 0 : m < 9 ? 25 : m < 16 ? 60 : 120;
      const personalGross = personalSponsors * 10;
      const orgGross = orgSponsors * 50;
      const gross = personalGross + orgGross + writing;
      const fees = orgGross * 0.06; // 0% on personal sponsors, 6% on org card sponsors
      return { gross, fees, cogs: 0, fixed: 15, mrr: gross };
    }
  ),
];

// --- Part 2: Flat-$19 AI Wrapper Power-User Margin Cliff ---
const price = 19.0;
const unitFee = price * (0.05 + 0.015 * INTL_SHARE) + 0.50; // Polar Starter single-sub fee
const normalCost = 1.80;
const powerCost = 28.00;
const breakEvenPowerPct = round1(((price - unitFee - normalCost) / (powerCost - normalCost)) * 100);

const powerUserSweep = [0, 10, 15, 25, 40, 55, 65].map((pct) => {
  const p = pct / 100;
  const blendedCogs = (1 - p) * normalCost + p * powerCost;
  const unitNet = price - unitFee - blendedCogs;
  return {
    powerUserPct: pct,
    blendedApiCost: round2(blendedCogs),
    platformFee: round2(unitFee),
    unitNetMargin: round2(unitNet),
    monthlyProfitAt100Users: round2(unitNet * 100 - 45),
  };
});

// --- Part 3: 2027 Payment Rail & MoR Fee Comparison (Post-Lemon Squeezy Mar 31, 2027) ---
const railComparison = [500, 2000, 5000].map((monthlyGross) => {
  const avgOrder = 29;
  const tx = Math.round(monthlyGross / avgOrder);
  const rails = {
    stripeStandardNoMoR: round2(stripeStandardFee(monthlyGross, tx) * 12),
    polarStarterMoR: round2(polarStarterFee(monthlyGross, tx) * 12),
    polarProMoR: round2(polarProFee(monthlyGross, tx) * 12),
    stripeManagedMoR: round2(stripeManagedFee(monthlyGross, tx) * 12),
    gumroadDirectMoR: round2(gumroadDirectFee(monthlyGross, tx) * 12),
    appStore15Pct: round2(appStoreFee(monthlyGross, 0.15) * 12),
    appStore30PctUnenrolled: round2(appStoreFee(monthlyGross, 0.30) * 12),
  };
  return {
    monthlyGross,
    annualGross: monthlyGross * 12,
    txPerMonth: tx,
    annualFees: rails,
    polarProVsGumroadAnnualSavings: round2(rails.gumroadDirectMoR - Math.min(rails.polarStarterMoR, rails.polarProMoR)),
    appStoreOptInAnnualSavings: round2(rails.appStore30PctUnenrolled - rails.appStore15Pct),
  };
});

// --- Part 4: Hybrid Strategy (Sprints in Y1 + B2B Metered SaaS Ramp) ---
// 6 hrs/wk sprint (every 2 months in Y1 = 5 sprints) + 4 hrs/wk building B2B SaaS (launches M6, +3/mo)
const hybrid = runStream(
  'Hybrid: Sprints (cash) + B2B SaaS (equity)',
  'Stripe Invoice + Polar.sh',
  (m, st) => {
    const sprintMonths = new Set([3, 5, 7, 9, 11, 14, 17, 20, 23]);
    const sprints = sprintMonths.has(m) ? 1 : 0;
    const sprintGross = sprints * 2500;
    const sprintFees = stripeStandardFee(sprintGross, sprints);

    let active = st.active ?? 0;
    if (m >= 6) {
      active = active * (1 - 0.06) + 3;
    }
    const paying = Math.round(active);
    const saasGross = paying * 49;
    const saasFees = polarOptimalFee(saasGross, paying);
    const saasCogs = paying * 3.50;

    return {
      gross: sprintGross + saasGross,
      fees: sprintFees + saasFees,
      cogs: saasCogs,
      fixed: 55,
      mrr: saasGross,
      state: { active },
    };
  }
);

const output = {
  meta: {
    nodeVersion: process.version,
    platform: process.platform,
    hoursPerWeek: HOURS_PER_WEEK,
    yearHours: YEAR_HOURS,
    monthHours: round2(MONTH_HOURS),
    taxReserveRate: TAX_RATE,
    intlCardShare: INTL_SHARE,
  },
  streams,
  hybrid,
  aiWrapperMarginCliff: {
    price,
    unitFee: round2(unitFee),
    normalCost,
    powerCost,
    breakEvenPowerPct,
    sweep: powerUserSweep,
  },
  railComparison,
};

if (asJson) {
  console.log(JSON.stringify(output, null, 2));
  process.exit(0);
}

console.log(`=== 2027 Developer Side-Income Simulator (${HOURS_PER_WEEK} hrs/wk = ${YEAR_HOURS} hrs/yr, ${Math.round(TAX_RATE * 100)}% tax reserve, ${Math.round(INTL_SHARE * 100)}% non-US cards) ===\n`);

console.log(`--- PART 1: YEAR 1 vs YEAR 2 (${YEAR_HOURS} hrs/year each) ---`);
for (const s of [...streams, hybrid]) {
  console.log(
    `${s.name.padEnd(43)} | Y1 Gross $${String(s.y1.gross).padStart(8)} | Fees $${String(s.y1.fees).padStart(7)} (${String(s.y1.feePct).padStart(4)}%) | COGS $${String(s.y1.cogs).padStart(7)} | Y1 Net $${String(s.y1.afterTax).padStart(8)} ($${String(s.y1.afterTaxPerHr).padStart(5)}/hr) | Y2 Net $${String(s.y2.afterTax).padStart(8)} ($${String(s.y2.afterTaxPerHr).padStart(5)}/hr) | M24 MRR $${String(s.y2.endMrr).padStart(7)} | BE M${s.breakEvenMonth ?? '-'}`
  );
}

console.log(`\n--- PART 2: FLAT $19/MO AI WRAPPER MARGIN CLIFF (break-even at ${breakEvenPowerPct}% power users) ---`);
for (const r of powerUserSweep) {
  console.log(
    `Power users ${String(r.powerUserPct).padStart(2)}% | Blended API $${String(r.blendedApiCost).padStart(5)} | Polar fee $${String(r.platformFee).padStart(4)} | Unit net $${String(r.unitNetMargin).padStart(6)} | 100-user profit/mo $${String(r.monthlyProfitAt100Users).padStart(8)}`
  );
}

console.log('\n--- PART 3: 2027 PAYMENT RAIL ANNUAL FEE DRAG ($29 avg order, 40% non-US cards) ---');
for (const c of railComparison) {
  const f = c.annualFees;
  console.log(
    `$${c.monthlyGross}/mo ($${c.annualGross}/yr): StripeStd $${f.stripeStandardNoMoR} | PolarStart $${f.polarStarterMoR} | PolarPro $${f.polarProMoR} | StripeMoR $${f.stripeManagedMoR} | Gumroad $${f.gumroadDirectMoR} | Store15% $${f.appStore15Pct} | Store30% $${f.appStore30PctUnenrolled} (Polar saves $${c.polarProVsGumroadAnnualSavings}/yr vs Gumroad)`
  );
}
