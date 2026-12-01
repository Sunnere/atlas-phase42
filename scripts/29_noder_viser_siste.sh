#!/usr/bin/env bash
# Retter at noder står som «Ingen oppgaver ennå» selv om agenten har levert.
# Årsak: oppgavelisten viser bare de 100 siste, og gull/rapport-timerne fyller den (en oppgave hvert 5. minutt).
# Trading, Økonomi, Sosiale medier og AI-booking falt dermed ut. Nå fylles manglende noder fra
# siste resultat per agent (/api/coordinator/summary), som ikke har denne grensen.
# Kjør fra roten av atlas-phase42:  bash scripts/29_noder_viser_siste.sh
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f public/dashboard/jarvis.html ] || { echo "Feil: kjør fra roten av atlas-phase42"; exit 1; }

python3 - <<'PY'
import pathlib
p = pathlib.Path('public/dashboard/jarvis.html'); s = p.read_text()
if 'function mergeLatest' in s:
    print('jarvis.html: allerede oppdatert')
else:
    old = '    try{ tasks = await getJson("/api/coordinator/tasks"); }\n'
    new = '''    try{
      tasks = await getJson("/api/coordinator/tasks");
      try{ tasks = mergeLatest(tasks, await getJson("/api/coordinator/summary")); }catch(_){}
    }
'''
    assert s.count(old) == 1, 'fant ikke hentingen av oppgaver'
    s = s.replace(old, new)
    old2 = 'async function load(){'
    new2 = '''// Oppgavelisten har bare de 100 siste (gull/rapport fyller den). Agenter som mangler der
// fylles fra siste lagrede resultat per agent, så ingen node står tom uten grunn.
function mergeLatest(tasks, latest){
  const out = tasks.slice();
  for(const [type, e] of Object.entries(latest || {})){
    if(!e || out.some(t => t.type === type)) continue;
    out.push({id: e.taskId, type, status: e.status, createdAt: e.finishedAt, finishedAt: e.finishedAt, result: e.result, check: e.check});
  }
  return out;
}

async function load(){'''
    assert s.count(old2) == 1, 'fant ikke load()'
    s = s.replace(old2, new2)
    p.write_text(s); print('jarvis.html: oppdatert')
PY

cat > scripts/test_noder.js <<'JS_EOF'
const assert = require("assert");
const fs = require("fs");
const html = fs.readFileSync(__dirname + "/../public/dashboard/jarvis.html", "utf8");
const m = html.match(/function mergeLatest\(tasks, latest\)\{[\s\S]*?\n\}\n/);
assert.ok(m, "fant mergeLatest");
const mergeLatest = new Function(m[0] + "; return mergeLatest;")();
const tasks = [{ id: "a", type: "gold", status: "done" }, { id: "b", type: "rapport", status: "done" }];
const latest = {
  gold: { taskId: "x", status: "done", finishedAt: "2026-12-01T00:00:00Z", result: {} },
  trading: { taskId: "t1", status: "done", finishedAt: "2026-11-29T16:00:00Z", result: { totals: { costUsd: 1 }, roboPct: -3 } },
  booking: { taskId: "b1", status: "needs_review", finishedAt: "2026-11-29T23:10:00Z", result: { counts: { contacted: 13, replied: 0 } } },
};
const r = mergeLatest(tasks, latest);
assert.strictEqual(r.length, 4);
assert.strictEqual(r.find((t) => t.type === "gold").id, "a", "eksisterende oppgave skal beholdes");
assert.strictEqual(r.find((t) => t.type === "trading").result.roboPct, -3);
assert.strictEqual(r.find((t) => t.type === "booking").status, "needs_review");
assert.strictEqual(tasks.length, 2, "skal ikke endre original");
assert.strictEqual(mergeLatest(tasks, null).length, 2);
assert.strictEqual(mergeLatest(tasks, { x: null }).length, 2);
console.log("noder OK");
JS_EOF

node scripts/test_noder.js
node -e 'const h=require("fs").readFileSync("public/dashboard/jarvis.html","utf8");new Function(h.match(/<script>([\s\S]*)<\/script>/)[1]);console.log("jarvis.html kompilerer")'
echo "✅ Script 29 ferdig"
