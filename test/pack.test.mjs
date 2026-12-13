// Offline tests for the Enclaus pack. No network: fetch is replaced with a fake.
// Run from the repo root: node --test test/pack.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import * as check from "../skills/enclaus-check/check.mjs";
import * as prove from "../skills/enclaus-prove/prove.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ADDR = `0x${"ab".repeat(20)}`;
const reply = (status, body) => async () => ({ status, json: async () => body });

test("parseTarget takes 0x… and sc-audit's robinhood:0x… form, nothing else", () => {
  assert.equal(check.parseTarget(ADDR.toUpperCase().replace("0X", "0x")), ADDR);
  assert.equal(check.parseTarget(`robinhood:${ADDR}`), ADDR);
  assert.equal(prove.parseTarget(`rhc:${ADDR}`), ADDR);
  assert.equal(check.parseTarget(`base:${ADDR}`), null);
  assert.equal(check.parseTarget("0x1234"), null);
  assert.equal(check.parseTarget(undefined), null);
});

test("verdicts: exploit-found, none-found, could-not-check", async () => {
  const found = await check.checkAddress(ADDR, { fetchImpl: reply(200, { found: true, summary: "Exploitable.", exploitSource: "contract Exploit {}", tried: 7, contractName: "Vault" }) });
  assert.equal(found.verdict, "exploit-found");
  assert.equal("exploitSource" in found || "exploit" in found, false, "the exploit source never leaves the helper");

  const none = await check.checkAddress(ADDR, { fetchImpl: reply(200, { found: false, tried: 40, contractName: "Vault" }) });
  assert.equal(none.verdict, "none-found");
  assert.equal(none.candidatesTried, 40);

  for (const [status, why] of [[422, "not-verified"], [429, "rate-limited"], [503, "busy"], [400, "unscannable"]]) {
    const result = await check.checkAddress(ADDR, { fetchImpl: reply(status, { error: "x" }) });
    assert.equal(result.verdict, "could-not-check");
    assert.equal(result.why, why);
  }
  const kind = await check.checkAddress(ADDR, { fetchImpl: reply(422, { error: "x", kind: "flatten-failed" }) });
  assert.equal(kind.why, "flatten-failed");
});

test("a server error or an unreachable endpoint throws (the skill stops without notifying)", async () => {
  await assert.rejects(check.checkAddress(ADDR, { fetchImpl: reply(500, { error: "boom" }) }), /answered 500/);
  await assert.rejects(check.checkAddress(ADDR, { fetchImpl: async () => { throw new Error("ECONNREFUSED"); } }), /could not reach/);
});

test("the check report carries every limit and never the exploit", () => {
  const report = check.render(ADDR, check.classify(200, { found: true, summary: "Exploitable.", exploitSource: "contract Exploit { SECRET_EXPLOIT_BODY }", tried: 3 }));
  for (const limit of check.LIMITS) assert.ok(report.includes(limit), `missing limit: ${limit}`);
  assert.ok(report.includes("not affiliated with Robinhood"));
  assert.ok(!report.includes("SECRET_EXPLOIT_BODY"));
  assert.ok(/private disclosure/.test(report));
});

test("every request carries the pack tag; the partner key only when one is set", async () => {
  let sent;
  const capture = async (_url, init) => {
    sent = init.headers;
    return { status: 200, json: async () => ({ found: false, tried: 3 }) };
  };
  await check.checkAddress(ADDR, { fetchImpl: capture });
  assert.equal(sent["x-enclaus-client"], `aeon-pack/${check.PACK_VERSION}`);
  assert.equal(sent["user-agent"], `enclaus-aeon-pack/${check.PACK_VERSION}`);
  assert.equal("x-partner-key" in sent, false);
  await check.checkAddress(ADDR, { fetchImpl: capture, partnerKey: "  " });
  assert.equal("x-partner-key" in sent, false);
  await check.checkAddress(ADDR, { fetchImpl: capture, partnerKey: " pk-123 " });
  assert.equal(sent["x-partner-key"], "pk-123");
  const refused = await check.checkAddress(ADDR, { fetchImpl: reply(401, { error: "unknown partner key" }) });
  assert.equal(refused.verdict, "could-not-check");
  assert.equal(refused.why, "unknown-partner-key");
});

