// Stripe-agent: oppsummerer betalinger siste døgn. Ingen Stripe-kall her.
// Dataene leveres i payload fra en planlagt jobb (Stripe-connector):
//   charges:  [{ id, amount, currency, status, created, refunded, disputed, failure_message? }]
//   refunds:  [{ id, amount, currency, created }]
//   disputes: [{ id, amount, currency, status, created, reason? }]
//   balance:  { available: [{amount,currency}], pending: [{amount,currency}] }   (valgfri)
//   subscriptions: [{ id, status, product_name, amount, currency, interval, current_period_end }]  (valgfri)
//     status "active"/"trialing" teller som aktive, "past_due"/"unpaid" som forfalte.
// Beløp er i minste enhet (øre), som hos Stripe. Ingen penger flyttes eller endres herfra.

const FAILED_ALERT_SHARE = 0.2; // over 20 % mislykkede betalinger flagges
const MIN_CHARGES_FOR_SHARE = 5;

function sumByCurrency(items) {
  const out = {};
  for (const it of items) {
    const cur = String(it.currency || "nok").toUpperCase();
    out[cur] = (out[cur] || 0) + Number(it.amount || 0);
  }
  return out;
}

// Omregner abonnementspris til per måned. Ukjent intervall teller som månedlig.
const PER_MONTH = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 };

function summariseSubscriptions(list) {
  const subs = Array.isArray(list) ? list.filter((s) => s && typeof s === "object") : [];
  const active = subs.filter((s) => s.status === "active" || s.status === "trialing");
  const pastDue = subs.filter((s) => s.status === "past_due" || s.status === "unpaid");
  const mrr = {};
  const byProduct = {};
  for (const s of active) {
    const cur = String(s.currency || "nok").toUpperCase();
    const factor = PER_MONTH[String(s.interval || "month").toLowerCase()] || 1;
    const monthly = Math.round(Number(s.amount || 0) * factor);
    mrr[cur] = (mrr[cur] || 0) + monthly;
    const name = String(s.product_name || "Ukjent produkt").slice(0, 80);
    byProduct[name] = (byProduct[name] || 0) + 1;
  }
  const soon = (s) => Number.isFinite(Number(s.current_period_end)) ? Number(s.current_period_end) : null;
  return {
    reported: Array.isArray(list),
    counts: { total: subs.length, active: active.length, pastDue: pastDue.length },
    mrr,
    byProduct,
    pastDue: pastDue.slice(0, 10).map((s) => ({ id: s.id, product: s.product_name || null, amount: s.amount, currency: s.currency, periodEnd: soon(s) })),
  };
}

function analyseStripe(p) {
  if (!p || typeof p !== "object") throw new Error("payload mangler");
  const charges = Array.isArray(p.charges) ? p.charges : [];
  const refunds = Array.isArray(p.refunds) ? p.refunds : [];
  const disputes = Array.isArray(p.disputes) ? p.disputes : [];

  const succeeded = charges.filter((c) => c.status === "succeeded");
  const failed = charges.filter((c) => c.status === "failed");
  const openDisputes = disputes.filter((d) => d.status && !/won|lost|closed/i.test(d.status));

  const flags = [];
  if (openDisputes.length > 0) flags.push({ typ: "dispute", tekst: `${openDisputes.length} åpen(e) dispute(r) i Stripe` });
  if (charges.length >= MIN_CHARGES_FOR_SHARE && failed.length / charges.length > FAILED_ALERT_SHARE) {
    flags.push({ typ: "feil", tekst: `${failed.length} av ${charges.length} betalinger feilet (${Math.round((100 * failed.length) / charges.length)} %)` });
  }

  const subscriptions = summariseSubscriptions(p.subscriptions);
  if (subscriptions.counts.pastDue > 0) {
    flags.push({ typ: "abonnement", tekst: `${subscriptions.counts.pastDue} abonnement(er) har forfalt betaling (past_due)` });
  }

  return {
    subscriptions,
    counts: {
      charges: charges.length,
      succeeded: succeeded.length,
      failed: failed.length,
      refunds: refunds.length,
      disputes: disputes.length,
      openDisputes: openDisputes.length,
    },
    volume: sumByCurrency(succeeded),
    refunded: sumByCurrency(refunds),
    balance: p.balance || null,
    flags,
    failedSamples: failed.slice(0, 5).map((c) => ({ id: c.id, amount: c.amount, currency: c.currency, message: c.failure_message || null })),
    note: "Oppsummering og flagg. Ingen refusjon, ingen endring i Stripe.",
  };
}

function checkStripe(result) {
  const problems = [];
  if (!result.counts || !Number.isFinite(result.counts.charges)) problems.push("counts mangler");
  if (!result.volume || typeof result.volume !== "object") problems.push("volume mangler");
  if (result.subscriptions && result.subscriptions.reported && (!result.subscriptions.counts || !Number.isFinite(result.subscriptions.counts.active))) problems.push("abonnementstall ugyldige");
  return problems;
}

module.exports = { analyseStripe, checkStripe, summariseSubscriptions };
