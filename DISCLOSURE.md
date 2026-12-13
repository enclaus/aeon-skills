# When enclaus-check says `exploit-found`

`exploit-found` means Enclaus wrote an exploit contract that worked against this contract's verified source on a fresh local chain. On a live contract that can mean real money is at risk, so handle it as a private disclosure. This page says who does what and when.

## What the operator does (within 24 hours)

1. **Do not interact with the contract.** Do not call it, approve it, deposit into it, or "test" the exploit on mainnet.
2. **Do not post the finding.** That means no X post or reply, no public Discord, Telegram or GitHub issue, and no tag of the project. Aeon sends every skill output to every notification channel you have configured, so only enable `enclaus-check` when those channels are private to you.
3. **Report it to Enclaus privately.** Use one of these:
   - **Report a vulnerability** on this repository's Security tab (GitHub private vulnerability reporting).
   - A DM to [@EnclausPrivate](https://x.com/EnclausPrivate) on X.

   Send the contract address, the date of the run and the verdict line. You do not need the exploit itself. This pack never outputs it, and Enclaus reproduces the finding on its side.

## What Enclaus does

| When | Step |
|---|---|
| Within 2 business days of your report | Enclaus re-runs the check to reproduce it and reads the exploit. If it only hits a test contract or a mock with nothing at stake, we tell you and close it. |
| Within 2 business days of reproducing it | Enclaus contacts the contract's owner privately, in this order: their published security contact (`security.txt`, a `SECURITY.md`, a bug bounty page), then the team's verified accounts by DM. Never a public reply or tag. |
| Every 7 days | We follow up with the owner, and tell you where it stands. |
| If an exploit is active, or funds are clearly at risk, and the owner cannot be reached within about 24 hours | We may escalate to SEAL 911, a volunteer emergency group of the Security Alliance, through the contact listed at [github.com/security-alliance/seal-911](https://github.com/security-alliance/seal-911). Enclaus is not part of SEAL 911 and has no arrangement with it. We never move or "rescue" funds ourselves. |
| 90 days after first contact, or when the owner confirms a fix | Disclosure ends. Anything public follows the rules below. |

## What is never published

- The exploit code, the call sequence or the transaction that triggers it.
- Before the fix, anything that points at the contract: its address, its name or the project together with the finding.
- Any statement calling a contract "safe": `none-found` is not proof a contract is safe, and neither is a fix.

## What may be published, and when

- After the fix, with the owner's agreement: a one-line description and the fact that it is fixed.
- After 90 days with no answer from the owner: a one-line description, without the address or the project.
- At any time: counts only, such as how many checks ran and how many findings were reported.

## Limits

- Enclaus does not pay for findings from this pack. This procedure is about the owner getting the information quickly and privately.
- Enclaus is not the contract's owner and cannot fix it. All Enclaus can do is tell the owner quickly and privately.
- Enclaus is not affiliated with Robinhood.
