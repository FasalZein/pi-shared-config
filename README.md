# pi-shared-config

This repository restores a portable, secret-free Pi setup. It contains settings, agents, prompts, themes, selected extensions, and skill records.

## Install

Install Git, Node.js, `npx`, Python 3, and Pi. Then run one command:

```bash
curl -fsSL https://raw.githubusercontent.com/FasalZein/pi-shared-config/main/install.sh | bash
```

The installer copies the configuration to `~/.pi/agent`. It installs or updates the nine packages when Pi is available. Only `pi-subagents` is pinned, to the `feat/context-rework` branch of the owner's fork: the shipped agents rely on it (root-only instruction blocks, the run clock and time budget, timeouts), and upstream may not run them. Every other package takes the latest version on each setup run. It also copies the local extensions in `extensions/` for automatic local discovery, and the tools in `bin/`.

Setup moves an existing `extensions` directory to a timestamped backup. It then installs the retained local extensions into a new directory.

## Retained extensions

The package list contains only these items:

- `git:github.com/edxeth/pi-claude-auth`;
- `git:github.com/edxeth/pi-better-skills`;
- `npm:pi-fancy-footer`;
- `git:github.com/edxeth/pi-ralph-loop`;
- `npm:pi-grok-cli`;
- `git:github.com/FasalZein/pi-subagents@feat/context-rework` (a fork; Pi reads the text after `@` as a git ref, here a branch);
- `git:github.com/FasalZein/pi-ask` (a fork that replaces `@eko24ive/pi-ask`);
- `git:github.com/FasalZein/pi-markdown-blocks`;
- `git:github.com/FasalZein/pi-emphasis-dev`.

The repository also keeps these local extensions:

- `pi-tps.ts` shows the token rate in the footer.
- `skill-gate.ts` limits the ambient skill catalog to a fixed visible set. A named child with `--no-skills`, `-ns`, or `--skill` keeps its explicit skill list. A continuation request still receives that same visible catalog. `scripts/skill-gate-test.ts` checks this behavior.
- `env-wrap/` replaces the built-in `bash` tool with the same tool plus a spawn hook. Each call runs in the direnv or devenv environment of the worktree it runs in. It does nothing in a directory without an `.envrc`. When `direnv` is not installed, the command still runs with the plain environment, and a note on stderr says that the `.envrc` did not load. `scripts/env-wrap-test.ts` checks both cases. It also hides the values of secret environment variables (`env-wrap/secrets.ts`: names ending in `_API_KEY`, `_TOKEN`, `_SECRET` or `_PASSWORD`, plus every name assigned in the env file that `PI_SECRET_NAMES_FILE` names, if set) and stops the background jobs of a session when the session ends (`env-wrap/jobs.ts`). `env-wrap/apply-cached.ts` is a helper that the wrapper runs to apply a cached environment.
- `base64-scrub.ts` replaces long base64 runs and known secret values in tool results.
- `pi-docs-hint.ts` adds a one-time hint that points an agent at the Pi docs when it reads Pi's compiled code.
- `ts-gate.ts` reports lint findings after an agent commit. It needs a `ts-gate` command on `PATH`, which this repository does not ship; without it, the extension does nothing.
- `morph-indicator.ts` replaces the working indicator with an animated shape.
- `shell-guard.ts` checks each bash command before it runs: it blocks destructive or policy-breaking commands (for example a recursive delete of home, `~/.pi` or a temp root, which it turns into `trash` when that is on `PATH`) and adds a note when it changes a command. It also holds the command parser that `env-wrap`, `ts-gate.ts` and `approval-notes.ts` import.
- `approval-notes.ts` adds report-only notes at a `git push`: a push the session was not approved for, and a pushed commit that changed a one-way-door path listed in `docs/one-way-doors.json`.
- `run-clock.ts` shows a sub-agent its run clock and time budget from the `pi-subagents` timeout variables.
- `background-runs/` (with `xstate`, which `package.json` lists and setup installs) runs long bash commands in the background: in an interactive main session, a command still running after 30 s (or at once with `background: true`) moves to the background, its end comes back as a message, and the `jobs` tool lists, shows, stops or waits for jobs. Its `wait` action returns a job's result and is meant only for a step that needs that result; otherwise the end message arrives by itself. A line under the input shows the jobs; an ended job stays on it until you open the panel or send a prompt. The jobs panel (alt+j, or the `/jobs` command) lists the jobs with the selected job's live output, and ctrl+alt+b moves every bash command running in the foreground to the background at once. The alt keys need the terminal to send Option as Meta: in macOS Terminal, Settings > Profiles > Keyboard > "Use Option as Meta key"; in iTerm2, Profiles > Keys > Left Option key: Esc+. After an update of the extension, restart a running pi: its engine survives `/reload`, so the new code runs on the old engine, and the extension says after `/reload` which features need the restart (running jobs are kept). Child agents and print runs (`pi -p`) keep foreground bash with a 120 s default limit. `shell-guard.ts` and `env-wrap` import its shared module. `bin/pibg` still ships, only for `proto-serve` and a dev server that the design agent shares (see Tools). `pibg-notify.ts` is gone from the live setup.

