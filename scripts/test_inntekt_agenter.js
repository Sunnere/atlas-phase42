// Tester Provisjon, Kostnad og Cashflow uten nettverk. Kjør: node scripts/test_inntekt_agenter.js
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inntekt-"));
process.env.COORDINATOR_STORE = path.join(dir, "latest.json");
process.env.OPPDRAG_STORE = path.join(dir, "oppdrag.json");
const { assessProvisjon, checkProvisjon } = require("../src/agents/handlers/provisjonAgent");
const { assessKostnad } = require("../src/agents/handlers/kostnadAgent");
const { assessCashflow } = require("../src/agents/handlers/cashflowAgent");
const { analyseStripe } = require("../src/agents/handlers/stripeAgent");
const { assessOkonomi } = require("../src/agents/handlers/okonomiAgent");
const coordinator = require("../src/agents/coordinator");
const oppdrag = require("../src/agents/oppdrag");
const { buildBriefing } = require("../src/agents/briefing");

function waitFor(id) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const timer = setInterval(() => {
      const cur = coordinator.get(id);
      if (cur && cur.status !== "queued" && cur.status !== "running") { clearInterval(timer); resolve(cur); }
      else if (Date.now() - t0 > 2000) { clearInterval(timer); reject(new Error("tidsavbrudd")); }
    }, 10);
  });
}

