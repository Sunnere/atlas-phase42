const assert = require("assert");
const { assessBooking, checkBooking } = require("../src/agents/handlers/bookingAgent");
const { buildBriefing } = require("../src/agents/briefing");
const coordinator = require("../src/agents/coordinator");
const base = () => ({
  checkedAt: "2026-11-30T08:00:00Z",
  products: [
    { name: "AI Booking", url: "https://bonusvarsel-ai-booking.web.app", status: 200, ms: 540 },
    { name: "Luxe-demo", url: "https://bonusvarsel-ai-booking.web.app/luxe", status: 200, ms: 570 },
  ],
  salons: [
    { name: "Luxe Salong", sent: 2, lastSentAt: "2026-11-25T10:00:00Z", replied: false },
    { name: "Mamselle", sent: 1, lastSentAt: "2026-11-10T10:00:00Z", replied: false },
    { name: "NY Frisør", sent: 2, lastSentAt: "2026-11-01T10:00:00Z", replied: true },
    { name: "Ny salong", sent: 0, replied: false },
  ],
});
(async () => {
  const r = assessBooking(base());
  assert.strictEqual(r.counts.salons, 4);
  assert.strictEqual(r.counts.contacted, 3);
  assert.strictEqual(r.counts.replied, 1);
  assert.strictEqual(r.replyRate, 33.3);
  assert.strictEqual(r.counts.followUp, 1);
  const mam = r.salons.find((s) => s.name === "Mamselle");
  assert.ok(mam.followUp && mam.daysSince === 19);
  assert.strictEqual(r.salons.find((s) => s.name === "Luxe Salong").status, "ingen svar etter oppfølging");
  assert.strictEqual(r.salons.find((s) => s.name === "Ny salong").status, "ikke kontaktet");
  assert.ok(r.flags.some((f) => f.typ === "oppfølging" && f.tekst.includes("Mamselle")));
  assert.ok(!r.flags.some((f) => f.typ === "nede"));
  assert.deepStrictEqual(checkBooking(r), []);

  const d = base(); d.products[1].status = 0;
  assert.ok(assessBooking(d).flags.some((f) => f.typ === "nede" && f.tekst.includes("Luxe-demo")));
  const z = base(); z.salons = Array.from({ length: 6 }, (_, i) => ({ name: "S" + i, sent: 1, lastSentAt: "2026-11-29T10:00:00Z", replied: false }));
  assert.ok(assessBooking(z).flags.some((f) => f.typ === "svar"));
  assert.throws(() => assessBooking({}));
  assert.throws(() => assessBooking({ products: [], salons: [] }));
  assert.throws(() => assessBooking({ products: [{ name: "A" }], salons: [], checkedAt: "ikke-dato" }));

  assert.ok(coordinator.agentTypes().includes("booking"));
  const t = coordinator.submit("booking", base());
  await new Promise((res) => setTimeout(res, 300));
  assert.strictEqual(coordinator.get(t.id).status, "done");
  const b = buildBriefing({ booking: { result: r, finishedAt: new Date().toISOString() } });
  assert.ok(b.tekst.includes("AI-booking (salgsløp)") && b.dagensGjoremal.some((x) => x.typ === "booking"));
  console.log("booking OK"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
