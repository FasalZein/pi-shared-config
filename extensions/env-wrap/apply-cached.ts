// Run by the shell hook of core.ts for a cd target that prepare() did not see
// (a computed cd): print the exports of a fresh env-wrap cache entry on stdout,
// or a note on stderr. It never runs direnv. Usage: apply-cached.ts <stateDir> <envrc>
import { EnvWrap } from "./core.ts";

const [stateDir, envrc] = process.argv.slice(2);
const r = new EnvWrap({ stateDir }).cached(envrc, process.env);
if ("note" in r) process.stderr.write(r.note + "\n");
else process.stdout.write(r.script + "\n");
