#!/usr/bin/env node
// Stages a sealed, deployed-contract Enclaus task DRAFT from a finding on a live
// Robinhood Chain contract.
//
// The draft is the exact argument object for Enclaus's `enclaus_post_task` MCP tool:
// a task that proves the exploit on a pinned fork of the real on-chain state, with a
// bounty paid only if a worker's exploit makes the "broken" condition come true.
//
// DRAFTS ONLY. It never posts, never funds, never signs and never sends a transaction,
// and it never reads or needs a key. A human reviews the draft, posts it with
// `enclaus_post_task` (or at enclaus.dev) and locks the bounty with `enclaus_lock`.
//
// Chain reads are read-only JSON-RPC (eth_chainId, eth_getCode, eth_blockNumber) to the
// official RPC, best effort: if it is unreachable the draft is still produced and the
// arbiter pins the block when the task is posted.
//
// Node 20+ standard library only (global fetch). Kept in Node, not Python, because
// Aeon's read-only mode allows `node` and withholds `python3`.
//
// Usage:  node skills/enclaus-prove/prove.mjs <0xADDRESS | robinhood:0xADDRESS>
//           [--finding "one line"] [--condition target-loses|role-taken|invariant]
//           [--getter "owner()"] [--lhs "totalAssets()" --op ">=" --rhs "totalSupply()"]
//           [--token 0xTOKEN] [--bounty 1] [--json]
//         --getter is for role-taken; --lhs/--op/--rhs for invariant; --token makes target-loses
//         measure an ERC-20 balance instead of ETH.
// Exit:   0 draft produced | 3 bad address, condition or bounty

import { pathToFileURL } from "node:url";

export const CHAIN_ID = 4663; // Robinhood Chain
export const DEFAULT_RPC_URL = "https://rpc.mainnet.chain.robinhood.com";
export const PILOT_MAX_BOUNTY_USDG = 50;
export const CONDITIONS = ["target-loses", "role-taken", "invariant"];
/** Blocks behind head to pin, so a block that could still be replaced is not used (same as the Enclaus SDK). */
const PIN_BEHIND_HEAD = 5n;

const NOT_AFFILIATED = 'Enclaus is not affiliated with Robinhood. "Robinhood Chain" is the public name of chain id 4663.';

/** The address from `0x…` or `robinhood:0x…` / `rhc:0x…` (sc-audit's selector form), lowercased; null if malformed. */
export function parseTarget(raw) {
  const match = /^(?:(?:robinhood|rhc):)?(0x[0-9a-fA-F]{40})$/i.exec(String(raw ?? "").trim());
  return match ? match[1].toLowerCase() : null;
}

/** A positive USDG amount, at most 6 decimals and at most the pilot cap; null otherwise. */
export function parseBounty(raw) {
  const text = String(raw ?? "").trim();
  if (!/^\d+(\.\d{1,6})?$/.test(text)) return null;
  const value = Number(text);
  return value > 0 && value <= PILOT_MAX_BOUNTY_USDG ? text : null;
}

export const INVARIANT_OPS = [">=", "<=", "=="];
/** A no-argument view call such as `owner()` or `totalAssets()`: the only shape the post form and the arbiter take. */
const VIEW_CALL = /^[A-Za-z_][A-Za-z0-9_]*\(\)$/;

/**
 * Checks the condition options. Returns an error line, or null when they are usable.
 * Missing invariant sides are not an error: the draft then carries placeholders to fill in.
 */
export function conditionProblem(template, { getter, lhs, op, rhs, token } = {}) {
  if (getter !== undefined && !VIEW_CALL.test(getter)) return `--getter must be a view call with no arguments, like owner(), got ${JSON.stringify(getter)}`;
  for (const [name, value] of [["--lhs", lhs], ["--rhs", rhs]]) {
    if (value !== undefined && !VIEW_CALL.test(value) && !/^\d{1,78}$/.test(value)) return `${name} must be a view call with no arguments or a whole number, got ${JSON.stringify(value)}`;
  }
  if (op !== undefined && !INVARIANT_OPS.includes(op)) return `--op must be one of ${INVARIANT_OPS.join(" ")}`;
  if (token !== undefined && !/^0x[0-9a-fA-F]{40}$/.test(token)) return "--token must be 0x + 40 hex";
  if (token !== undefined && template !== "target-loses") return "--token only applies to target-loses";
  return null;
}

