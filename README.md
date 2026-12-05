# pi-shared-config

This repository restores a portable, secret-free Pi setup. It contains settings, agents, prompts, themes, selected extensions, and skill records.

## Install

Install Git, Node.js, `npx`, Python 3, and Pi. Then run one command:

```bash
curl -fsSL https://raw.githubusercontent.com/FasalZein/pi-shared-config/main/install.sh | bash
```

The installer copies the configuration to `~/.pi/agent`. It installs or updates the nine packages when Pi is available. Only `pi-subagents` is pinned, to the `feat/context-rework` branch; every other package takes the latest version on each setup run. It also copies the local extensions in `extensions/` for automatic local discovery, and the tools in `bin/`.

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
- `env-wrap/` replaces the built-in `bash` tool with the same tool plus a spawn hook. Each call runs in the direnv or devenv environment of the worktree it runs in. It does nothing in a directory without an `.envrc`. When `direnv` is not installed, the command still runs with the plain environment, and a note on stderr says that the `.envrc` did not load. `scripts/env-wrap-test.ts` checks both cases. It also hides the values of secret environment variables (`env-wrap/secrets.ts`) and stops the background jobs of a session when the session ends (`env-wrap/jobs.ts`). `env-wrap/apply-cached.ts` is a helper that the wrapper runs to apply a cached environment.
- `base64-scrub.ts` replaces long base64 runs and known secret values in tool results.
- `pi-docs-hint.ts` adds a one-time hint that points an agent at the Pi docs when it reads Pi's compiled code.
- `ts-gate.ts` reports lint findings after an agent commit. It needs a `ts-gate` command on `PATH`, which this repository does not ship; without it, the extension does nothing.
- `morph-indicator.ts` replaces the working indicator with an animated shape.

`extensions/lib/env.ts` holds helpers that two extensions import; Pi does not load it as an extension. `env-wrap/shell-segments.ts` is the command parser from the live `shell-guard.ts`. The sync extracts it, and `env-wrap` and `ts-gate.ts` import it from there, so `shell-guard.ts` itself (host policy for shell commands) stays out of this repository. `scripts/check-config.py` checks that every relative import of a shipped extension resolves inside the repository.

The `eko24ive-pi-ask.json` file configures `pi-ask`; it is not an extension. The fork still reads it from this path.

`pi-grok-cli` supplies the `grok-cli` provider. A route remains enabled only when its provider is one of the three retained providers. A `grok-cli` model id must be nonempty and start with `grok-`. A model id on another retained provider must start with `claude-` or `gpt-`.

## Tools

`bin/` holds `wt`, `worktrees-landed`, `worktrees-idle`, `ralph-lane`, `pibg`, `review-lint`, `issue-update`, and the helpers in `lib/`. Setup copies them to `~/.pi/agent/bin` and keeps other files in that directory.

- The worktree tools need `git`. `gh` and `devenv` are optional: `wt` uses `gh` to check merged pull requests and `devenv` to stop the services of a finished worktree. Run `wt --help` for the commands.
- `ralph-lane <bundle> <repo>` sets up a Ralph lane from `templates/ralph-lane-template.md`; it needs `jq` and `wt`. The `pi-ralph-loop` package runs the lane. `ralph-lane --start` also opens the lane in a terminal pane and needs `herdr`, which this repository does not ship; without `--start`, it prints the commands to run yourself.
- `pibg start <name> -- <command>`, `pibg wait <name>`, and `pibg stop <name>` run and stop named background jobs of a Pi session. It needs `perl` and works only inside a Pi bash call, where `PI_SESSION_ID` is set.
- `wt land` records the issue update that a landing owes with `issue-update`, through `lib/run-bounded`. `issue-update` keeps its records in `~/.pi/artifacts/issue-updates` and uses `gh` for the subcommands that read GitHub. They need `bash` and `perl`.
- `review-lint <report>` checks that every P0 or P1 finding in a review report has a `Reachable` field.

Pi puts `~/.pi/agent/bin` on `PATH` for the `bash` tool of every agent session, so agents find the tools without setup. A normal terminal does not have it. To use the tools there, add this line to your shell profile:

