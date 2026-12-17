#!/usr/bin/env python3
"""Fail when a shipped Python file does not compile, or a module does not import, under the oldest python3
setup meets: macOS's /usr/bin/python3 (3.9). PYTHON_COMPAT names another interpreter.

Every Python file in the repository is compiled. A file is also imported when importing it runs no work: a
library module (no hyphen in its name) or a script whose work sits behind `if __name__ == "__main__"`.
"""

import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKIPPED = {".git", "node_modules", "__pycache__"}
interpreter = os.environ.get("PYTHON_COMPAT", "/usr/bin/python3")
if not Path(interpreter).is_file():
    raise SystemExit(f"python-compat-check: {interpreter} is missing; set PYTHON_COMPAT to the oldest python3 to support")

files = sorted(path for path in ROOT.rglob("*.py") if not SKIPPED & set(path.relative_to(ROOT).parts))
imported = [
    path for path in files
    if "-" not in path.stem or re.search(r'^if __name__ == "__main__":', path.read_text(), re.MULTILINE)
]
PROBE = r"""
import importlib.util, sys
compile_only, imports = sys.argv[1].split("\n"), sys.argv[2].split("\n")
failed = 0
for path in filter(None, compile_only):
    try:
        compile(open(path, encoding="utf-8").read(), path, "exec")
    except Exception as error:
        print(f"{path}: does not compile: {error}"); failed = 1
for path in filter(None, imports):
    folder = path.rsplit("/", 1)[0]
    sys.path.insert(0, folder)
    try:
        name = "compat_" + path.rsplit("/", 1)[1][:-3].replace("-", "_")
        spec = importlib.util.spec_from_file_location(name, path)
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module  # dataclasses look the module up while the class is built
        spec.loader.exec_module(module)
    except BaseException as error:
        print(f"{path}: does not import: {type(error).__name__}: {error}"); failed = 1
    finally:
        sys.path.remove(folder)
sys.exit(failed)
"""
version = subprocess.run([interpreter, "--version"], text=True, capture_output=True).stdout.strip()
result = subprocess.run(
    [interpreter, "-B", "-c", PROBE, "\n".join(map(str, files)), "\n".join(map(str, imported))],
    text=True, capture_output=True, cwd=ROOT / "scripts", stdin=subprocess.DEVNULL, timeout=120,
    env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
)
if result.returncode != 0:
    sys.stdout.write(result.stdout + result.stderr)
    raise SystemExit(f"python-compat-check: shipped Python fails under {interpreter} ({version})")
print(f"Python compatibility check passed: {len(files)} files compile and {len(imported)} import under {version}.")