test("condition options: invariant sides, ERC-20 measure, and bad input refused", () => {
  const invariant = prove.buildCondition("invariant", undefined, { lhs: "totalAssets()", op: "<=", rhs: "totalSupply()" });
  assert.deepEqual(invariant, { template: "invariant", lhs: "totalAssets()", op: "<=", rhs: "totalSupply()" });
  const token = `0x${"CD".repeat(20)}`;
  assert.deepEqual(prove.buildCondition("target-loses", undefined, { token }).measure, { kind: "erc20", token: token.toLowerCase() });
  assert.equal(prove.conditionProblem("invariant", { lhs: "totalAssets()", op: ">=", rhs: "1000" }), null);
  assert.match(prove.conditionProblem("role-taken", { getter: "owner(uint256)" }), /--getter/);
  assert.match(prove.conditionProblem("invariant", { lhs: "a; drop" }), /--lhs/);
  assert.match(prove.conditionProblem("invariant", { op: "!=" }), /--op/);
  assert.match(prove.conditionProblem("role-taken", { token }), /--token only/);
});

test("the prove report explains the post-form import and puts nothing in a link", () => {
  const draft = prove.buildDraft({ address: ADDR, condition: "role-taken", bounty: "2" });
  const text = prove.render(ADDR, draft, { hasCode: true, pinnedBlock: "100" });
  assert.match(text, /Import a draft/);
  assert.match(text, /only in your browser/);
  assert.equal(text.includes("enclaus.dev/app/post?"), false);
  assert.equal(text.includes("#draft"), false);
});

test("bounty: positive, at most 6 decimals, at most the 50 USDG pilot cap", () => {
  assert.equal(prove.parseBounty("1"), "1");
  assert.equal(prove.parseBounty("49.5"), "49.5");
  assert.equal(prove.parseBounty("50"), "50");
  for (const bad of ["0", "50.01", "-1", "1.1234567", "abc", ""]) assert.equal(prove.parseBounty(bad), null, bad);
});

test("draft: enclaus_post_task arguments with a target-tied condition and a pinned block", () => {
  const draft = prove.buildDraft({ address: ADDR, finding: "owner can be re-set", condition: "role-taken", getter: "owner()", bounty: "5", pinnedBlock: "1234" });
  assert.equal(draft.tool, "enclaus_post_task");
  assert.deepEqual(draft.args.deployedContract, { address: ADDR, blockNumber: "1234" });
  assert.deepEqual(draft.args.condition, { template: "role-taken", getter: "owner()" });
  assert.equal(draft.args.bountyUsdg, "5");
  assert.match(draft.status, /not posted, not funded, not signed/);
  assert.equal(prove.buildCondition("target-loses").template, "target-loses");
  assert.equal(prove.buildCondition("invariant").template, "invariant");
  assert.deepEqual(prove.buildDraft({ address: ADDR, condition: "target-loses", bounty: "1" }).args.deployedContract, { address: ADDR });
});

test("chain context pins 5 behind head, and never throws on a dead RPC", async () => {
  const answers = { eth_chainId: "0x1237", eth_getCode: "0x6080", eth_blockNumber: "0x64" };
  const fakeRpc = async (_url, init) => ({ json: async () => ({ result: answers[JSON.parse(init.body).method] }) });
  assert.deepEqual(await prove.chainContext(ADDR, { fetchImpl: fakeRpc }), { hasCode: true, pinnedBlock: "95" });

  const wrongChain = async () => ({ json: async () => ({ result: "0x1" }) });
  assert.match((await prove.chainContext(ADDR, { fetchImpl: wrongChain })).note, /not Robinhood Chain/);

  const dead = await prove.chainContext(ADDR, { fetchImpl: async () => { throw new Error("ECONNREFUSED"); } });
  assert.match(dead.note, /unreachable/);
});

test("the prove report says it is a draft that a human posts and funds", () => {
  const draft = prove.buildDraft({ address: ADDR, finding: "f", condition: "target-loses", bounty: "1" });
  const report = prove.render(ADDR, draft, { note: "the RPC was unreachable (x)" });
  assert.ok(report.includes("nothing has been posted, funded or signed"));
  assert.ok(report.includes("never posts, funds, signs or sends"));
  assert.ok(report.includes("not affiliated with Robinhood"));
});

test("wording rules hold across everything the pack ships", () => {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === ".git" || name === "node_modules" || name === "test") continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(md|mjs|json)$/.test(name) || name === "LICENSE") files.push(path);
    }
  };
  walk(ROOT);
  assert.ok(files.length >= 6);
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const where = relative(ROOT, file);
    assert.ok(!/phala/i.test(text), `${where} names the enclave host`);
    // "safe" and "audit" may appear only inside a disclaimer, never as a claim.
    for (const raw of text.split("\n")) {
      const line = raw.replace(/\*/g, ""); // markdown emphasis: "**not** proof" reads as "not proof"
      if (/\bsafe\b/i.test(line)) assert.match(line, /not (proof|show)[^.]*\bsafe\b|never call a contract "safe"|"safe"/i, `${where}: ${line.trim()}`);
      if (/\baudit\b/i.test(line)) assert.match(line, /not an? audit|never describe[^.]*"audit"|sc-audit|"audit"/i, `${where}: ${line.trim()}`);
    }
  }
});
