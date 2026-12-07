# Codegeist 2026 submit checklist: CBAMVault for Jira

Deadline: **Tuesday 22 December 2026, 12:00 pm Pacific Time** (= 20:00 UTC = **23:00 Türkiye time**; check the
Devpost countdown). Judging 5 Jan to 3 Feb 2027, winners around 15 Feb 2027.

Sources (read on 7 Dec 2026):
- Official rules: https://codegeist2026.devpost.com/rules
- Overview, "What to Submit", judging weights: https://codegeist2026.devpost.com/
- Resources (dev site with Rovo, `forge site provision`, `forge install --demo-site`): https://codegeist2026.devpost.com/resources
- Installation link: https://developer.atlassian.com/platform/forge/distribute-your-apps/#start-sharing-your-app
- Production deploy: https://developer.atlassian.com/platform/forge/staging-and-production-apps/

Legend: **DONE** · **TODO** (founder, no login needed) · **BLOCKED** (needs `forge login`; see
`~/Desktop/CBAMVault-Giris-Sonrasi.md`).

## 1. What the rules require (summary with the exact rule)

| Rule | What it says | Our status |
|---|---|---|
| Platform | Forge app that integrates with at least one Atlassian product or capability (Jira, Confluence, JSM, Bitbucket, Teamwork Graph, Rovo) | DONE: Jira issue panel, 2 project pages, Rovo agent/skill/MCP in `manifest.yml` |
| Category | One of: Apps for Software Teams / Business Teams / **Specialized Industries** | DONE: **Apps for Specialized Industries** (trade compliance, manufacturing supply chains) |
| Installation link | "must be capable of being successfully installed in a judge's test environment via an installation link"; created via Developer console › Distribution › Sharing, **after a production deploy** | **BLOCKED** (login) |
| Runs as shown | "must function as depicted in the video and/or expressed in the text description" | Partly: everything except the live Rovo chat has run (TEST-LOG rows 1–35). **BLOCKED** for Rovo |
| Video length | "should be less than five (5) minutes. Judges are not required to watch beyond five minutes" | DONE: v1 is 2:30 |
| Video footage | "should include footage that shows the Project functioning on the device for which it was built" | v1 shows the local harness, verifier and terminal; the Jira/Rovo footage goes in the reserved slot. **BLOCKED** |
| Video hosting | "must be uploaded to and made publicly visible on **YouTube**" (YouTube only in 2026) | TODO after the Rovo scene is cut in (or upload v1 now as unlisted draft, switch to public later) |
| Trademarks / music | "must not include third party trademarks, or copyrighted music or other material unless the Entrant has permission" | DONE: no music, no logos; "Jira", "Rovo", "Atlassian" appear only as plain-text names of the sponsor's platform. Keep Atlassian logos and other companies' marks out of the Rovo scene except the Jira UI itself |
| AI / synthetic voice | **No rule on synthetic voice or AI-generated content** in the 2026 rules or overview | v1 uses Google Cloud TTS (Charon, Chirp 3 HD), **disclosed** on the title card, end card and in the Devpost text |
| Language | All materials in English (or English translation) | DONE |
| Text description | Features and functionality; "Explain how your project meets the main technology requirement" | DONE: `~/Desktop/CBAMVault-Devpost-FINAL.md` |
| Instructions | "Detailed instructions … for all configuration steps" for the judge's environment | DONE in Devpost text + `docs/DETAILS.md`; add the install link once it exists |
| Bonus: Best Agents | Forge app with `rovo:agent`, `rovo:agentConnector`, or reusable `rovo:skill` + `rovo:action` that other agents can invoke | Eligible by manifest (agent + skill + 10 actions). Live run **BLOCKED** |
| Bonus: Best app with Atlassian MCP | Forge app exposing tools via the Atlassian MCP server with `rovo:mcp`; may add open-source `skill.md` | Eligible by manifest (`rovo:mcp`, `skill.md` in repo). Live run **BLOCKED** |
| Bonus: Teamwork Graph | Connects data into or consumes the TWG API | Not entered (no TWG read/write) |
| Bonus: Marketplace | Published or submitted for listing; link to listing or review ticket | Not entered (a listed app cannot be shared by installation link) |
| Prize limit | One Grand Prize + one Bonus Prize per submission | Select both bonus prizes; at most one can be won |
| Original work, open source | Own work; open-source use allowed under its licences | DONE: MIT repo, dependency licences are MIT/ISC/Apache |
| Modifications | No changes after the deadline, except removing infringing/PII material if Devpost permits | Submit early (target 20 Dec) |

