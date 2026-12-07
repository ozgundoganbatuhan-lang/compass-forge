# Demo video v1 (cbam-v1): scene script

Rendered 7 Dec 2026, 2:30, 1600×900, narration by a synthetic voice (Google Cloud Text-to-Speech, Chirp 3 HD *Charon*),
disclosed on the title and end cards. Files (not in git): `docs/video/final/cbam-v1.mp4`, `cbam-v1-yt.mp4` (8.9 MB),
`cbam-v1.srt`. Build kit outside the repo: `~/Projects/hackathon/.video-kit/cbam` (`record.mjs` drives
`npm run demo:harness`, `verifier/index.html` and a terminal replay of real output, timed to `timeline.json`).
The only recorder-side change: the bill tracker polls every 1 s instead of 5 s so arrivals land on the narration;
every number on screen comes from `src/index.js` / `src/lib`.

| Time | Scene | Narration (subtitle text) |
|---|---|---|
| 0:00.6–0:16.9 | Hook: title card, bill tracker at EU defaults | Since January 2026, EU importers of steel, aluminium and cement pay for the carbon in every shipment. Without verified supplier data, they pay EU default values plus a mark-up. CBAMVault for Jira cuts that bill, and only a verified signature can move it. |
| 0:17.5–0:46.7 | "Cut our CBAM bill": plan + confirmation (local harness) | This take runs our local harness: the real app code against an in-memory Jira, with fictional suppliers. We ask the agent: cut our CBAM bill for project KAN. It calls two deterministic tools; the model does no arithmetic. The plan: €242,100 now, €35,510 of it mark-up paid only because data is missing, and seven suppliers to ask. We confirm, and seven evidence sub-tasks are created. |
| 0:47.3–1:15.4 | Live evidence intake: €242,100 → €125,160, edited passport rejected | Live evidence intake is on. Each supplier signs its carbon passport with its own Ed25519 key. The first passport verifies against the registered key, and the bill drops by exactly the engine's figure. The next file was edited after signing: digest mismatch, rejected in red, and the bill does not move. The other suppliers answer, and the bill ends at €125,160, down from €242,100. |
| 1:16.0–1:35.3 | RESERVED SLOT: live Rovo chat in Jira (replace after login) | Reserved slot: the same request in Rovo chat on our Jira site, recorded after deployment. Until then, the agent, skill and MCP tools are declared in the manifest and share this action code, but have not run live. Everything else in this video runs the code that will be deployed. |
| 1:35.9–2:01.9 | Offline audit-pack verifier: consistent, then edited copy caught | At quarter end, the report leaves Jira as an audit pack. A customs broker opens it in our verifier, offline, with no Jira access. Signatures, hash chains and the CBAM engine are re-run: all eleven shipments match. In an edited copy, an insider lowered one passport's emissions and even recomputed the pack digest. The verifier names the shipment, the failed check, and the €6,757 gap. |
| 2:02.5–2:21.7 | Official EU default values (2026/1740): 12,540 rows, 0 mismatches; tests | And the default values themselves? We downloaded the Official Journal text of Implementing Regulation 2026/1740 and re-parsed it independently: 12,540 rows in 122 country tables, zero mismatches. 79 unit tests and two browser tests pass. |
| 2:22.3–2:29.4 | End card | CBAMVault for Jira: the bill drops only when a signature verifies, and every number can be re-checked. |

## Reserved Rovo slot (1:16–1:36, about 20 s)

After `forge login` and a production install on the Codegeist dev site (which has Rovo), record about 20 s in Jira:
Rovo chat → *CBAMVault Trade Compliance* → "Cut our CBAM bill for project = KAN" → plan → "Yes" → sub-tasks → the
project page **CBAM bill tracker**. Display name must read **Demo Admin**; no e-mail on screen; no browser bookmarks bar.

Replacement narration (already synthesised as `clips/rovo_live.wav`, 14.0 s; pad with live footage to fill the slot):

> In Rovo chat on our Jira site, we ask the CBAMVault agent to cut our CBAM bill. It plans with the same two tools, asks before acting, and creates one evidence request per supplier, while the bill tracker waits for signed passports.

If the live run differs (e.g. different wording from Rovo), read the figures from the screen and re-synthesise one line.
Then drop the "have not run live" sentence (the `rovo` scene) from the narration and from the Devpost text.
