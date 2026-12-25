# Agent and repository rules

These rules apply to every contribution to this independent repository. All source, comments, UI labels, documentation, commit messages and PR descriptions are English.

## Start with the smallest required context

1. Read this file, [STATUS.md](STATUS.md), `VERSION`, and the latest PR/head/tag metadata. Use the closest directory's `AGENTS.md` for the task. Read only the files and evidence sections involved; don't reload the entire project or prior chat.
2. Keep STATUS.md compact (roughly 50 lines): verified findings, evidence locations, open blockers, next milestone. Update it once per completed milestone. Detailed evidence goes into the relevant technical document, not the status or PR.
3. For analysis, favor local scripts, disassembler address ranges, hashes, focused search, assertions and small JSON summaries. Never feed an entire proprietary image, full disassembly, raw logs or large test logs into a model. Save detailed findings in the appropriate reproducible audit; inspect only failures or selected anchors.
4. Work in cohesive milestones. Reuse earlier results and cache read-only source evidence during a task. Don't create commits or tags for trivial intermediate edits, tool retries, or progress updates.
5. Default to one coordinating agent. When permitted and materially useful, delegate genuinely independent work (e.g. isolated static analysis and host tests) with a short, explicit scope, source paths, acceptance tests and compact result; avoid duplicating context, competing edits, or repetitive investigation. Only use parallel agents for independent tasks. The coordinator integrates, verifies and publishes one milestone commit. No agent may perform device or protected-branch writes without the coordinator and owner authorization.
   Role definitions with model and effort defaults are in [.claude/agents/](.claude/agents/); the coordinator uses a mid-tier model at medium effort and runs at most three subagents at once. Each `CLAUDE.md` only imports the adjacent `AGENTS.md`; keep rules in `AGENTS.md`.
6. Use routine script/validation tools for deterministic work; reserve deep reasoning for unresolved architecture/electrical/protocol questions. Short progress and final reports: outcome, evidence/check results, blockers, commit/tag/PR and next step. Do not claim a percentage of model-usage savings.

## Repository layout and roles

- `hardware/`: verified electrical evidence, interface/architecture diagrams, explicit unknowns.
- `original/files/`: build IDs, hashes and file inventory; private local originals/dumps ignored. Exact firmware acquisition locations and source records are maintained in a separate restricted internal archive.
- `original/reverse-engineering/`: statically verified evidence, Python/Node tools and synthetic tests.
- `original/software-architecture/`: stock architecture from observed behavior and code paths.
- `esphome/porting/`, `esphome/reference/`, `esphome/software-architecture/`: design, reference YAML/C++ components and tests.
- `recovery/`: boot slot selection, restore design and acceptance.
- `STATUS.md` and `CHANGELOG.md`: concise current state and completed milestone records.

## Evidence and safety

Separate stock API observation, static exact-image evidence, synthetic tests, successful build, and physical hardware results. Unknown wiring, command semantics, app/FS integrity and wake/low-power behavior remain unknown. Do not send unknown commands, enable GPIO outputs on boot, emit unverified events, write/erase flash, reboot or deploy a production device without explicitly approved, recoverable hardware trials. Preserve all diagnostic guards. Build success does not authorize installation. No default test touches real hardware.

Do not upload manufacturer firmware, firmware acquisition locators (URLs, source names or catalog links), SDK binaries, private device dumps, original filesystem content, raw logs, secrets or private LAN/device identifiers. Preserve technical references and all required copyright and license attribution; record original acquisition sources exclusively in the restricted internal archive. Keep third-party licenses and attribution intact. MIT applies to the project's own code/documentation only.

## GitHub workflow (linear, immutable releases)

1. Read the newest PR, latest relevant branches/SHAs, VERSION, recent tags and affected docs before editing. If the latest PR is open, work in its existing head branch from its latest commit and update that PR. No new PR or branch unless the latest one is closed or the owner explicitly requests one.
2. For a new PR, start from the newest relevant project commit, use a short `feature/<topic>` branch and squash own intermediate edits into one final commit before opening the PR. For an already-open PR, append exactly one cohesive task commit when practical; preserve tagged ancestors. Never rewrite, rebase or force-push published/tagged history.
3. Each finalized milestone uses the next free `XX.XX.XX` VERSION, includes tests/docs/status/changelog, and receives an annotated immutable version tag by the workflow on that exact commit. Verify the tag object and target SHA. This publication-oriented development history starts at 00.00.02 after an explicitly authorized pre-release history rewrite. All subsequent tags are immutable. Source-history versions are recorded separately.
4. Verify expected head SHA before any ref update. On API failures reread actual state rather than retrying blindly. Before opening a new PR verify one commit against its actual base; for updates verify the parent is the prior actual head.
5. **Never change master, merge/close a PR, flash or deploy without explicit owner approval.** Use fast-forward integration when preservation of both exact tagged SHAs and linear history is required; ordinary merge commits or squash/rebase merge change that property. Expose a conflict rather than choosing an unapproved merge strategy.
6. PR descriptions contain a compact summary, versions, checks, risks, and links to the changelog/evidence; avoid appending duplicate full narratives. No passwords, raw logs or full disassembly.
7. Test only relevant components locally. CI runs on PR source changes (not both same-repo push and PR). Review the CI summary, fetch full logs only for a specific failure or a necessary numeric result. A pending check must be reported as pending; never claim it passed. No automated deployment.
