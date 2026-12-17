#!/usr/bin/env python3
"""The privacy scan for text this repository publishes: one rule set for check-config.py and the sync.

problems(text, relative) lists each host-only name, owner report path, record-id URL, local checkout path
(Markdown) and private name (scripts/private_names.py) in the text. check-config.py runs it over every
shipped folder; scripts/skill-adaptations.py pull runs it over a live edit before it copies it in.
"""

# Python 3.9 (macOS /usr/bin/python3) evaluates annotations at import without this.
from __future__ import annotations

import re

import private_names

HOST_ONLY_TOOL_TEXT = ("deadbolt", "Deadbolt", "1Password", "2password", "op://", "/Users/", "/home/", "darwin-rebuild")
# An owner report path (a .md file under ~/.pi/artifacts) means nothing on another machine.
OWNER_REPORT = re.compile(r"~/\.pi/artifacts/[^\s()`'\"]+\.md")
# A record id in a URL (a regulator register entry, an account page) can identify a firm or a person.
RECORD_ID_URL = re.compile(r"https?://[^\s\"'`)]+[?&]id=[A-Za-z0-9]{8,}")
# A checkout on the machine the sync ran on.
LOCAL_CHECKOUT = re.compile(r"~/Dev/|\$HOME/Dev/")


def problems(text: str, relative: str, private: bool = True) -> list[str]:
    found = [f"{relative} names a host-only item: {phrase!r}" for phrase in HOST_ONLY_TOOL_TEXT if phrase in text]
    found += [f"{relative} cites an owner report path: {report}" for report in OWNER_REPORT.findall(text)]
    if RECORD_ID_URL.search(text):
        found.append(f"{relative} has a URL with a record id")
    if relative.endswith(".md") and LOCAL_CHECKOUT.search(text):
        found.append(f"{relative} names a local checkout path (~/Dev/...)")
    if private:
        found += [f"{relative} names a private project or name ({digest})" for digest in private_names.text_hits(text)]
    return found