Judging (Stage 2, 20 % each): Technological Implementation, Design, Potential Impact, Innovation/Idea, **Presentation**
("Does the video clearly demonstrate the project working end-to-end?"). Stage 1 is pass/fail on fit and use of the
required APIs: the production install link and Jira footage protect this.

## 2. Devpost form fields

Standard Devpost fields (the hackathon-specific questions only show after "Enter a submission"; the ones below follow
the rules' "What to Submit" list). Text for every field: `~/Desktop/CBAMVault-Devpost-FINAL.md`.

| Field | Status |
|---|---|
| Project name, elevator pitch (≤ 200 chars) | DONE |
| Thumbnail (3:2, ≤ 5 MB) | TODO: `docs/screenshots/45-bill-after-signed-passports.jpg` cropped 3:2, or a frame of the title card |
| About the project (Markdown) | DONE |
| Built with (tags) | DONE |
| "Try it out" links: code repository | DONE: https://github.com/ozgundoganbatuhan-lang/compass-forge |
| Image gallery (≤ 5 MB each, captions) | DONE: list + captions ≤ 140 chars in the Devpost file |
| Video demo link (YouTube, public) | **BLOCKED** (final cut needs the Rovo scene) |
| Category | DONE: Apps for Specialized Industries |
| Bonus prizes + write-ups | DONE (Best Agents, Best app with Atlassian MCP); wording says live status honestly. Update after the live run |
| Installation link | **BLOCKED** |
| Testing instructions for judges | DONE (Devpost file "Testing instructions") |
| How it meets the main technology requirement | DONE |

## 3. Assets

| Asset | Path | Status |
|---|---|---|
| Video v1 (2:30, narrated, harness + verifier + official check, ~20 s reserved Rovo slot at 1:16–1:36) | `docs/video/final/cbam-v1.mp4` (not in git) | DONE |
| YouTube copy ≤ 9.5 MB | `docs/video/final/cbam-v1-yt.mp4` (8.9 MB, not in git) | DONE |
| Subtitles | `docs/video/final/cbam-v1.srt` (not in git); upload to YouTube as English captions | DONE |
| Scene script + Rovo-slot replacement narration | `docs/video/cbam-v1-script.md` | DONE |
| Judge brief | `docs/CBAMVault-Judge-Brief.pdf` | DONE |
| Screenshots | `docs/screenshots/` (fictional data, "Demo Admin" only) | DONE |

Video checks done on v1: length 2:30; no silence > 1 s (ffmpeg `silencedetect -40 dB / 0.95 s`: none); frames checked every
15 s; no logos, no music, no real person names (suppliers are "… (FICTIONAL)"); the harness banner ("LOCAL HARNESS …
not Atlassian Rovo") stays in view; 0 network requests outside localhost/file during recording; synthetic voice
disclosed on screen.

## 4. After `forge login` (BLOCKED items, in order)

1. **BLOCKED** `forge site provision` → the Codegeist dev site (Jira + Rovo Enterprise; our earlier sites had no Rovo).
2. **BLOCKED** `forge deploy -e production` and `forge install --demo-site -e production` (or `--site <url>`).
3. **BLOCKED** Developer console › CBAMVault for Jira › Distribution › Sharing → copy the installation link (generating a new
   link disables the old one; do it once).
4. **BLOCKED** Live Rovo run: `node scripts/live-demo.mjs keys|seed`, Rovo chat → "Cut our CBAM bill for project = KAN" →
   yes → `answer --all --every 8`; record ~20 s; display name must show as **Demo Admin**.
5. **BLOCKED** MCP check: call one tool through `https://mcp.atlassian.com/forge/<appId>` from a third-party client with
   `skill.md`; note the result in `docs/TEST-LOG.md`.
6. **BLOCKED** Cut the Rovo footage into 1:16–1:36 (replacement narration clip `rovo_live` is ready), re-render, upload to
   YouTube (public), add English captions.
7. **BLOCKED** Update the "Rovo and MCP status" paragraph in the Devpost text from "not yet live" to what actually ran.
8. TODO: Devpost: paste fields, upload gallery, add install link + video URL, select category + 2 bonus prizes, **Submit**
   (not only "Save draft").
