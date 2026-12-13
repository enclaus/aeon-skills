---
name: enclaus-prove
description: Turn a finding on a live Robinhood Chain contract (from sc-audit or by hand) into a sealed, deployed-contract Enclaus task draft that would prove the exploit on a pinned fork of the real on-chain state and pay a bounty only if it actually works. Drafts only - it never posts, funds, signs or sends; posting and funding stay with a human.
metadata:
  title: Enclaus Prove
  mode: read-only
  category: crypto
  var: "Live Robinhood Chain contract address (0x + 40 hex, or robinhood:0x...), optionally followed by a one-line finding. Required address."
  tags:
    - crypto
    - robinhood-chain
    - security
    - contracts
  requires: []
  capabilities:
    - read_only
    - sends_notifications
---

> **${var}** - the live Robinhood Chain contract the finding is about: `0x` + 40 hex or `robinhood:0x...` (the selector `sc-audit` uses), optionally followed by a one-line finding. If the address is empty, malformed or on another chain, log `ENCLAUS_PROVE_BAD_TARGET` and exit without notifying.

`sc-audit`'s fuzz arm proves a finding on its own build of the source. Nothing runs the exploit against the **real deployed state**. This skill stages that step: it turns a finding on a contract already live on **Robinhood Chain (chain id 4663)** into a sealed [Enclaus](https://enclaus.dev) task draft. Once a human posts and funds it, a worker's exploit is run on a pinned fork of the real on-chain state, and the bounty pays only if the exploit makes the "broken" condition come true.

**It drafts only.** It never posts a task, never funds or locks a bounty, never signs and never sends a transaction, and it never reads or needs a key. Posting and funding stay with a person.

Use it on demand with an address and a finding, or chain it after an on-chain `sc-audit` run: `- { skill: enclaus-prove, consume: [sc-audit] }`.

## Network note

Read-only JSON-RPC to the official Robinhood Chain RPC, best effort; no secret is involved, so `./secretcurl` is not needed. The helper is a zero-dependency Node script (Node 20+, global `fetch`), which runs in `read-only` mode.

- `https://rpc.mainnet.chain.robinhood.com` - called only with `eth_chainId`, `eth_getCode` and `eth_blockNumber`, to confirm there is code at the address and to suggest a block to pin (5 behind head). `ENCLAUS_RPC_URL` overrides it. If the RPC is unreachable the draft is still produced and the arbiter pins the block when the task is posted.

## Steps

1. **Validate** the address in `${var}` as described above; on failure log `ENCLAUS_PROVE_BAD_TARGET` and stop without notifying.
2. **Pick the finding.** Take it from the rest of `${var}`, or, when chained, from the confirmed on-chain finding in the consumed `sc-audit` output for this address. Write it as **one line**: the flaw and where it is (for example "re-initialisable: initialize() has no guard, anyone can become owner"). Never a call sequence, a fuzz counterexample or exploit code. With no finding, leave it out and the draft asks the operator to fill it in.
3. **Pick the condition** - what "broken" means, tied to the target:
   - `target-loses` (default): something the target holds goes down: its ETH balance, or one ERC-20 balance with `--token 0x...`.
   - `role-taken`: an attacker becomes the holder of a role; add `--getter "owner()"` (or the role's view).
   - `invariant`: a rule the contract must keep breaks; add `--lhs "totalAssets()" --op ">=" --rhs "totalSupply()"` (each side a no-argument view call or a whole number). Without them the draft carries placeholders for the operator.
   `funds-leave` is for unreleased source only, not a deployed contract.
4. **Run the helper**, writing the draft under `output/` (writable in read-only mode):
   ```bash
   node skills/enclaus-prove/prove.mjs "<ADDRESS>" --finding "<one-line finding>" --condition role-taken --getter "owner()" > output/enclaus-prove.md
   ```
   - `--bounty <usdg>` sets the bounty in the draft (default `1`; at most 50 USDG during the pilot).
   - `--json` prints the raw draft, including the `enclaus_post_task` arguments.
   - Exit code `3`: a bad address, condition option or bounty (stderr says which).
5. **Notify the operator** with `./notify -f output/enclaus-prove.md`. The draft is for a human to review, post and fund: surface it, never act on it.
6. **Final output:** the draft, then the log record `ENCLAUS_PROVE drafted <address> condition=<template>`. In read-only mode the workflow appends it to `memory/logs/` under `### enclaus-prove`; do not write the log yourself.

## Reading the output

- **Draft task** - the arguments for Enclaus's `enclaus_post_task` MCP tool: `deployedContract` (address and the suggested pinned block), a target-tied `condition`, the bounty and a neutral public `summary`. Check the condition matches the finding before posting.
- **On-chain context** - whether there is contract code at the address and the block to pin, read from the official RPC.
- **Open it in the post form** - at https://enclaus.dev/app/post, **Import a draft** takes the JSON block (pasted, or a saved file) and fills Deployed contract mode, the address, the condition, the bounty, attempts and deadline. The import runs only in the operator's browser: the draft never goes into a link.
- **Posting and funding stay human** - review, post with `enclaus_post_task` (or at enclaus.dev), then lock the bounty with `enclaus_lock` when a worker asks. Locking is the only step that moves money.

## Hard limits

- **Drafts only.** Never post a task, fund or lock a bounty, sign, or send a transaction. Say in the output that posting and funding are human steps.
- This stages a proof-of-exploit task. Never describe it as an "audit" and never say it shows a contract is "safe".
- A finding on a live contract is operator-private until it is fixed or disclosed: one line in the draft, never a call sequence or exploit code, and never posted to a public channel.
- Keep the public `summary` neutral: never the project name, never code. The task terms are sealed.
- The arbiter is "a hardware TEE arbiter (Intel TDX)". Do not name any enclave or hosting provider.
- Enclaus is **not affiliated with Robinhood**. "Robinhood Chain" is the public name of chain id 4663.
