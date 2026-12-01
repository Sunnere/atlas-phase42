#!/usr/bin/env bash
# Dashboardet spurte serveren fire ganger hvert 15. sekund per åpen fane. Det kan få Railways kantsperre
# (429 «rate limited») til å slå inn når flere faner står åpne. Nå: hvert 60. sekund, og ingen henting mens fanen er skjult.
# Kjør fra roten av atlas-phase42:  bash scripts/32_mindre_polling.sh
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f public/dashboard/jarvis.html ] || { echo "Feil: kjør fra roten av atlas-phase42"; exit 1; }
python3 - <<'PY'
import pathlib
p = pathlib.Path('public/dashboard/jarvis.html'); s = p.read_text()
if 'if(!document.hidden) load()' in s:
    print('jarvis.html: allerede oppdatert')
else:
    for old, new in [
        ('const REFRESH_MS = 15000;', 'const REFRESH_MS = 60000;'),
        ('load(); setInterval(load, REFRESH_MS);', 'load(); setInterval(() => { if(!document.hidden) load(); }, REFRESH_MS);\ndocument.addEventListener("visibilitychange", () => { if(!document.hidden) load(); });'),
        ('oppdateres hvert 15. sekund', 'oppdateres hvert minutt'),
    ]:
        assert s.count(old) == 1, 'fant ikke: ' + old
        s = s.replace(old, new)
    p.write_text(s); print('jarvis.html: oppdatert')
PY
node -e 'const h=require("fs").readFileSync("public/dashboard/jarvis.html","utf8");new Function(h.match(/<script>([\s\S]*)<\/script>/)[1]);console.log("jarvis.html kompilerer")'
node scripts/test_noder.js
echo "✅ Script 32 ferdig"