/**
 * A target-tied condition (what "broken" means). For a deployed contract Enclaus accepts
 * target-loses, role-taken or invariant; funds-leave is for unreleased source only.
 */
export function buildCondition(template, getter, { lhs, op, rhs, token } = {}) {
  if (template === "role-taken") return { template: "role-taken", getter: getter || "owner()" };
  if (template === "invariant") return { template: "invariant", lhs: lhs || "<a view call, e.g. totalAssets()>", op: op || ">=", rhs: rhs || "<value or view call>" };
  // target-loses: what the contract holds (ETH, or one ERC-20) goes down by at least minDrop base units.
  return { template: "target-loses", measure: token ? { kind: "erc20", token: token.toLowerCase() } : { kind: "eth" }, minDrop: "1" };
}

/** The draft: the `enclaus_post_task` arguments plus the finding it would prove. Pure. */
export function buildDraft({ address, finding, condition, getter, bounty, pinnedBlock, invariant = {}, token }) {
  return {
    tool: "enclaus_post_task",
    status: "draft: not posted, not funded, not signed",
    finding: finding || "(fill in the finding this task should prove)",
    args: {
      deployedContract: pinnedBlock ? { address, blockNumber: pinnedBlock } : { address },
      condition: buildCondition(condition, getter, { ...invariant, token }),
      bountyUsdg: bounty,
      // Public one-liner: never the project name, never code. The terms themselves are sealed.
      summary: "Exploit check of a live Robinhood Chain contract on a pinned fork.",
      maxAttempts: 3,
      deadlineHours: 72,
    },
  };
}

async function rpc(rpcUrl, method, params, fetchImpl) {
  const response = await fetchImpl(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(12_000),
  });
  const body = await response.json();
  if (body.error) throw new Error(body.error.message || "RPC error");
  return body.result;
}

/** Read-only chain context. Never throws: an unreachable RPC comes back as `note`. */
export async function chainContext(address, { rpcUrl = DEFAULT_RPC_URL, fetchImpl = fetch } = {}) {
  try {
    const chainId = Number(BigInt(await rpc(rpcUrl, "eth_chainId", [], fetchImpl)));
    if (chainId !== CHAIN_ID) return { note: `the RPC reports chain ${chainId}, not Robinhood Chain (${CHAIN_ID}); no block pinned` };
    const code = await rpc(rpcUrl, "eth_getCode", [address, "latest"], fetchImpl);
    const head = BigInt(await rpc(rpcUrl, "eth_blockNumber", [], fetchImpl));
    const pinned = head > PIN_BEHIND_HEAD ? head - PIN_BEHIND_HEAD : 0n;
    return { hasCode: Boolean(code) && code !== "0x", pinnedBlock: pinned.toString() };
  } catch (error) {
    return { note: `the RPC was unreachable (${error.name === "TimeoutError" ? "timeout" : error.message}); the arbiter pins the block when the task is posted` };
  }
}

