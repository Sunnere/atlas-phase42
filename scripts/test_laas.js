const assert = require("assert");
const express = require("express");
(async () => {
  process.env.ATLAS_DASH_KEY = "dashkode-123456";
  const { setupCoordinatorRoutes } = require("../src/routes/coordinatorRoutes");
  const app = express(); app.use(express.json()); setupCoordinatorRoutes(app);
  const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const B = "http://127.0.0.1:" + srv.address().port;
  const st = async (path, opt) => (await fetch(B + path, opt)).status;
  const key = { headers: { "x-atlas-key": "dashkode-123456" } };
  assert.strictEqual(await st("/api/coordinator/agents"), 200);
  for (const p of ["/api/coordinator/tasks", "/api/coordinator/summary", "/api/coordinator/briefing"]) {
    assert.strictEqual(await st(p), 401, p + " uten nøkkel");
    assert.strictEqual(await st(p, { headers: { "x-atlas-key": "feil" } }), 401);
    assert.strictEqual(await st(p, key), 200, p + " med nøkkel");
  }
  const post = (h) => ({ method: "POST", headers: Object.assign({ "content-type": "application/json" }, h), body: JSON.stringify({ type: "gold", payload: {} }) });
  assert.strictEqual(await st("/api/coordinator/tasks", post({})), 202, "POST åpen uten ATLAS_POST_KEY");
  process.env.ATLAS_POST_KEY = "postkode-654321";
  assert.strictEqual(await st("/api/coordinator/tasks", post({})), 401);
  assert.strictEqual(await st("/api/coordinator/tasks", post({ "x-atlas-key": "postkode-654321" })), 202);
  assert.strictEqual(await st("/api/coordinator/tasks", post({ "x-atlas-key": "dashkode-123456" })), 202);
  // Eldre POST-endepunkter låses med samme nøkkel
  const { lockLegacyPosts } = require("../src/routes/coordinatorRoutes");
  const app2 = express(); app2.use(express.json()); app2.use(lockLegacyPosts);
  app2.all(["/api/orchestrate", "/api/webhooks/risk-event", "/api/status"], (q, r) => r.json({ ok: 1 }));
  const s2 = await new Promise((r) => { const s = app2.listen(0, () => r(s)); });
  const B2 = "http://127.0.0.1:" + s2.address().port;
  const st2 = async (p, opt) => (await fetch(B2 + p, opt)).status;
  assert.strictEqual(await st2("/api/orchestrate", post({})), 401, "orchestrate låst");
  assert.strictEqual(await st2("/api/webhooks/risk-event", post({})), 401, "webhook låst");
  assert.strictEqual(await st2("/api/orchestrate", post({ "x-atlas-key": "postkode-654321" })), 200);
  assert.strictEqual(await st2("/api/status", post({})), 200, "andre stier urørt");
  assert.strictEqual(await st2("/api/orchestrate"), 200, "GET urørt");
  delete process.env.ATLAS_POST_KEY;
  assert.strictEqual(await st2("/api/orchestrate", post({})), 200, "åpen uten ATLAS_POST_KEY");
  s2.close();
  delete process.env.ATLAS_DASH_KEY; delete process.env.ATLAS_POST_KEY;
  assert.strictEqual(await st("/api/coordinator/tasks"), 200, "åpen når nøkkel ikke er satt");
  srv.close(); console.log("lås OK"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
