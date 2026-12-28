# 2027 Developer Side-Income Simulator (`dev-income-2027`)

Zero-dependency Node.js CLI that models 12-month and 24-month net take-home across 6 realistic developer side-income paths on an identical weekly time budget (default: 10 hours/week = 520 hours/year).

Built with verified late-2026 / 2027 platform fee schedules:
- **Polar.sh**: Starter `5% + $0.50` ($0/mo) and Pro `3.8% + $0.40` ($20/mo), plus `+1.5%` non-US cards and Stripe Connect payout pass-through (`$2/mo + 0.25% + $0.25`).
- **Stripe Standard**: `2.9% + $0.30` (+`1.5%` international cards; no global VAT/MoR handling).
- **Stripe Managed Payments (MoR)**: `~6.4% + $0.30` (+`1.5%` international cards; ~37 supported countries).
- **Gumroad Direct**: `10% + $0.50` platform fee plus `2.9% + $0.30` card processing (+`1.5%` international cards).
- **Apple App Store / Google Play**: `15%` Small Business opt-in tier vs `30%` default unenrolled tier.
- **GitHub Sponsors**: `0%` fee on personal sponsors, `6%` on organization credit card sponsors.

## Run Locally

Requires Node 18+ (no `npm install` needed):

```bash
node sim.mjs
```

Customize with your own weekly hours, tax reserve rate, and international card share:

```bash
node sim.mjs --hours 12 --tax 0.30 --intl 0.50
```

Export full structured JSON for your own spreadsheet or charts:

```bash
node sim.mjs --json
```

## What It Models

1. **Year 1 vs. Year 2 across 6 paths + Hybrid**: Productized Technical Sprint ($2,500 fixed), B2B Metered Micro-SaaS ($49/mo capped), Flat-Price AI Wrapper ($19/mo unlimited), Paid Dev Kit on Gumroad ($39 one-time), Mobile Utility App ($4.99/mo, 15% tier), Open-Source + Sponsors + Writing, and the Hybrid path (Sprints + B2B SaaS).
2. **Flat-$19 AI Wrapper Power-User Margin Cliff**: Sweeps power-user share from 0% to 65% to find the exact break-even point (59.7% at $1.80 casual / $28 heavy API usage).
3. **2027 Payment Rail Fee Drag**: Compares annual fee drag at $500/mo, $2,000/mo, and $5,000/mo after Lemon Squeezy's March 31, 2027 shutdown.

## License

MIT