export function render(address, draft, context) {
  const lines = [
    `## Enclaus prove: sealed task draft for \`${address}\``,
    "",
    `Robinhood Chain (chain id ${CHAIN_ID}). **This is a draft: nothing has been posted, funded or signed.**`,
    "",
    "### Finding this task would prove",
    "",
    `> ${draft.finding}`,
    "",
    "### On-chain context (read-only)",
    "",
  ];
  if (context.note) {
    lines.push(`- ${context.note}`);
  } else {
    lines.push(`- Contract code at the address: ${context.hasCode ? "yes" : "NO (nothing deployed here: check the address before posting)"}`, `- Suggested pinned block: \`${context.pinnedBlock}\` (${PIN_BEHIND_HEAD} behind head)`);
  }
  lines.push(
    "",
    "### Draft task (arguments for `enclaus_post_task`)",
    "",
    "```json",
    JSON.stringify(draft.args, null, 2),
    "```",
    "",
    'The condition says what "broken" means, tied to the target. Check it matches the finding. A deployed contract takes `target-loses` (something the target holds goes down), `role-taken` (an attacker becomes `owner()` or similar) or `invariant` (a rule breaks); `funds-leave` is for unreleased source only.',
    "",
    "### Open it in the post form",
    "",
    "1. Open https://enclaus.dev/app/post and choose **Import a draft**.",
    "2. Paste the JSON block above (or pick the file you saved it to). The form fills Deployed contract mode, the address, the condition, the bounty, attempts and deadline.",
    "3. The import runs only in your browser: the draft is never put in a link or sent anywhere until you seal and post the task. The block is pinned again when you post, so a stale block in the draft does not matter.",
    "",
    "### Posting and funding stay human",
    "",
    "1. Review the finding, the condition and the bounty. Keep `summary` neutral: never the project name, never code.",
    `2. Post the sealed task with the Enclaus MCP tool \`enclaus_post_task\` (the arguments above) or at https://enclaus.dev. Bounties are at most ${PILOT_MAX_BOUNTY_USDG} USDG during the pilot.`,
    "3. When a worker asks to take the task, lock the bounty with `enclaus_lock`. That is the only step that moves money, and it asks for a confirmation.",
    "",
    "Each submitted exploit is run twice on a pinned fork of the real on-chain state by a hardware TEE arbiter (Intel TDX), and the bounty pays only if the exploit makes the condition true.",
    "",
    "### Limits",
    "",
    "- This stages a proof-of-exploit task. It is not an audit and does not show that any contract is safe.",
    "- This skill drafts only: it never posts, funds, signs or sends.",
    "- The task terms are sealed, but to fork a deployed contract the arbiter reads chain state through an RPC provider, which sees the target address and the storage an exploit reads.",
    "- Treat the finding as operator-private until it is fixed or disclosed: keep it to one line, never a call sequence or exploit code.",
    "",
    `> ${NOT_AFFILIATED}`,
    "",
  );
  return lines.join("\n");
}

function option(argv, name) {
  const index = argv.indexOf(name);
  if (index !== -1 && index + 1 < argv.length) return argv[index + 1];
  const inline = argv.find((arg) => arg.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : undefined;
}

async function main(argv) {
  const address = parseTarget(argv[0]);
  if (!address) {
    process.stderr.write(`ENCLAUS_PROVE_BAD_TARGET: expected 0x + 40 hex (optionally robinhood:0x…), got ${JSON.stringify(argv[0] ?? "")}\n`);
    return 3;
  }
  const condition = option(argv, "--condition") ?? "target-loses";
  if (!CONDITIONS.includes(condition)) {
    process.stderr.write(`ENCLAUS_PROVE_BAD_CONDITION: use one of ${CONDITIONS.join(", ")} (funds-leave is for unreleased source only)\n`);
    return 3;
  }
  const bounty = parseBounty(option(argv, "--bounty") ?? "1");
  if (!bounty) {
    process.stderr.write(`ENCLAUS_PROVE_BAD_BOUNTY: a positive USDG amount, at most 6 decimals and at most ${PILOT_MAX_BOUNTY_USDG}\n`);
    return 3;
  }
  const conditionOptions = { getter: option(argv, "--getter"), lhs: option(argv, "--lhs"), op: option(argv, "--op"), rhs: option(argv, "--rhs"), token: option(argv, "--token") };
  const problem = conditionProblem(condition, conditionOptions);
  if (problem) {
    process.stderr.write(`ENCLAUS_PROVE_BAD_CONDITION: ${problem}\n`);
    return 3;
  }
  const context = await chainContext(address, { rpcUrl: process.env.ENCLAUS_RPC_URL || DEFAULT_RPC_URL });
  const { getter, token, ...invariant } = conditionOptions;
  const draft = buildDraft({ address, finding: option(argv, "--finding"), condition, getter, bounty, pinnedBlock: context.pinnedBlock, invariant, token });
  process.stdout.write(argv.includes("--json") ? `${JSON.stringify({ address, chainId: CHAIN_ID, context, ...draft }, null, 2)}\n` : render(address, draft, context));
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await main(process.argv.slice(2));
}