`extensions/lib/env.ts` holds helpers that several extensions import; Pi does not load it as an extension. `scripts/check-config.py` checks that every relative import of a shipped extension resolves inside the repository.

The `eko24ive-pi-ask.json` file configures `pi-ask`; it is not an extension. The fork still reads it from this path.

`pi-grok-cli` supplies the `grok-cli` provider. A route remains enabled only when its provider is one of the three retained providers. A `grok-cli` model id must be nonempty and start with `grok-`. A model id on another retained provider must start with `claude-` or `gpt-`.

## Tools

`agent-path/grep` is a grep swap for agents: `env-wrap` puts `~/.pi/agent/agent-path` first on `PATH` for agent bash calls only, and a recursive `grep` then lists candidate files with `rg` before the real grep prints the lines. `PI_GREP_SWAP=0` turns it off; without `rg` it runs the real grep.

`bin/` holds `wt`, `worktrees-landed`, `worktrees-idle`, `ralph-lane`, `pibg`, `review-lint`, `issue-update`, `proto-serve`, and the helpers in `lib/`. Setup copies them to `~/.pi/agent/bin` and keeps other files in that directory.

- The worktree tools need `git`. `gh` and `devenv` are optional: `wt` uses `gh` to check merged pull requests and `devenv` to stop the services of a finished worktree. Run `wt --help` for the commands.
- `ralph-lane <bundle> <repo>` sets up a Ralph lane from `templates/ralph-lane-template.md`; it needs `jq` and `wt`. The `pi-ralph-loop` package runs the lane. `ralph-lane --start` also opens the lane in a terminal pane and needs `herdr`, which this repository does not ship; without `--start`, it prints the commands to run yourself.
- `pibg start <name> -- <command>`, `pibg wait <name>`, and `pibg stop <name>` run and stop named background jobs of a Pi session; the agents use it only for `proto-serve` and a dev server to share, and other long commands go through the bash tool's background runs. It needs `perl` and works only inside a Pi bash call, where `PI_SESSION_ID` is set.
- `wt land` records the issue update that a landing owes with `issue-update`, through `lib/run-bounded`. `issue-update` keeps its records in `~/.pi/artifacts/issue-updates` and uses `gh` for the subcommands that read GitHub. They need `bash` and `perl`.
- `review-lint <report>` checks that every P0 or P1 finding in a review report has a `Reachable` field.
- `proto-serve start <folder>` serves a design prototype folder on 127.0.0.1 in the background (through `pibg`) and opens it in the browser. It needs `bun`. By default it also shares the page on a Tailscale network and pushes the link to a phone (`moshi-hook`); the shipped design agents call it with `--no-share --no-push` (a sync rule adds them), which a host with Tailscale can drop.

Pi puts `~/.pi/agent/bin` on `PATH` for the `bash` tool of every agent session, so agents find the tools without setup. A normal terminal does not have it. To use the tools there, add this line to your shell profile:

```bash
export PATH="$HOME/.pi/agent/bin:$PATH"
```

## Models and credentials

