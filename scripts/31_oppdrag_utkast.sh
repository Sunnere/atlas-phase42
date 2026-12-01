#!/usr/bin/env bash
# Gjør det mulig for en planlagt jobb å lage utkast til godkjente oppdrag.
#  - GET  /api/oppdrag/godkjente : godkjente oppdrag (kun id, hjelper, tittel, begrunnelse, hva som forberedes)
#  - POST /api/oppdrag/utkast    : jobben melder tilbake {id, notat}. Oppdraget får status «utkast klart»
# Jobben sender aldri e-post eller poster noe. Du trykker Ferdig i dashboardet etter at du har brukt utkastet.
# Kjør fra roten av atlas-phase42:  bash scripts/31_oppdrag_utkast.sh
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f src/agents/oppdrag.js ] || { echo "Feil: kjør script 30 først, og kjør fra roten av atlas-phase42"; exit 1; }

python3 - <<'PY'
import pathlib
def patch(fn, pairs, marker):
    p = pathlib.Path(fn); s = p.read_text()
    if marker in s: print(fn + ': allerede oppdatert'); return
    for old, new in pairs:
        assert s.count(old) == 1, fn + ' fant ikke: ' + old[:60]
        s = s.replace(old, new)
    p.write_text(s); print(fn + ': oppdatert')

patch('src/agents/oppdrag.js', [
 ('const STATUSES = ["apen", "godkjent", "avvist", "ferdig"];', 'const STATUSES = ["apen", "godkjent", "forberedt", "avvist", "ferdig"];'),
 ('function counts(items) {', '''// Godkjente oppdrag som en jobb skal lage utkast til. Bare det jobben trenger.
function approved(latest) {
  return list(latest).filter((o) => o.status === "godkjent").map((o) => ({ id: o.id, helper: o.helper, title: o.title, why: o.why, prepare: o.prepare }));
}

// Jobben melder at utkastet er klart. Bare godkjente oppdrag kan gå videre.
function markPrepared(latest, id) {
  const o = list(latest).find((x) => x.id === id);
  if (!o) throw new Error("ukjent oppdrag");
  if (o.status !== "godkjent") throw new Error("oppdraget er ikke godkjent");
  state[id] = { status: "forberedt", at: new Date().toISOString() };
  save();
  return state[id];
}

function counts(items) {'''),
 ('module.exports = { generate, list, setStatus, counts,', 'module.exports = { generate, list, setStatus, approved, markPrepared, counts,'),
], 'function markPrepared')

patch('src/routes/coordinatorRoutes.js', [
 ('  app.post("/api/oppdrag/status", requireKey,', '''  // Planlagt jobb: hent godkjente oppdrag og meld tilbake at utkast er klart (samme nøkkelregel som andre POST fra jobber).
  app.get("/api/oppdrag/godkjente", requirePostKey, (req, res) => {
    res.json({ success: true, data: require("../agents/oppdrag").approved(coordinator.latest()) });
  });

  app.post("/api/oppdrag/utkast", requirePostKey, (req, res) => {
    const { id } = req.body || {};
    try {
      res.json({ success: true, data: require("../agents/oppdrag").markPrepared(coordinator.latest(), String(id || "")) });
    } catch (err) {
      res.status(400).json({ success: false, error: err.message });
    }
  });

  app.post("/api/oppdrag/status", requireKey,'''),
], '/api/oppdrag/godkjente')

patch('public/dashboard/jarvis.html', [
 ('ferdig: "ferdig"};', 'forberedt: "utkast klart", ferdig: "ferdig"};'),
 ('(o.status === "godkjent" ? `<button class="go opp" data-id="${esc(o.id)}" data-s="ferdig">Ferdig</button>` : "")', '((o.status === "godkjent" || o.status === "forberedt") ? `<button class="go opp" data-id="${esc(o.id)}" data-s="ferdig">Ferdig</button>` : "")'),
], 'utkast klart')
PY

grep -q 'script 31: utkast' scripts/test_oppdrag.js || cat >> scripts/test_oppdrag.js <<'JS_EOF'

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
JS_EOF

node scripts/test_oppdrag.js
node -e 'const h=require("fs").readFileSync("public/dashboard/jarvis.html","utf8");new Function(h.match(/<script>([\s\S]*)<\/script>/)[1]);console.log("jarvis.html kompilerer")'
node -e 'require("./src/routes/coordinatorRoutes");console.log("ruter laster")'
echo "✅ Script 31 ferdig"
