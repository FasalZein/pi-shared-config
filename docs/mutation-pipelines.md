# Mutation testing tools

Reference for the `hardener` agent's tool step, and for the one setup ticket that gives a repository its mutation tool (spec D14).

## The repository's mutation tool

A repository has a mutation tool when one of these is committed: a mutation tool in its declared dependencies with a config file (`stryker.config.*`, `[tool.mutmut]`, `.cargo/mutants.toml`, a PIT plugin block), or a script or CI step that runs one. Use that tool with its committed config. A tool that is only installed on this machine, or one you would add now, does not count: the hardener reports BLOCKED: no tool.

## Setup ticket

Each repository gets its mutation tool once, through a setup ticket. Title: `<repo>: add mutation tool`. The ticket adds the tool as a declared dependency, commits its config, adds one script that mutates a named file (`<script> <path>`) in incremental or differential mode, and proves it with one run on one file.

Ecosystem tools:
- JS/TS — StrykerJS with its vitest runner. **No Bun runner exists**; under Bun use Stryker's command runner with the repo's test command. Check the Stryker vitest runner's supported Vitest range against the repo's Vitest version before you choose it.
- JVM — PIT
- Python — mutmut or cosmic-ray
- Rust — cargo-mutants
- Go — gremlins, avito-tech/go-mutesting, or unclebob/mutate4go
- Multi-language fallback — trailofbits/mewt

A timeout counts as a kill only when the same tests pass on the unmutated code.
