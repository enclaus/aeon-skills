#!/usr/bin/env node
// Free, keyless exploit check of a live Robinhood Chain contract by address.
//
// Calls Enclaus's free scan-by-address endpoint (no wallet, no payment, no key):
//   GET https://kestrel.enclaus.dev/v1/scan-address/<address>
// Enclaus fetches the contract's verified source (Sourcify or Blockscout, single or
// multi-file) and tries candidate exploits on a fresh local chain.
//
// Verdicts:
//   exploit-found    an exploit Enclaus wrote worked: treat the contract as unsafe
//   none-found       nothing found this pass: NOT proof the contract is safe
//   could-not-check  unverified, could not be flattened or compiled, quota used up, or busy
//
// Node 20+ standard library only (global fetch). Kept in Node, not Python, because
// Aeon's read-only mode allows `node` and withholds `python3`.
//
// Usage:  node skills/enclaus-check/check.mjs <0xADDRESS | robinhood:0xADDRESS> [--json]
// Env:    ENCLAUS_PARTNER_KEY (optional) sends X-Partner-Key, so checks use that partner's own
//         daily quota instead of the free per-IP one. ENCLAUS_SCAN_URL overrides the endpoint.
// Exit:   0 checked (any verdict) | 2 endpoint unreachable or server error | 3 bad address

import { pathToFileURL } from "node:url";

export const CHAIN_ID = 4663; // Robinhood Chain
export const DEFAULT_SCAN_URL = "https://kestrel.enclaus.dev";
export const PACK_VERSION = "0.2.0";
/**
 * Sent on every request so the scan API can count checks that come from this pack (a daily number,
 * nothing else: no operator, repo or run is identified by it).
 */
export const CLIENT_TAG = `aeon-pack/${PACK_VERSION}`;

// The caveats every scan-by-address verdict carries (in step with the Enclaus SDK/MCP).
export const LIMITS = [
  "This is not an audit.",
  "A result with no exploit found is not proof the contract is safe: other bugs or other ways to break it may exist.",
  "Scans run on Enclaus's own server, not inside an enclave.",
  "Only verified contracts can be checked by address (single or multi-file); some that need viaIR or a complex setup come back could-not-check.",
];

const NOT_AFFILIATED = 'Enclaus is not affiliated with Robinhood. "Robinhood Chain" is the public name of chain id 4663.';

/** The address from `0x…` or `robinhood:0x…` / `rhc:0x…` (sc-audit's selector form), lowercased; null if malformed. */
export function parseTarget(raw) {
  const match = /^(?:(?:robinhood|rhc):)?(0x[0-9a-fA-F]{40})$/i.exec(String(raw ?? "").trim());
  return match ? match[1].toLowerCase() : null;
}

/**
 * Turns the endpoint's answer into a verdict. Pure: no network.
 * Throws for an answer that is not a verdict (a server error), so the caller stops without notifying.
 */
export function classify(status, body = {}) {
  if (status === 200) {
    const found = Boolean(body.found);
    return {
      verdict: found ? "exploit-found" : "none-found",
      contract: body.contractName || "Contract",
      compiler: body.compiler || "",
      summary: body.summary || "",
      candidatesTried: Number(body.tried ?? 0),
      reason: body.reason ?? null,
    };
  }
  // 401 only happens when ENCLAUS_PARTNER_KEY is set to a key the scan API does not know.
  const kinds = { 400: "unscannable", 401: "unknown-partner-key", 422: "not-verified", 429: "rate-limited", 503: "busy" };
  if (status in kinds) {
    return { verdict: "could-not-check", why: body.kind || kinds[status], reason: body.error || `the scan endpoint answered ${status}` };
  }
  throw new Error(`the scan endpoint answered ${status}${body.error ? `: ${body.error}` : ""}`);
}

/** The request headers: the pack tag always, the partner key only when one is set (never logged or printed). */
export function requestHeaders(partnerKey) {
  const key = String(partnerKey ?? "").trim();
  return {
    accept: "application/json",
    "user-agent": `enclaus-${CLIENT_TAG}`,
    "x-enclaus-client": CLIENT_TAG,
    ...(key ? { "x-partner-key": key } : {}),
  };
}

/** Asks the endpoint about one address. Throws only when it is unreachable or errors. */
export async function checkAddress(address, { scanUrl = DEFAULT_SCAN_URL, fetchImpl = fetch, timeoutMs = 150_000, partnerKey } = {}) {
  let response;
  try {
    response = await fetchImpl(`${scanUrl.replace(/\/$/, "")}/v1/scan-address/${address}`, {
      headers: requestHeaders(partnerKey),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new Error(`could not reach the Enclaus scan endpoint (${error.name === "TimeoutError" ? "timeout" : error.message})`);
  }
  const body = await response.json().catch(() => ({}));
  return classify(response.status, body);
}

/** The report in plain Markdown. The exploit source is never included (see SKILL.md). */
export function render(address, result) {
  const headline = {
    "exploit-found": "an exploit worked: treat this contract as unsafe",
    "none-found": "no exploit found this pass",
    "could-not-check": "could not check",
  }[result.verdict];
  const lines = [`## Enclaus check: \`${address}\``, "", `Robinhood Chain (chain id ${CHAIN_ID})`, "", `**Verdict: ${result.verdict}** (${headline})`, ""];
  if (result.verdict === "could-not-check") {
    lines.push(`- Reason: ${result.reason}`, `- Kind: \`${result.why}\``);
  } else {
    lines.push(`- Contract: \`${result.contract}\`${result.compiler ? ` (solc ${result.compiler})` : ""}`, `- Candidate exploits tried: ${result.candidatesTried}`);
    if (result.summary) lines.push("", result.summary);
    if (result.verdict === "exploit-found") {
      lines.push(
        "",
        "The working exploit is deliberately left out of this report. Do not interact with this contract, and handle the finding as a private disclosure for the operator: do not post it to any public channel. Next steps, who contacts the contract's owner and on what timeline: https://github.com/enclaus/aeon-skills/blob/main/DISCLOSURE.md",
      );
    }
  }
  lines.push("", "### Limits", "", ...LIMITS.map((limit) => `- ${limit}`), "", `> ${NOT_AFFILIATED}`, "");
  return lines.join("\n");
}

async function main(argv) {
  const positional = argv.filter((arg) => !arg.startsWith("--"));
  const address = parseTarget(positional[0]);
  if (!address) {
    process.stderr.write(`ENCLAUS_CHECK_BAD_TARGET: expected 0x + 40 hex (optionally robinhood:0x…), got ${JSON.stringify(positional[0] ?? "")}\n`);
    return 3;
  }
  let result;
  try {
    result = await checkAddress(address, { scanUrl: process.env.ENCLAUS_SCAN_URL || DEFAULT_SCAN_URL, partnerKey: process.env.ENCLAUS_PARTNER_KEY });
  } catch (error) {
    process.stderr.write(`ENCLAUS_CHECK_UNREACHABLE: ${error.message}\n`);
    return 2;
  }
  process.stdout.write(argv.includes("--json") ? `${JSON.stringify({ address, chainId: CHAIN_ID, ...result, limits: LIMITS }, null, 2)}\n` : render(address, result));
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await main(process.argv.slice(2));
}