The default model is `anthropic/claude-opus-5-5`. Enabled routes use a retained provider. The retained providers are `anthropic` (`pi-claude-auth`), `openai-codex`, and `grok-cli` (`pi-grok-cli`). `anthropic` and `grok-cli` come from retained packages. Pi itself supplies `openai-codex`: it has a built-in `openai-codex-responses` API and the ChatGPT login. The repository no longer installs `pi-codex-conversion`, so the `openai-codex` routes keep working through the built-in provider only. `grok-cli` routes use a nonempty model id that starts with `grok-`. Other retained routes use a model id that starts with `claude-` or `gpt-`. Subagents route all GPT work through `openai-codex`. The sync moves the owner's personal `cpa` routes to `anthropic` (Claude) and `openai-codex` (GPT), and keeps one copy of each route. Personal providers, including `kiro`, `cpa`, `gnrt`, `explabs`, `zai`, `opencode-go`, `9router`, `cursor`, `cloudflare-workers-ai`, `yeta`, and `refuseless`, are removed.

Use the normal Pi login flow for Anthropic and OpenAI Codex. Use the `pi-grok-cli` login for Grok. This repository does not store credentials.

## Skills

Setup restores the shared skill lock with `npx skills@1.9.0 experimental_install`, into `~/.agents/skills`. The skills CLI is pinned, because its lock format can change. The shipped `skills/.skill-lock.json` is the global lock format (version 3), and `experimental_install` reads only a project lock (version 2), so setup first converts it with `scripts/skill-lock-to-local.py`. The conversion keeps each skill's source, folder, and pinned commit. Skills without a pinned commit take the newest upstream version. The sync pins the four adapted skills (`to-spec`, `to-tickets`, `setup-matt-pocock-skills`, `research`) to the upstream commit whose folder matches the lock, because the adaptation accepts only that upstream copy. Setup then restores all recorded skill links.

Setup runs `pi update --extensions` with `PI_CODING_AGENT_DIR` set to the target folder, so a value inherited from a running Pi session cannot send the package install to another folder.

The lock includes the current 27 Matt Pocock skills. It includes `grill-me`, which remains command-only. Models cannot invoke it automatically.