(async () => {
  // Provisjon: Adtraction-svar for to perioder
  const calls = [];
  const cur = [
    { programId: 1, programName: "Skeidar", clicksUnique: 120, commission: 850.5, currency: "NOK", sales: 3, leads: 0, orderValue: 9000 },
    { programId: 2, programName: "Elon", clicksUnique: 80, commission: 0, currency: "NOK", sales: 0, leads: 0 },
    { programId: 3, programName: "Acer", clicksUnique: 10, commission: 120, currency: "NOK", sales: 1, leads: 0 },
  ];
  const prev = [{ programId: 1, programName: "Skeidar", clicksUnique: 300, commission: 2000, currency: "NOK", sales: 8 }];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, opts });
    const body = JSON.parse(opts.body);
    return { ok: true, status: 200, json: async () => (body.fromDate === "2026-11-12" ? cur : prev) };
  };
  const pr = await assessProvisjon({ programs: [{ name: "Lyca Mobile", network: "Awin", commission: 118, clicks: 5, sales: 1 }] }, { fetch: fakeFetch, token: "t", now: "2026-12-11T10:00:00Z" });
  assert.strictEqual(calls.length, 2);
  assert.strictEqual(calls[0].opts.headers["X-Token"], "t");
  assert.ok(calls[0].url.endsWith("/v2/partner/statistics/programs/"));
  assert.deepStrictEqual(JSON.parse(calls[0].opts.body), { fromDate: "2026-11-12", toDate: "2026-12-11", currency: "NOK", market: "NO", transactionStatus: 3 });
  assert.strictEqual(pr.totals.commissionNok, 850.5 + 120 + 118);
  assert.strictEqual(pr.totals.previousNok, 2000);
  assert.strictEqual(pr.top[0].name, "Skeidar");
  assert.strictEqual(pr.top.length, 3);
  assert.ok(pr.flags.some((f) => f.typ === "ingen_salg" && f.merke === "Elon"));
  assert.ok(pr.flags.some((f) => f.typ === "fall"));
  assert.deepStrictEqual(checkProvisjon(pr), []);
  // Uten token og uten andre tall: feiler tydelig. Med andre tall: går, men flagger feilen.
  await assert.rejects(assessProvisjon({}, { fetch: fakeFetch, token: "" }), /ADTRACTION_TOKEN/);
  const onlyAwin = await assessProvisjon({ programs: [{ name: "X", commission: 10, clicks: 1 }] }, { fetch: fakeFetch, token: "" });
  assert.ok(onlyAwin.flags.some((f) => f.typ === "feil"));
  const http401 = async () => ({ ok: false, status: 401, json: async () => ({ message: "Invalid token" }) });
  await assert.rejects(assessProvisjon({}, { fetch: http401, token: "x" }), /HTTP 401: Invalid token/);

  // Kostnad
  const ko = assessKostnad({
    checkedAt: "2026-12-11T08:00:00Z",
    fx: { USD: 11 },
    items: [
      { name: "Railway", category: "Hosting", amount: 20, currency: "USD", interval: "month", usage: "aktiv" },
      { name: "Railway: exciting-analysis", category: "Hosting", amount: 5, currency: "USD", usage: "ingen", note: "ingen trafikk 30 dager" },
      { name: "Canva Pro", category: "Programvare", amount: 1200, currency: "NOK", interval: "year", usage: "lite" },
      { name: "Ukjent", category: "Annet", amount: 9, currency: "EUR", usage: "ukjent" },
      { name: "", amount: 3 },
    ],
  });
  assert.strictEqual(ko.totals.monthlyNok, 220 + 55 + 100);
  assert.strictEqual(ko.totals.cutCandidates, 2);
  assert.strictEqual(ko.totals.possibleSavingNok, 55);
  assert.strictEqual(ko.rejected.length, 1);
  assert.ok(ko.flags.some((f) => f.typ === "valuta"));
  assert.throws(() => assessKostnad({}), /items/);

  // Cashflow fra lageret
  const stripe = analyseStripe({ charges: [], subscriptions: [{ id: "s", status: "active", amount: 4900, currency: "nok", interval: "month" }, { id: "p", status: "past_due", amount: 4900, currency: "nok" }] });
  const okonomi = assessOkonomi({ year: 2026, sources: [{ name: "Stripe", amountNok: 49000, count: 3 }] });
  const latest = { stripe: { result: stripe }, provisjon: { result: pr }, kostnad: { result: ko }, okonomi: { result: okonomi } };
  const cf = assessCashflow(latest, new Date("2026-12-11T10:00:00Z"));
  assert.strictEqual(cf.monthly.mrrNok, 49);
  assert.strictEqual(cf.monthly.affiliateNok, Math.round(850.5 + 120 + 118));
  assert.strictEqual(cf.monthly.costNok, 375);
  assert.strictEqual(cf.monthly.netNok, 49 + 1089 - 375);
  assert.strictEqual(cf.forecast.d90, cf.monthly.netNok * 3);
  assert.ok(cf.flags.some((f) => f.typ === "moms"), "1000 kr igjen til grensen");
  assert.ok(cf.flags.some((f) => f.typ === "forfalt"));
  const empty = assessCashflow({});
  assert.strictEqual(empty.missing.length, 4);
  assert.strictEqual(empty.monthly.netNok, 0);

  // Koordinatoren: nye typer finnes, og en kilde utløser cashflow automatisk
  for (const t of ["provisjon", "kostnad", "cashflow"]) assert.ok(coordinator.agentTypes().includes(t), t);
  const k = await waitFor(coordinator.submit("kostnad", { items: [{ name: "Railway", amount: 100, currency: "NOK" }] }).id);
  assert.strictEqual(k.status, "done");
  await new Promise((r) => setTimeout(r, 50));
  const cfTask = coordinator.list().find((t) => t.type === "cashflow");
  assert.ok(cfTask, "cashflow kjøres etter ny kostnad");
  const cfDone = await waitFor(cfTask.id);
  assert.strictEqual(cfDone.status, "done");
  assert.strictEqual(cfDone.result.monthly.costNok, 100);

  // Oppdrag og morgenoppdatering
  const items = oppdrag.list({ ...latest, cashflow: { result: cf } });
  assert.ok(items.some((o) => o.helper === "Innhold" && /Promoter Skeidar/.test(o.title)));
  assert.ok(items.some((o) => o.helper === "Drift" && /Sjekk lenken til Elon/.test(o.title)));
  assert.ok(items.some((o) => o.helper === "Drift" && /Vurder å kutte Railway: exciting-analysis/.test(o.title)));
  assert.ok(items.some((o) => /Momsgrensen nærmer seg/.test(o.title)));
  assert.strictEqual(new Set(items.map((o) => o.id)).size, items.length);
  const b = buildBriefing({ ...Object.fromEntries(Object.entries(latest).map(([t, v]) => [t, { ...v, finishedAt: "2026-12-11T08:00:00Z" }])), cashflow: { result: cf, finishedAt: "2026-12-11T08:00:00Z" } });
  assert.ok(/💰 Cashflow/.test(b.tekst) && /netto 763 kr/.test(b.tekst), b.tekst);
  assert.ok(b.dagensGjoremal.some((t) => t.typ === "cashflow"));

  console.log("provisjon/kostnad/cashflow OK");
})().catch((e) => { console.error("FEIL:", e.stack || e.message); process.exit(1); });
