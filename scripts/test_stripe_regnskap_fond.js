// Tester abonnementer i Stripe, regnskap i bunker og fond (bunke + henting fra Twelve Data). Uten nettverk.
// Kjør: node scripts/test_stripe_regnskap_fond.js
const assert = require("assert");
process.env.COORDINATOR_STORE = process.env.COORDINATOR_STORE || require("path").join(require("os").tmpdir(), "atlas-test-store.json");
const { analyseStripe, checkStripe } = require("../src/agents/handlers/stripeAgent");
const { assessRegnskap } = require("../src/agents/handlers/regnskapAgent");
const { assessFund, checkFund } = require("../src/agents/handlers/fundMonitorAgent");
const { check } = require("../src/agents/coordinator");
const { buildBriefing } = require("../src/agents/briefing");

(async () => {
  // Stripe uten abonnementer: som før
  const old = analyseStripe({ charges: [{ id: "c1", amount: 9900, currency: "nok", status: "succeeded" }] });
  assert.strictEqual(old.subscriptions.reported, false);
  assert.deepStrictEqual(checkStripe(old), []);

  // Stripe med abonnementer
  const st = analyseStripe({
    charges: [],
    subscriptions: [
      { id: "s1", status: "active", product_name: "Bonusvarsel Premium", amount: 4900, currency: "nok", interval: "month" },
      { id: "s2", status: "active", product_name: "Bonusvarsel Elite", amount: 120000, currency: "nok", interval: "year" },
      { id: "s3", status: "past_due", product_name: "Bonusvarsel Premium", amount: 4900, currency: "nok", interval: "month", current_period_end: 1796000000 },
    ],
  });
  assert.strictEqual(st.subscriptions.counts.active, 2);
  assert.strictEqual(st.subscriptions.counts.pastDue, 1);
  assert.strictEqual(st.subscriptions.mrr.NOK, 4900 + 10000);
  assert.ok(st.flags.some((f) => f.typ === "abonnement"));
  assert.strictEqual(check("stripe", st).ok, true);

  // Regnskap: én postering virker som før, bunke summeres
  assert.strictEqual(assessRegnskap({ type: "income", amount: 10, date: "2026-12-01", source: "Airbnb" }).category, "Utleieinntekt (kortidsutleie)");
  const rb = assessRegnskap({ postings: [
    { type: "income", amount: 49, date: "2026-12-10", source: "Stripe" },
    { type: "income", amount: 1200.5, date: "2026-12-09", source: "Airbnb" },
    { type: "expense", amount: 52, date: "2026-12-08", source: "Railway" },
    { type: "expense", amount: 300, date: "2026-12-08", source: "Ukjent butikk" },
    { type: "income", amount: -1, date: "2026-12-08" },
  ] });
  assert.strictEqual(rb.counts.postings, 4);
  assert.strictEqual(rb.counts.rejected, 1);
  assert.strictEqual(rb.counts.needsReview, 1);
  assert.strictEqual(rb.totals.income, 1249.5);
  assert.strictEqual(rb.totals.expense, 352);
  assert.strictEqual(rb.byCategory["IT og programvare"].amount, 52);
  assert.strictEqual(check("regnskap", rb).ok, true);
  assert.throws(() => assessRegnskap({ postings: [{ type: "x" }] }), /ingen gyldige/);
  const empty = assessRegnskap({ postings: [] });
  assert.strictEqual(empty.counts.postings, 0);
  assert.strictEqual(check("regnskap", empty).ok, true);

  // Fond: Twelve Data-respons (nyeste først, som API-et gir)
  const values = Array.from({ length: 60 }, (_, i) => ({ datetime: new Date(Date.UTC(2026, 11 - i, 1)).toISOString().slice(0, 10), close: String(100 * Math.pow(1.008, 59 - i)) }));
  const urls = [];
  const fakeFetch = async (url) => {
    urls.push(url);
    if (url.includes("symbol=BAD")) return { ok: false, status: 400, json: async () => ({ status: "error", message: "symbol not found" }) };
    return { ok: true, status: 200, json: async () => ({ values }) };
  };
  const fr = await assessFund({ symbols: ["URTH", "BAD"] }, { fetch: fakeFetch, apiKey: "test" });
  assert.strictEqual(fr.batch, true);
  assert.strictEqual(fr.counts.funds, 1);
  assert.strictEqual(fr.counts.errors, 1);
  assert.strictEqual(fr.funds[0].name, "URTH");
  assert.strictEqual(fr.funds[0].rating, "GRØNN");
  assert.ok(urls[0].includes("interval=1month"));
  assert.deepStrictEqual(checkFund(fr), []);
  assert.strictEqual(check("fund", fr).ok, true);
  await assert.rejects(assessFund({ symbols: ["BAD"] }, { fetch: fakeFetch, apiKey: "test" }), /ingen fond/);
  await assert.rejects(assessFund({}, { fetch: fakeFetch, apiKey: "" }), /TWELVE_DATA_API_KEY/);

  // Fond: bunke fra planlagt jobb, og ett fond som før
  const monthly = values.map((v) => ({ date: v.datetime.slice(0, 7), close: Number(v.close) }));
  const fb = await assessFund({ funds: [{ name: "A", closes: monthly }, { name: "B", closes: [] }] });
  assert.strictEqual(fb.counts.funds, 1);
  const single = await assessFund({ name: "C", closes: monthly });
  assert.strictEqual(single.rating, "GRØNN");
  assert.strictEqual(check("fund", single).ok, true);

  // Morgenoppdatering viser abonnementer
  const text = (buildBriefing({ stripe: { finishedAt: "2026-12-11T20:00:00Z", result: st } })).tekst;
  assert.ok(/Abonnement: 2 aktive, 149 NOK per måned, 1 forfalt/.test(text), text);

  console.log("stripe/regnskap/fond OK");
})().catch((e) => { console.error("FEIL:", e.message); process.exit(1); });