```bash
export PATH="$HOME/.pi/agent/bin:$PATH"
```

## Models and credentials

The default model is `anthropic/claude-opus-5-5`. Enabled routes use a retained provider. The retained providers are `anthropic` (`pi-claude-auth`), `openai-codex`, and `grok-cli` (`pi-grok-cli`). `anthropic` and `grok-cli` come from retained packages. Pi itself supplies `openai-codex`: it has a built-in `openai-codex-responses` API and the ChatGPT login. The repository no longer installs `pi-codex-conversion`, so the `openai-codex` routes keep working through the built-in provider only. `grok-cli` routes use a nonempty model id that starts with `grok-`. Other retained routes use a model id that starts with `claude-` or `gpt-`. Subagents route all GPT work through `openai-codex`. The sync moves the owner's personal `cpa` routes to `anthropic` (Claude) and `openai-codex` (GPT), and keeps one copy of each route. Personal providers, including `kiro`, `cpa`, `gnrt`, `explabs`, `zai`, `opencode-go`, `9router`, `cursor`, and `cloudflare-workers-ai`, are removed.

Use the normal Pi login flow for Anthropic and OpenAI Codex. Use the `pi-grok-cli` login for Grok. This repository does not store credentials.

## Skills

Setup restores the shared skill lock with `npx skills@1.9.0 experimental_install`, into `~/.agents/skills`. The skills CLI is pinned, because its lock format can change. The shipped `skills/.skill-lock.json` is the global lock format (version 3), and `experimental_install` reads only a project lock (version 2), so setup first converts it with `scripts/skill-lock-to-local.py`. The conversion keeps each skill's source, folder, and pinned commit. Skills without a pinned commit take the newest upstream version. The sync pins the three adapted skills (`to-spec`, `to-tickets`, `setup-matt-pocock-skills`) to the upstream commit whose folder matches the lock, because the adaptation accepts only that upstream copy. `pencil-design` is now named `pen-design` upstream; the conversion keeps the local name. Setup then restores all recorded skill links.

Setup runs `pi update --extensions` with `PI_CODING_AGENT_DIR` set to the target folder, so a value inherited from a running Pi session cannot send the package install to another folder.

The lock includes the current 24 Matt Pocock skills. It includes `grill-me`, which remains command-only. Models cannot invoke it automatically.

The setup also restores the research auxiliary set. This set includes standards, history, documentation, search, browsing, conversion, and technical-writing skills. All skills named by retained subagents are present through the lock, the link manifest, selected packages, or the local skills `build-rules`, `data-plane`, `msw`, `browser-checks`, `agentsmd`, `find-standards`, and `pi-session-reader`. Agents inject `build-rules` and `data-plane`. Every skill link resolves on a new machine: its skill is in the lock. The sync stops when the live setup has a link that the lock cannot restore, until the link is added to `VENDORED_SKILLS` or `EXCLUDED_LINKS` in `scripts/sync-from-live.sh`. Setup replaces an old link at a local skill path before it copies the local skill.

The retired `to-prd` and `to-slices` links are not restored. Neither is the retired 1Password skill `2password`: secrets on the owner's Mac live in Deadbolt, whose local `deadbolt` skill (`~/.agents/skills/deadbolt`, linked from `~/.pi/agent/skills/deadbolt`) has no lock source and stays a host-only link that the sync excludes.

## Local skill adaptations

Canonical specifications are repository files. Delivery tickets are GitHub issues. Upstream `to-spec`, `to-tickets`, and `setup-matt-pocock-skills` publish specifications as issues, so this repository adapts them.

The shared store `~/.agents/skills` keeps the only active copy. Pi skill links still point to it. `skill-adaptations/` holds, for each changed file, the supported upstream copy and the adapted copy. `skill-adaptations/manifest.json` records the upstream source, path, and folder hash. The skill lock keeps the upstream hash, so it does not describe the adapted content.

Setup applies the adaptations after the skill restore. To check or reapply them without a full setup, run:

```bash
python3 scripts/skill-adaptations.py check
python3 scripts/skill-adaptations.py apply
```