The lock and the link manifest hold only the skills in scope (`skillScope` in `scripts/ship-lists.json`): the owner's own skills, the pi-pstack skills, Matt Pocock's skills, the formal verification and state machine skills (`hegeldev`, `statelyai`), and the third-party skills that a shipped agent, `AGENTS.md`, doc or skill names (the research set `context7`, `exa`, `firecrawl`, `tinyfish`, `convert-documents-to-markdown`; `thermo-nuclear-code-quality-review` for the reviewer; `grill-design` for the design agent; `agent-browser` for browser checks; `e2e` for the reviewer's flow files; `bird`, which `web` names). The sync drops every other lock entry and its link, and `scripts/check-config.py` fails on a lock entry outside the scope or a named skill that no shipped text names. Every skill a shipped agent names (its `skills:` and `inject-skills:` lines, `PI_VISIBLE_SKILLS`, `/skill:<name>`, "the <name> skill") is present through the lock, a link or a vendored copy; `check-config.py` checks this, and the sync removes a name or sentence about a skill it does not ship. Agents inject `build-rules` and `data-plane`. Every skill link resolves on a new machine: its skill is in the lock. The sync stops when the live setup has a link that the lock cannot restore, until the link is added to `vendoredSkills`, `excludedLinks` or `linkedCheckoutSkills` in `scripts/ship-lists.json`. The lock holds no local path: the sync drops the lock entry of a vendored skill and any other local-only entry, and `scripts/check-config.py` rejects a local source.

Vendored skills, copied from the live setup on each sync:

- the owner's workflow skills `build-rules`, `data-plane`, `browser-checks`, `msw`, `find-standards`, and `pi-session-reader`, and `agentsmd` (from `edxeth/agentsmd-skill`, MIT; its licence is added from `notices/`);
- the formal verification and state machine skills `create-formal-verification-skill`, `maintain-formal-verification-skill`, `statechart`, and `lean-check` (their only current copy is local; the public mirror is older or lacks them) and `implicit-to-explicit`. They need `everystate` (TLA+ through TLC, with Java) and Lean 4 with `lake` on the host, which this repository does not ship. `maintain-verification-skill`, `hegel`, `hegel-review`, and the XState skills restore through the lock;
- `web` (the deep research skill that `researcher` names), vendored because the live copy is newer than its public repository. It carries the `research/kinds` pages and `research/scripts` (arXiv search) that `researcher` reads, at `~/.pi/agent/skills/web/research/`; the sync copies them from beside the live skill and rewrites the agent's paths. Its bundled `xstate` code carries its notice in `THIRD-PARTY-NOTICES.md`.

Licence files that the live copies lack (`maintain-formal-verification-skill`, `agentsmd`, `web`, and the licence of the work `docs/break-review.md` adapts) live in `notices/` and are added on every sync.

`bird` restores through a lock entry that the sync writes from the live checkout of `edxeth/bird` (`linkedCheckoutSkills`); it needs the `bird` CLI. Setup replaces an old link at a local skill path before it copies the local skill.

The retired `to-prd`, `to-slices` and `2password` links are not restored, nor the host secret store's local skill, which has no lock source.

## Agents

All ten live agents ship. On a fresh machine each has what it names:

- `architect`, `github`, `scout`, `worker`, `reviewer`, `researcher-baseline`: the shipped extensions and their skills; no host tool beyond the ones listed under "What a new machine still needs".
- `researcher`: `web` (vendored, with its research pages and arXiv script), the research skills, and `find-standards`.
- `formal-verifier`: the vendored formal verification skills (`lean-check` at `~/.pi/agent/skills/lean-check`); it needs `everystate`, Java and Lean on the host.
- `design`: `design-craft`, `grill-design`, `browser-checks`, and `proto-serve` with `pibg`. The sync removes its steps for the owner's style library CLI and for iOS device checks, which need the owner's apps.
- `design-builder`: the same, without the iOS check sentence.

## Local skill adaptations

Canonical specifications are repository files. Delivery tickets are GitHub issues. Upstream `to-spec`, `to-tickets`, and `setup-matt-pocock-skills` publish specifications as issues, so this repository adapts them. `research` carries the owner's edit of the upstream skill: a numbered brief (focused or multi-angle, numbered deliverables, the primary-source rule, the report path) and the `web check <report>` step.

The shared store `~/.agents/skills` keeps the only active copy. Pi skill links still point to it. `skill-adaptations/` holds, for each changed file, the supported upstream copy and the adapted copy. `skill-adaptations/manifest.json` records the upstream source, path, and folder hash. The skill lock keeps the upstream hash, so it does not describe the adapted content.

Setup applies the adaptations after the skill restore. To check or reapply them without a full setup, run:

```bash
python3 scripts/skill-adaptations.py check
python3 scripts/skill-adaptations.py apply
```

`apply` replaces a file only when it equals the supported upstream copy or a recorded prior adapted copy. Prior adapted copies live in `skill-adaptations/prior-adapted/` and are listed under `priorAdapted` in the manifest; they let `apply` upgrade an older adaptation. A second run changes nothing. If any file differs from both copies, `apply` changes no file and fails. Then copy the new upstream file to `skill-adaptations/upstream/`, port the change to `skill-adaptations/adapted/`, and run `npm run verify`. A skill that is not installed is skipped and reported; `check` fails until it is adapted.

Every adapted `SKILL.md` carries the line `Local adaptation from pi-shared-config`. The owner edits `research` in the live store, so it is marked `"syncFromLive": true` in the manifest, and the sync runs `python3 scripts/skill-adaptations.py pull` before it changes any file. `pull`:

- stops when `skill-adaptations/` has uncommitted changes (a revert made there is committed first, so the sync cannot overwrite it);
- stops when the live skill lock names another upstream folder for any adaptation, or lacks one. So a skill update (for example `npx skills update`) of any of the four adapted skills, not only `research`, stops the sync until `skill-adaptations/` and the manifest are ported to the new upstream;
- for `research`, stops when the live folder is missing, or when a file other than `SKILL.md` was added, removed or changed against the pinned upstream folder (`skill-adaptations/upstream/research/` holds all of it; `.DS_Store` is ignored);
- takes a changed live `SKILL.md` only when it carries the marker line and passes the privacy scan of `scripts/privacy_scan.py`, the same rules `scripts/check-config.py` applies to every shipped folder, including `skill-adaptations/`;
- stops when the live copy equals the upstream text, or lacks the marker: most likely a skill update overwrote the edit, and `apply` restores it;
- leaves an earlier adapted version (from git history or the prior copy) in place and reports that the store is behind. A deliberate revert is an edit in `skill-adaptations/adapted/`, not a sync;
- records as the prior adapted copy the version on the published commit (`origin/main`, or `SKILL_ADAPTATIONS_PUBLISHED_REF`), so several syncs before a push still upgrade a machine installed from GitHub. Without a git checkout or a published commit it refuses a new edit.

The owner's unmarked 1,695-byte copy is the recorded prior copy, so `apply` upgrades it to the marked text.

The adapted, upstream and prior copies are Matt Pocock's MIT-licensed text (or derived from it); its licence ships in `skill-adaptations/licenses/mattpocock-skills.LICENSE`, and `check-config.py` requires a licence file for each adaptation source.

Skill updates outside setup, for example `npx skills update`, can overwrite the adapted files. Setup and these commands cannot intercept every installer. Run `check` after such an update.

## What a new machine still needs

Setup installs configuration, extensions, packages and skills. These host tools are not part of it:

- Required: Git, Node.js with `npm` and `npx`, Python 3, Pi, and network access; then the Pi logins for Anthropic and OpenAI Codex and the `pi-grok-cli` login.
- For the worktree and job tools: `perl`, `jq`, `gh` (logged in), and optionally `devenv` and `direnv`.
- For the grep swap: `rg`. For `shell-guard.ts`: `trash`, when a delete should go to the bin.
- For formal verification: `everystate`, Java (TLC), Lean 4 and `lake`. For lint findings after a commit: `ts-gate`.
- For browser checks: `agent-browser`. For `proto-serve`: `bun` (Tailscale and `moshi-hook` optional). For `bird`: the `bird` CLI. For `ralph-lane --start`: `herdr`.

## Configuration behavior

Setup replaces `models.json` on every run, also on an existing machine; when the old file differs, it is kept first as `models.json.backup-<time>` beside it, so copy your own providers back from there. The shipped settings enable only model ids that Pi 1.9.0 has built in. When the live settings enable a GPT model Pi does not know, the sync copies that model's definition into the `openai-codex` block of `models.json`, with no endpoint and no key. On a new machine, setup copies `settings.json`. Setup overwrites `trust.json` on every run, also on an existing machine, with the repository copy, which is empty: the folders that the owner trusts do not exist on another machine. Add your trusted folders again after each setup run. On an existing machine, setup preserves other personal settings but replaces these managed fields:

- `enabledModels`;
- `packages`;
- `extensions`.

The `grill-me` skill stays command-only. Use it only through its explicit command.

## Safe setup controls

Use these environment variables for an isolated or offline check:

```bash
RESTORE_MANAGED_SKILLS=false \
INSTALL_CONFIG_DEPENDENCIES=false \
INSTALL_PI_PACKAGES=false \
PI_AGENT_DIR=/tmp/pi-agent \
bash setup.sh
```

These controls prevent skill downloads, dependency installation, and Pi package network work.

## Update this repository

Run:

```bash
./scripts/sync-from-live.sh
```

The sync reads the active local setup. It refreshes the ten live agent definitions, `AGENTS.md` (without lines about this Mac or tools the repository does not ship), `APPEND_SYSTEM.md`, model data, the local extensions, the tools in `bin/`, the local skills, the docs that agents read by path, the skill lock, and skill links. In agent files it replaces local package checkouts with their git packages, removes the extensions listed under `notShippedExtensions` in `scripts/ship-lists.json` (herdr, Moshi, request telemetry, lane watcher, child ledger, the TUI wrappers and others, each with its reason), and moves personal model routes to retained providers. Any other local extension in an agent stops the sync with its path. It also removes private repository issue references, owner report paths, Markdown list items about the host secret store, and code comment lines that name a checkout on the owner's machine, in every shipped folder. Every list of shipped and left-out items lives in `scripts/ship-lists.json`; the sync, the normalizer, the checks, setup and the smoke test read it. The tests `scripts/wt-test.ts`, `scripts/worktrees-test.ts`, `scripts/env-wrap-test.ts`, `scripts/pi-tps-test.ts`, `scripts/pibg-test.ts`, `scripts/ralph-lane-test.ts`, and `scripts/review-lint-test.ts` are copies of the live tests that the sync does not touch; `scripts/pibg-test.ts` retries its folder cleanup, because a job's exit monitor can still write while the folder is removed. It then reapplies the exact package list and the provider and model policy. It never changes installed live files. It changes `skill-adaptations/` only through `pull`, for an adaptation marked `syncFromLive` (`research`, see "Local skill adaptations").

The pi-pstack skills restore from `FasalZein/pstack-skills`, a mirror of the `skills/` folder of `FasalZein/pi-pstack` with its licence. The sync points those lock entries at the mirror's current commit, and it fails when a live skill differs from the mirror. Then republish the mirror and sync again:

```bash
./scripts/publish-pstack-mirror.sh
./scripts/sync-from-live.sh
```

`publish-pstack-mirror.sh` needs `gh` logged in with read access to `pi-pstack` and push access to `pstack-skills`. It copies only `skills/` and `vendor/pstack/LICENSE` (as `LICENSE`), keeps the mirror's `README.md`, and pushes a commit only when the files changed. Before it commits, the copied tree must pass `scripts/scan-secrets.py` and `scripts/private_names.py` and hold no symlink; otherwise it pushes nothing. For a dry run, set both `PSTACK_SOURCE_URL` and `PSTACK_MIRROR_PUSH_URL`; with only one set, the script refuses to run.

The owner's private names never enter the repository. The sync and its checks read them from a host-only file, `PI_SHARED_CONFIG_PRIVATE` (default `~/.config/pi-shared-config/private.json`, which the sync never copies). It is JSON with three keys: `userName` (the login name in home paths), `privateNames` (private project, client and company names) and `privateRepos` (private repository names, matched only where they name a repository: `<owner>/<name>`, a GitHub URL, `<name>#<number>`, a path part after `Dev/` or `Worktrees/`; a live skill link with such a name is not restored, and issue references to such a repository are removed). `privateNames` are matched as bare words, so a distinctive repository name belongs in both lists. `scripts/private-config.example.json` shows the format with made-up names. Without the file the sync refuses to run. `npm run verify`, setup and the smoke test use the template's made-up names, so they work anywhere. `scripts/private_names.py` (part of `scripts/check-config.py`) checks every text file of the repository, scripts and README included, for these names. The sync also removes, in every shipped folder, record ids in example URLs, paths into checkouts on the owner's machine, and the agent sentences about skills and tools that do not ship (`agentLineDropWords`). `scripts/check-config.py` rejects a `pi-pstack` source in the shipped lock.

The sync excludes the links listed under `excludedLinks` and the links named like a private repository: retired skills, the host-only secret store skill, skills that need the owner's apps (`herdr-core`, `agent-ios`), `stack-setup` (the owner's stack), and skills whose author or licence is not established (`tigerstyle`, `emil-prototype`).

## Verify

Run:

```bash
npm run verify
```

Verification runs the secret scan, checks that every Python file compiles and every importable module imports under macOS's `/usr/bin/python3` (3.9; `scripts/python-compat-check.py`, `PYTHON_COMPAT` names another interpreter), checks package and model policy, checks agent routes, skills, and the `~/.pi/agent` paths that agents name, runs the skill adaptation tests, `scripts/skill-gate-test.ts`, and the worktree and env-wrap tests, and runs setup in an isolated home directory. The smoke test disables package, skill, and dependency network work.

The last step, `scripts/check-sources.py`, needs network. It checks that every source in the skill lock and every package in `settings.json` can be read without credentials, as on a colleague's machine: an anonymous `git ls-remote` for GitHub sources (including a pinned ref), and an HTTP request for other skill sources and npm packages.
