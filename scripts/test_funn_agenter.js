// Tester funn-agentene (vekst, leads, partner, eiendom, reise, bvvekst) og investering. Uten nettverk.
// Kjør: node scripts/test_funn_agenter.js
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "funn-"));
process.env.COORDINATOR_STORE = path.join(dir, "latest.json");
process.env.OPPDRAG_STORE = path.join(dir, "oppdrag.json");
const { agents, FUNN_TYPES } = require("../src/agents/handlers/funnAgent");
const { assessInvestering } = require("../src/agents/handlers/investeringAgent");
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
  const now = new Date("2026-12-11T10:00:00Z");
  const r = agents.leads.assess({
    checkedAt: "2026-12-11T09:00:00Z",
    summary: "Fem salonger på Hamar uten nettbooking.",
    metrics: { funnet: 5, "uten booking": 3, tekst: "ikke tall" },
    items: [
      { title: "Salong A, Hamar", kind: "AI-booking", score: 90, url: "https://salong-a.no", action: "Kontakt Salong A om AI-booking", helper: "Salg", note: "Har bare telefonbooking" },
      { title: "Hytteservice B", kind: "ATLAS Rapport", score: 72, url: "https://b.no", action: "Send demo av ATLAS Rapport til Hytteservice B", helper: "Salg", deadline: "2026-12-15" },
      { title: "Lav score", kind: "AI-booking", score: 40, action: "Vent", helper: "Salg" },
      { title: "Dårlig url", score: 50, url: "http://usikker.no" },
      { title: "", score: 99 },
      { title: "Feil score", score: 150 },
    ],
  }, now);
  assert.strictEqual(r.counts.items, 3);
  assert.strictEqual(r.counts.rejected, 3);
  assert.strictEqual(r.counts.high, 2);
  assert.strictEqual(r.top[0].title, "Salong A, Hamar");
  assert.deepStrictEqual(r.metrics, { funnet: 5, "uten booking": 3 });
  assert.ok(r.flags.some((f) => f.typ === "frist" && /Hytteservice B/.test(f.tekst)));
  assert.deepStrictEqual(agents.leads.check(r), []);
  const op = agents.leads.oppdrag(r);
  assert.strictEqual(op.length, 2);
  assert.strictEqual(op[0].helper, "Salg");
  assert.strictEqual(op[0].prio, 1);
  assert.throws(() => agents.leads.assess({}), /items/);
  assert.throws(() => agents.leads.assess({ items: [{ title: "x", score: -1 }] }), /ingen gyldige/);
  assert.strictEqual(agents.eiendom.assess({ items: [] }).counts.items, 0);

  // Alle funn-typer er registrert i koordinatoren og går gjennom checkeren
  for (const t of Object.keys(FUNN_TYPES)) {
    assert.ok(coordinator.agentTypes().includes(t), t);
    const task = await waitFor(coordinator.submit(t, { items: [{ title: "Test " + t, score: 80, action: "Gjør noe med " + t, helper: "Innhold" }] }).id);
    assert.strictEqual(task.status, "done", t + ": " + (task.error || JSON.stringify(task.check)));
  }

  // Oppdrag fra funn kommer fram hos medhjelperne, med unike id-er
  const latest = { leads: { result: r }, vekst: { result: agents.vekst.assess({ items: [{ title: "Reels om Trumf", kind: "post", score: 88, action: "Lag 3 Reels om Trumf-bonus", helper: "Innhold" }] }) } };
  const items = oppdrag.list(latest);
  assert.ok(items.some((o) => o.helper === "Salg" && /Kontakt Salong A/.test(o.title)));
  assert.ok(items.some((o) => o.helper === "Innhold" && /Lag 3 Reels/.test(o.title)));
  assert.ok(!items.some((o) => /Vent/.test(o.title)), "lav score gir ikke oppdrag");
  assert.strictEqual(new Set(items.map((o) => o.id)).size, items.length);

  // Morgenoppdatering viser frister
  const b = buildBriefing({ leads: { result: r, finishedAt: "2026-12-11T09:00:00Z" } }, now);
  assert.ok(b.dagensGjoremal.some((t) => t.typ === "leads" && /frist 2026-12-15/.test(t.tekst)));

  // Investering
  const inv = assessInvestering({
    fund: { result: { batch: true, funds: [{ name: "URTH", rating: "GRØNN", ann: 9.1, mdd: -20, vol: 15 }, { name: "X", rating: "RØD", ann: -2, mdd: -40, vol: 30 }] } },
    gold: { result: { price: 4100, percentChange: 0.5 } },
    trading: { result: { roboPct: -4.7, spyPct: -4.1, positions: [1, 2] } },
  }, now);
  assert.deepStrictEqual(inv.green, ["URTH"]);
  assert.strictEqual(inv.best.name, "URTH");
  assert.ok(inv.flags.some((f) => f.typ === "rød"));
  assert.ok(inv.flags.some((f) => f.typ === "robot"));
  assert.strictEqual(assessInvestering({}).missing.length, 3);

  // Nytt fond-resultat gir ny investering-oversikt automatisk
  const f = await waitFor(coordinator.submit("fund", { funds: [{ name: "A", closes: Array.from({ length: 40 }, (_, i) => ({ date: `${2020 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`, close: 100 * Math.pow(1.01, i) })) }] }).id);
  assert.strictEqual(f.status, "done");
  await new Promise((res) => setTimeout(res, 50));
  const invTask = coordinator.list().find((t) => t.type === "investering");
  assert.ok(invTask, "investering kjøres etter fond");
  assert.strictEqual((await waitFor(invTask.id)).status, "done");

  console.log("funn/investering OK");
})().catch((e) => { console.error("FEIL:", e.stack || e.message); process.exit(1); });
