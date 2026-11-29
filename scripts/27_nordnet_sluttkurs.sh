#!/usr/bin/env bash
# Retter kursfeil i aksjeroboten (~/aksjesignaler):
#  Nordnet gir last_price = 0 utenfor amerikansk børstid. Både fasit.py og free_signals.py
#  brukte da 0 (eller ga opp), så roboten fikk «mangler kurs» og atlas_feed.py fant ingen kurser.
#  Nå brukes sluttkursen (close_price) når siste kurs er 0. I fasit.py foretrekkes dessuten
#  treff med nøyaktig samme symbol. Rydder også advarselen «invalid escape sequence \$».
# Lager sikkerhetskopi (.bak27) av begge filene. Trygt å kjøre flere ganger.
# Kjør:  bash scripts/27_nordnet_sluttkurs.sh
set -euo pipefail
DIR="${ATLAS_TRADING_DIR:-$HOME/aksjesignaler}"
[ -f "$DIR/fasit.py" ] && [ -f "$DIR/free_signals.py" ] || { echo "Feil: fant ikke fasit.py/free_signals.py i $DIR"; exit 1; }

python3 - "$DIR" <<'PY'
import pathlib, shutil, sys
d = pathlib.Path(sys.argv[1])

def patch(fn, pairs, marker):
    p = d / fn
    s = p.read_text(encoding="utf-8")
    if marker in s:
        print(fn + ": allerede rettet"); return
    bak = d / (fn + ".bak27")
    if not bak.exists(): shutil.copy(p, bak)
    for old, new in pairs:
        assert s.count(old) == 1, fn + " fant ikke: " + old[:70]
        s = s.replace(old, new)
    p.write_text(s, encoding="utf-8"); print(fn + ": rettet")

patch("fasit.py", [
  ('''    for gruppe in data:
        for rad in gruppe.get("results", []):
            if rad.get("currency") == "USD" and rad.get("exchange_country") == "US":
                p = (rad.get("last_price") or {}).get("price")
                if p: return float(p)
''', '''    ønsket = NORDNET_NAVN.get(ticker, ticker).upper().replace(" ", "")
    kandidater = [rad for gruppe in data for rad in gruppe.get("results", [])
                  if rad.get("currency") == "USD" and rad.get("exchange_country") == "US"]
    # Treff med nøyaktig samme symbol først, så resten
    kandidater.sort(key=lambda r: str(r.get("display_symbol", "")).upper().replace(" ", "") != ønsket)
    for rad in kandidater:
        # Nordnet gir last_price = 0 utenfor børstid, da brukes sluttkursen (close_price)
        p = (rad.get("last_price") or {}).get("price") or (rad.get("close_price") or {}).get("price")
        if p: return float(p)
'''),
  ('print(f"SPY lagret: \\${kurs:,.2f}")', 'print(f"SPY lagret: ${kurs:,.2f}")'),
], "close_price")

patch("free_signals.py", [
  ('        lp = pick.get("last_price") or pick.get("close_price") or {}\n',
   '        lp = pick.get("last_price") if (pick.get("last_price") or {}).get("price") else (pick.get("close_price") or {})\n'),
], 'if (pick.get("last_price") or {}).get("price")')
PY

cd "$DIR"
PY="./.venv/bin/python"; [ -x "$PY" ] || PY=python3
"$PY" -m py_compile fasit.py free_signals.py && echo "Syntaks OK"
"$PY" -W error -c "import ast, pathlib; ast.parse(pathlib.Path('fasit.py').read_text(encoding='utf-8'))" && echo "Ingen advarsler i fasit.py"
echo "✅ Script 27 ferdig"
