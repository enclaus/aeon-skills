#!/usr/bin/env bash
# Checks this pack against a checkout of aeonfun/aeon (normally its latest main), so a change
# upstream that would break the pack is caught here first, not by an operator.
#
# Usage: test/upstream-watch.sh <path-to-aeon-checkout>
# Exit:  0 everything still fits | 1 something upstream drifted (each problem is printed)
#
# What it checks:
#   1. sc-audit's §S1 table still maps `robinhood` / `rhc` to chain id 4663.
#   2. sc-audit still takes the `<chain>:0x<addr>` selector that enclaus-check and enclaus-prove read.
#   3. sc-audit still fetches source from Sourcify v2, and Sourcify still serves a verified
#      Robinhood Chain contract keyless (one live request).
#   4. chain-runner still passes `var:` and `consume:`, which the sc-audit -> enclaus-prove chain uses.
#   5. Aeon's own validate-pack.sh and skill-scan.sh still accept the pack.
#   6. The pack's own offline tests pass.
set -uo pipefail

AEON="${1:?usage: test/upstream-watch.sh <path-to-aeon-checkout>}"
PACK="$(cd "$(dirname "$0")/.." && pwd)"
SC_AUDIT="$AEON/skills/sc-audit/SKILL.md"
CHAIN_RUNNER="$AEON/.github/workflows/chain-runner.yml"
# A verified Robinhood Chain contract on Sourcify (a multi-file launch factory); only its presence is checked.
KNOWN_RHC_CONTRACT="0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e"

problems=0
drift() {
  echo "UPSTREAM_DRIFT: $*"
  problems=$((problems + 1))
}
ok() { echo "ok: $*"; }

if [[ ! -f "$SC_AUDIT" ]]; then
  drift "skills/sc-audit/SKILL.md is gone from $AEON"
else
  if grep -Eq '^[[:space:]]*\|[[:space:]]*`robinhood`, `rhc`[[:space:]]*\|[[:space:]]*4663[[:space:]]*\|' "$SC_AUDIT"; then
    ok "sc-audit maps robinhood/rhc to 4663"
  else
    drift "sc-audit's chain table no longer maps \`robinhood\`, \`rhc\` to 4663"
  fi
  if grep -q '<chain>:0x<addr' "$SC_AUDIT"; then
    ok "sc-audit still takes <chain>:0x<addr>"
  else
    drift "sc-audit no longer documents the <chain>:0x<addr> selector"
  fi
  if grep -q 'sourcify.dev/server/v2/contract/<CID>/<ADDR>' "$SC_AUDIT"; then
    ok "sc-audit still reads Sourcify v2"
  else
    drift "sc-audit no longer fetches from sourcify.dev/server/v2/contract/<CID>/<ADDR>"
  fi
fi

status=$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 "https://sourcify.dev/server/v2/contract/4663/$KNOWN_RHC_CONTRACT?fields=compilation")
if [[ "$status" == "200" ]]; then
  ok "Sourcify serves chain 4663 keyless"
else
  drift "Sourcify answered http=$status for a known verified chain-4663 contract"
fi

if [[ ! -f "$CHAIN_RUNNER" ]]; then
  drift ".github/workflows/chain-runner.yml is gone"
elif grep -q 'var:' "$CHAIN_RUNNER" && grep -q 'consume' "$CHAIN_RUNNER"; then
  ok "chain-runner still parses var: and consume:"
else
  drift "chain-runner no longer mentions var: and consume: (the sc-audit -> enclaus-prove chain needs both)"
fi

if (cd "$AEON" && ./scripts/validate-pack.sh "$PACK"); then
  ok "validate-pack accepts the pack"
else
  drift "aeon's validate-pack.sh rejects the pack"
fi
for skill in "$PACK"/skills/*/; do
  if (cd "$AEON" && ./scripts/skill-scan.sh "$skill" > /dev/null); then
    ok "skill-scan passes $(basename "$skill")"
  else
    drift "aeon's skill-scan.sh fails $(basename "$skill") (run it by hand to see the finding)"
  fi
done

if (cd "$PACK" && node --test test/pack.test.mjs > /dev/null); then
  ok "pack tests pass"
else
  drift "the pack's own tests fail"
fi

if [[ $problems -gt 0 ]]; then
  echo "$problems problem(s): see UPSTREAM_DRIFT lines above."
  exit 1
fi
echo "No drift."
