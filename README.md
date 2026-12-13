# Enclaus Pack

An [Aeon](https://www.aeon.fun) skill pack for exploit checks on live Robinhood Chain (chain id 4663) contracts, backed by [Enclaus](https://enclaus.dev).

```bash
bin/install-skill-pack enclaus/aeon-skills
```

| Skill | What it does | Secrets | Capabilities | Default schedule |
|---|---|---|---|---|
| `enclaus-check` | Free, keyless exploit check of a live contract by address. Enclaus fetches the verified source (Sourcify or Blockscout, single or multi-file) and tries real exploits on a fresh chain, returning `exploit-found`, `none-found` or `could-not-check` with its limits. | none (optional `ENCLAUS_PARTNER_KEY`) | `read_only`, `external_api`, `sends_notifications` | `workflow_dispatch`, disabled until you enable it |
| `enclaus-prove` | Turns a finding on a live contract (from `sc-audit` or by hand) into a sealed, deployed-contract Enclaus task **draft** that proves the exploit on a pinned fork of the real on-chain state and pays a bounty only if it works. Drafts only. | none | `read_only`, `sends_notifications` | `workflow_dispatch`, disabled until you enable it |

Both skills run in Aeon's `read-only` mode, so the sandbox itself stops them from changing the repo. They never sign, never broadcast and never ask for a key. `enclaus-prove` never posts a task and never locks a bounty: a human does both.

## Why

`sc-audit` reads a contract and reasons about it, and its fuzz arm proves a finding on its own build of the source. Nothing runs an exploit against the **real deployed state**. Enclaus does:

- **`enclaus-check`** asks Enclaus to try to break the live contract before an agent swaps, approves or deposits into it, and returns a verdict you can act on. It is the same free check that backs Enclaus's `enclaus_check_contract` MCP tool.
- **`enclaus-prove`** turns a finding into a sealed task. A worker's exploit is run on a pinned fork of the real on-chain state, and the bounty pays only if the exploit actually makes the condition true. Chain it after an on-chain `sc-audit` run:

```yaml
chains:
  rhc-contract:
    schedule: "workflow_dispatch"   # dispatch with the target robinhood:0x<address>
    on_error: fail-fast
    steps:
      - { skill: sc-audit, var: "$chain_target" }
      - { skill: enclaus-prove, var: "$chain_target", consume: [sc-audit] }
```

(`sc-audit` reads `robinhood:0x...` addresses once its on-chain mode knows Robinhood Chain; see aeonfun/aeon's sc-audit §S1.)

## Try it

Node 20+, no install step:

```bash
# check a live contract by address (free, keyless)
node skills/enclaus-check/check.mjs 0x<address>
node skills/enclaus-check/check.mjs robinhood:0x<address> --json

# stage a proof-of-exploit task draft (nothing is posted, funded or signed)
node skills/enclaus-prove/prove.mjs 0x<address> --finding "initialize() has no guard, anyone can become owner" --condition role-taken --getter "owner()"
node skills/enclaus-prove/prove.mjs 0x<address> --condition invariant --lhs "totalAssets()" --op ">=" --rhs "totalSupply()"
```

To post a draft, open [enclaus.dev/app/post](https://enclaus.dev/app/post), choose **Import a draft** and paste the JSON block from the report (or pick the saved file). The form fills Deployed contract mode, the address, the condition, the bounty, attempts and deadline. The import runs only in your browser. The draft is never put in a link, because a link would carry a live contract's address and its finding into server logs, browser history and chat previews.

**Partner key.** Set `ENCLAUS_PARTNER_KEY` (Aeon secret, optional) to a partner key from Enclaus, and `enclaus-check` sends it as `X-Partner-Key`, so checks use your own daily quota instead of the free per-IP one. Every request also carries `X-Enclaus-Client: aeon-pack/<version>`, so Enclaus can count checks made with this pack. That is a daily number only; nothing identifies you, your repo or your run.

`enclaus-check` calls `https://kestrel.enclaus.dev/v1/scan-address/<address>` (`ENCLAUS_SCAN_URL` overrides it). `enclaus-prove` reads the official RPC `https://rpc.mainnet.chain.robinhood.com` (`ENCLAUS_RPC_URL` overrides it) with `eth_chainId`, `eth_getCode` and `eth_blockNumber` only.

## Limits

- `enclaus-check` is **not an audit**. A `none-found` verdict is **not** proof the contract is safe: other bugs or other ways to break it may exist. Scans run on Enclaus's own server, not inside an enclave. Only verified contracts can be checked by address, and the free check is capped per caller per day.
- `enclaus-check` leaves the working exploit out of its report, which Aeon persists and sends to every notification channel. Treat an `exploit-found` on a live contract as a private disclosure: [DISCLOSURE.md](DISCLOSURE.md) says who contacts the contract's owner, how and when, and what is never published.
- `enclaus-prove` **drafts only**. For a deployed contract, the arbiter reads chain state through an RPC provider, which sees the target address and the storage an exploit reads.
- Enclaus is **not affiliated with Robinhood**. "Robinhood Chain" is the public name of chain id 4663.

## Links

- Site: [enclaus.dev](https://enclaus.dev)
- Scan API: [enclaus.dev/docs/scan-api](https://enclaus.dev/docs/scan-api)
- Agent tools: [`@enclaus/mcp`](https://www.npmjs.com/package/@enclaus/mcp) and [`@enclaus/sdk`](https://www.npmjs.com/package/@enclaus/sdk) on npm

## Verify

Offline tests (fake `fetch`, no network): verdict mapping, request headers, the task draft and its condition options, bounty and address checks, and the wording rules across everything the pack ships.

```bash
node --test test/pack.test.mjs
```

## License

MIT
