---
name: enclaus-check
description: Free, keyless exploit check of a live Robinhood Chain contract by address - Enclaus fetches the verified source and tries real exploits on a fresh chain, returning exploit-found, none-found or could-not-check with its limits. Read-only, never signs or sends. Run it before an agent swaps, approves or deposits into a contract on chain 4663.
metadata:
  title: Enclaus Check
  mode: read-only
  category: crypto
  var: "Live Robinhood Chain contract address (0x + 40 hex, or sc-audit's robinhood:0x... form). Required."
  tags:
    - crypto
    - robinhood-chain
    - security
    - contracts
  requires: [ENCLAUS_PARTNER_KEY?]
  capabilities:
    - read_only
    - external_api
    - sends_notifications
---

> **${var}** - the live Robinhood Chain contract address to check: `0x` + 40 hex, or `robinhood:0x...` (the selector form `sc-audit` uses). Required. If it is empty, malformed or names another chain, log `ENCLAUS_CHECK_BAD_TARGET` and exit without notifying.

`sc-audit` reads a contract's source and reasons about it. This skill adds an independent check against the live contract: before an agent swaps, approves or deposits into a contract already deployed on **Robinhood Chain (chain id 4663)**, it asks [Enclaus](https://enclaus.dev) to try real exploits against the contract's verified source on a fresh chain, and returns a verdict you can act on. Free and keyless: no wallet, no payment, no key, and it never sends a transaction.

It is the same free check that backs Enclaus's `enclaus_check_contract` MCP tool.

## Network note

One public, unauthenticated HTTPS GET, so `./secretcurl` is not needed. The helper is a zero-dependency Node script (Node 20+, global `fetch`), which runs in `read-only` mode.

- `https://kestrel.enclaus.dev/v1/scan-address/<address>` - Enclaus's free scan-by-address endpoint. It fetches the contract's verified source (Sourcify, then Blockscout; single or multi-file, flattened as needed) and runs a bounded exploit search on a fresh local chain. `ENCLAUS_SCAN_URL` overrides the base URL. Free scans are capped per caller per day, so a run can come back `could-not-check` with a rate-limit reason.
- `ENCLAUS_PARTNER_KEY` (optional) - a partner key from Enclaus. When set, the helper reads it from the environment and sends it as `X-Partner-Key`, so checks use that partner's own daily quota instead of the free per-IP one. It never appears on the command line or in the output. A wrong key comes back `could-not-check` with kind `unknown-partner-key`.
- Every request carries `X-Enclaus-Client: aeon-pack/<version>` (and a matching User-Agent), so Enclaus can count how many checks come from this pack. That is a daily number only; nothing identifies the operator, the repo or the run.

## Steps

1. **Validate** `${var}` as described above. On failure log `ENCLAUS_CHECK_BAD_TARGET` and stop without notifying.
2. **Run the helper**, writing the report under `output/` (writable in read-only mode):
   ```bash
   node skills/enclaus-check/check.mjs "${var}" > output/enclaus-check.md
   ```
   - It can take up to a couple of minutes: Enclaus fetches the source, then searches for an exploit.
   - Exit code `2` (stderr `ENCLAUS_CHECK_UNREACHABLE`): the endpoint was unreachable or errored. Stop without notifying.
   - Exit code `3` (stderr `ENCLAUS_CHECK_BAD_TARGET`): the address was malformed.
   - `--json` prints the same verdict as JSON for a chained skill.
3. **Notify** with `./notify -f output/enclaus-check.md`. The skill runs on demand, so every successful run notifies once. Never call a channel API directly.
4. **Final output:** the report itself, then the log record `ENCLAUS_CHECK <address> verdict=<exploit-found|none-found|could-not-check>`. In read-only mode the workflow appends it to `memory/logs/` under `### enclaus-check`; do not write the log yourself.

## Reading the output

- **`exploit-found`** - Enclaus wrote an exploit contract that worked on a fresh chain (it drained or broke the contract). Treat the contract as unsafe and do not interact with it.
- **`none-found`** - no working exploit this pass. It does **not** show the contract is safe: other bugs or other ways to break it may exist.
- **`could-not-check`** - not verified, could not be flattened or compiled, the free daily quota is used up, or the service was busy. `Kind` says which. Nothing was shown either way.

## Hard limits

- **Never call a contract "safe" and never describe this check as an "audit".** Report the verdict and always keep the limits the helper prints.
- The working exploit is deliberately left out of this skill's output, which is persisted and fanned out to every notification channel. Treat an `exploit-found` on a live contract as a private disclosure for the operator: never post it, or anything that reproduces it, to a public channel.
- Scans run on Enclaus's own server, not inside an enclave. Do not name any enclave or hosting provider.
- Read-only: this skill never signs, never broadcasts, never asks for or stores a key.
- Enclaus is **not affiliated with Robinhood**. "Robinhood Chain" is the public name of chain id 4663.
