const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
process.env.COORDINATOR_STORE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "opp-")), "latest.json");
const { assessBooking } = require("../src/agents/handlers/bookingAgent");
const { assessSosial } = require("../src/agents/handlers/sosialAgent");
const { assessFronter } = require("../src/agents/handlers/fronterAgent");
const { assessOkonomi } = require("../src/agents/handlers/okonomiAgent");
const oppdrag = require("../src/agents/oppdrag");

const wrap = (r) => ({ result: r });
const latest = {
  booking: wrap(assessBooking({
    checkedAt: "2026-12-01T08:00:00Z",
    products: [{ name: "AI Booking", url: "https://x", status: 200, ms: 100 }, { name: "BonusShop", url: "https://y", status: 0, ms: 0 }],
    salons: [
      { name: "Luxe Salong", sent: 1, lastSentAt: "2026-11-20T08:00:00Z", replied: false },
      { name: "Mamselle Frisør", sent: 1, lastSentAt: "2026-11-29T08:00:00Z", replied: false },
      { name: "Ny Salong", sent: 0, replied: false },
    ],
  })),
  sosial: wrap(assessSosial({ channels: [{ name: "Instagram", posts: 5, views: 10 }], repeatedTexts: 4 })),
  fronter: wrap(assessFronter({ items: [{ front: "Bonusvarsel", name: "Scenario A", kind: "make", status: "error", detail: "Feilet" }, { front: "BonusShop", name: "B", kind: "railway", status: "ok" }] })),
  okonomi: wrap(assessOkonomi({ year: 2026, sources: [{ name: "Stripe", amountNok: 40000, count: 3, status: "ok" }] })),
};

const items = oppdrag.list(latest);
const ids = items.map((o) => o.id);
assert.strictEqual(new Set(ids).size, ids.length, "id-ene må være unike");
assert.ok(items.some((o) => o.helper === "Salg" && /Luxe Salong/.test(o.title)), "oppfølging av Luxe");
assert.ok(!items.some((o) => /Mamselle/.test(o.title) && /Følg opp/.test(o.title)), "Mamselle er for fersk");
assert.ok(items.some((o) => o.helper === "Salg" && /Kontakt Ny Salong/.test(o.title)));
assert.ok(items.some((o) => o.helper === "Drift" && /BonusShop er nede/.test(o.title)));
assert.ok(items.some((o) => o.helper === "Innhold"), "innhold ved gjentakelse");
assert.ok(items.some((o) => o.helper === "Drift" && /Scenario A/.test(o.title)));
assert.ok(items.some((o) => /momsregistrering/.test(o.title)), "moms 80 %");
assert.strictEqual(items[0].prio, 1, "sortert på prioritet");
assert.ok(items.every((o) => o.status === "apen"));
assert.ok(items.every((o) => o.title && o.why && o.effect && o.prepare));

const luxe = items.find((o) => /Følg opp Luxe/.test(o.title));
oppdrag.setStatus(latest, luxe.id, "godkjent");
assert.strictEqual(oppdrag.list(latest).find((o) => o.id === luxe.id).status, "godkjent");
assert.throws(() => oppdrag.setStatus(latest, "finnes-ikke", "ferdig"), /ukjent/);
assert.throws(() => oppdrag.setStatus(latest, luxe.id, "slett"), /ugyldig/);
assert.ok(fs.existsSync(oppdrag.FILE), "status lagret på disk");

const c = oppdrag.counts(oppdrag.list(latest));
assert.strictEqual(c.Salg, oppdrag.list(latest).filter((o) => o.helper === "Salg" && o.status === "apen").length);
assert.deepStrictEqual(oppdrag.generate({}), [], "ingen data gir ingen oppdrag");
assert.deepStrictEqual(oppdrag.generate(null), []);
console.log("oppdrag OK (" + items.length + " oppdrag)");

// --- script 31: utkast ---
{
  const a = oppdrag.approved(latest);
  assert.ok(a.length >= 1 && a.every((x) => Object.keys(x).sort().join() === "helper,id,prepare,title,why"), "approved gir bare nødvendige felt");
  const id = a[0].id;
  oppdrag.markPrepared(latest, id);
  assert.strictEqual(oppdrag.list(latest).find((o) => o.id === id).status, "forberedt");
  assert.ok(!oppdrag.approved(latest).some((x) => x.id === id), "forberedt vises ikke igjen");
  assert.throws(() => oppdrag.markPrepared(latest, id), /ikke godkjent/);
  const open = oppdrag.list(latest).find((o) => o.status === "apen");
  assert.throws(() => oppdrag.markPrepared(latest, open.id), /ikke godkjent/);
  assert.throws(() => oppdrag.markPrepared(latest, "nope"), /ukjent/);
  oppdrag.setStatus(latest, id, "ferdig");
  console.log("utkast OK");
}