`apply` replaces a file only when it equals the supported upstream copy or a recorded prior adapted copy. Prior adapted copies live in `skill-adaptations/prior-adapted/` and are listed under `priorAdapted` in the manifest; they let `apply` upgrade an older adaptation. A second run changes nothing. If any file differs from both copies, `apply` changes no file and fails. Then copy the new upstream file to `skill-adaptations/upstream/`, port the change to `skill-adaptations/adapted/`, and run `npm run verify`. A skill that is not installed is skipped and reported; `check` fails until it is adapted.

Skill updates outside setup, for example `npx skills update`, can overwrite the adapted files. Setup and these commands cannot intercept every installer. Run `check` after such an update.

## Configuration behavior

On a new machine, setup copies `models.json` and `settings.json`. Setup overwrites `trust.json` on every run, also on an existing machine, with the repository copy, which is empty: the folders that the owner trusts do not exist on another machine. Add your trusted folders again after each setup run. On an existing machine, setup preserves other personal settings but replaces these managed fields:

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

The sync reads the active local setup. It refreshes the ten live agent definitions, `AGENTS.md` (without lines about this Mac or tools the repository does not ship), `APPEND_SYSTEM.md`, model data, the local extensions, the tools in `bin/`, the local skills, the docs that agents read by path, the skill lock, and skill links. In agent files it replaces local package checkouts with their git packages, removes the host-only extensions listed in `NOT_SHIPPED_EXTENSIONS` in `scripts/normalize-config.py` (`shell-guard.ts`, `request-telemetry`), and moves personal model routes to retained providers. Any other local extension in an agent stops the sync with its path. It also removes private project names and owner report paths from comments in the shipped tools and extensions. The tests `scripts/wt-test.ts`, `scripts/worktrees-test.ts`, `scripts/env-wrap-test.ts`, `scripts/pi-tps-test.ts`, `scripts/pibg-test.ts`, and `scripts/review-lint-test.ts` are copies of the live tests that the sync does not touch; `scripts/pibg-test.ts` retries its folder cleanup, because a job's exit monitor can still write while the folder is removed. It then reapplies the exact package list and the provider and model policy. It never changes installed live files. It does not change `skill-adaptations/`.

The skills of the private `FasalZein/pi-pstack` repository restore from its public mirror `FasalZein/pstack-skills`, which holds only the `skills/` folder and the license. The sync points those lock entries at the mirror's current commit, and it fails when a live skill differs from the mirror. Then republish the mirror and sync again:

```bash
./scripts/publish-pstack-mirror.sh
./scripts/sync-from-live.sh
```

`publish-pstack-mirror.sh` needs `gh` logged in with read access to `pi-pstack` and push access to `pstack-skills`. It copies only `skills/` and `vendor/pstack/LICENSE` (as `LICENSE`), keeps the mirror's `README.md`, and pushes a commit only when the files changed. Before it commits, the copied tree must pass `scripts/scan-secrets.py` and `scripts/private_names.py` and hold no symlink; otherwise it pushes nothing. For a dry run, set both `PSTACK_SOURCE_URL` and `PSTACK_MIRROR_PUSH_URL`; with only one set, the script refuses to run.

`scripts/private_names.py` checks every text file of this repository (as part of `scripts/check-config.py`) for the names of the owner's private projects. It stores them as hashes, which keeps a removed name from coming back but does not keep it secret. `scripts/check-config.py` rejects a `pi-pstack` source in the shipped lock.

The sync excludes the retired `to-prd` and `to-slices` links, the retired `2password` link and the host-only `deadbolt` link. It keeps the repository version of `docs/workflow.md`.

## Verify

Run:

```bash
npm run verify
```

Verification runs the secret scan, checks package and model policy, checks agent routes, skills, and the `~/.pi/agent` paths that agents name, runs the skill adaptation tests, `scripts/skill-gate-test.ts`, and the worktree and env-wrap tests, and runs setup in an isolated home directory. The smoke test disables package, skill, and dependency network work.

The last step, `scripts/check-sources.py`, needs network. It checks that every source in the skill lock and every package in `settings.json` can be read without credentials, as on a colleague's machine: an anonymous `git ls-remote` for GitHub sources (including a pinned ref), and an HTTP request for other skill sources and npm packages.
