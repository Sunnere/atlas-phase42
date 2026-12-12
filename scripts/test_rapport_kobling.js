// Kobling Rapport <-> Atlas: innboks, objekter med kontakter, oppdrag, utkast-info og inspeksjon.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rk-"));
process.env.COORDINATOR_STORE = path.join(tmp, "latest.json");
const rk = require("../src/agents/rapportKobling");
const oppdrag = require("../src/agents/oppdrag");

(async () => {
  // Objekt med kontakter
  const o = rk.saveObjekt({ navn: "Fjellro 12", adresse: "Hafjell", type: "hytte", pris: 3900000, url: "https://www.finn.no/1", kontakter: [
    { rolle: "selger", navn: "Selger Test", epost: "selger@example.com" },
    { rolle: "vaktmester", navn: "Vakt Test", epost: "vakt@example.com" },
    { rolle: "kunde", navn: "Kunde Test", epost: "kunde@example.com", sprak: "en" },
  ] });
  assert.ok(/^obj-/.test(o.id));
  assert.throws(() => rk.saveObjekt({ navn: "X", kontakter: [{ rolle: "sjef", epost: "a@b.no" }] }), /ukjent rolle/);
  assert.throws(() => rk.saveObjekt({ navn: "X", kontakter: [{ rolle: "kunde", epost: "ikke-epost" }] }), /ugyldig e-post/);

  // Inspeksjon via falsk Rapport-server
  let got = null;
  const srv = http.createServer((req, res) => { let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => { got = { url: req.url, auth: req.headers.authorization, body: JSON.parse(d) }; res.statusCode = 201; res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ id: "insp-abc1", guestUrl: "https://rapport.example/g/tok" })); }); });
  await new Promise((r) => srv.listen(0, r));
  process.env.RAPPORT_INSTANCES = JSON.stringify([{ name: "Hoved", url: `http://127.0.0.1:${srv.address().port}`, token: "t0k" }]);
  const insp = await rk.lagInspeksjon(o.id);
  srv.close();
  assert.strictEqual(got.url, "/api/inspections");
  assert.strictEqual(got.auth, "Bearer t0k");
  assert.strictEqual(got.body.title, "Fjellro 12");
  assert.strictEqual(got.body.participants, "Selger Test");
  assert.strictEqual(insp.guestUrl, "https://rapport.example/g/tok");
  assert.strictEqual(rk.objekt(o.id).saker[0].id, "insp-abc1");

  // Rapport sender ferdig inspeksjon -> kobles til objektet via saks-id
  const sak = rk.receive({ id: "insp-abc1", kind: "inspection", title: "Fjellro 12", instance: "Hoved", recommendation: "UNNGÅ", red_flags: [{ severity: "HIGH" }], action_items: [{ task_no: "Be om tilstandsrapport" }], documents_required: ["Tilstandsrapport"], summary_no: "# Inspeksjon\nFukt i kjeller" });
  assert.strictEqual(sak.objektId, o.id);
  // Feilmelding uten kobling til objekt -> oppdrag uten utkast
  rk.receive({ id: "def-xyz9", kind: "defect", title: "Lekkasje", instance: "Eiendom", urgency: "akutt", fag: ["rorlegger"], place: "Annen hytte" });
  assert.throws(() => rk.receive({ id: "../x", kind: "defect" }), /ugyldig id/);

  const items = oppdrag.list({});
  const i1 = items.find((x) => x.id === "drift:rapport:hoved:insp-abc1");
  const i2 = items.find((x) => x.id === "drift:rapport:eiendom:def-xyz9");
  assert.ok(i1 && i1.prio === 1 && /UNNGÅ/.test(i1.title) && /selger, kunde/.test(i1.prepare), "inspeksjon-oppdrag");
  assert.ok(i2 && i2.prio === 1 && /Ingen kontakter/.test(i2.prepare), "feilmelding-oppdrag");

  // Godkjent -> utsending med mottakere (selger og kunde for inspeksjon, ikke vaktmester)
  oppdrag.setStatus({}, i1.id, "godkjent");
  oppdrag.setStatus({}, i2.id, "godkjent");
  const ap = oppdrag.approved({});
  const a1 = ap.find((x) => x.id === i1.id);
  assert.deepStrictEqual(a1.utsending.mottakere.map((m) => m.rolle).sort(), ["kunde", "selger"]);
  assert.ok(a1.utsending.sak.summary.includes("Fukt i kjeller"));
  assert.strictEqual(a1.utsending.mottakere.find((m) => m.rolle === "kunde").sprak, "en");
  assert.ok(!ap.find((x) => x.id === i2.id).utsending, "ingen utsending uten kontakter");
  // Feilmelding koblet til objekt med vaktmester -> vaktmester får utkast
  rk.receive({ id: "def-fjell1", kind: "defect", title: "Fjellro 12: dør henger", instance: "Hoved", fag: ["snekker"] });
  const i3 = oppdrag.list({}).find((x) => x.id === "drift:rapport:hoved:def-fjell1");
  oppdrag.setStatus({}, i3.id, "godkjent");
  const a3 = oppdrag.approved({}).find((x) => x.id === i3.id);
  assert.deepStrictEqual(a3.utsending.mottakere.map((m) => m.rolle).sort(), ["kunde", "vaktmester"]);
  console.log("rapport-kobling OK");
})().catch((e) => { console.error("FEIL:", e.message); process.exit(1); });
