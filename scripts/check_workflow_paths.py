#!/usr/bin/env python3
"""Gate: a workflow's ``paths:`` filter must cover every file it depends on.

For every ``.github/workflows/*.yml`` that declares a ``paths:`` filter on
``push`` or ``pull_request``, this script collects the repository files the
workflow depends on and fails if any of them would not re-trigger it:

* the workflow file itself;
* every ``scripts/…`` / ``.github/…`` file the workflow names (``run:``
  lines, ``uses: ./…`` local actions);
* top-level config files it names (``.coveragerc``, ``requirements-dev.txt``,
  ``jscpd-baseline.json``, …);
* one level of transitive dependencies: ``lib_*.sh`` sourced by a referenced
  shell script, local ``scripts/*.py`` modules imported by a referenced
  Python script, ``scripts/*.py`` helpers a referenced shell script shells
  out to, and sibling ``scripts/*.mjs`` modules a referenced ``.mjs``
  imports.

A PR that edits only a delegated helper script must still run the CI that
exercises it (kubestellar/homebrew-tap#539, #566, #790). No third-party YAML
parser is needed: the extraction is line-based and deliberately conservative
(a token only counts when it names a file that exists in the checkout).

The two cross-language edge classes were added in kubestellar/homebrew-tap#830,
after the gate reported "OK" while two real trigger gaps were live on ``main``:
``brew-ci.yml`` ran ``verify_release_artifacts.sh``, whose shell-out
``"$PYTHON" "$REPO_ROOT/scripts/formula_parser.py" --triples`` was invisible
to the gate (so a PR touching only ``formula_parser.py`` skipped Homebrew CI's
artifact verification), and ``validate-formulae.yml`` ran
``jscpd-ratchet.mjs``, whose ``import … from './lib_emit_summary.mjs'`` was
equally invisible. Same regression class as #539/#566/#790, resurfacing
through dependency classes the gate did not model.

This file is the console-marketplace port of that gate (the owner accepted
the class ruling in kubestellar/homebrew-tap#790; the port's first run found
the live instance tracked in this repo's issue #1138: ``ts-unit-tests.yml``
invoking ``./.github/actions/checkout-console-pin`` from filters that omit
it). Two porting extensions over the homebrew-tap original:

* **directory references**: a workflow token that names a directory (a
  local action like ``./.github/actions/checkout-console-pin``, or a
  package dir like ``scripts/validate_marketplace_lib``) counts its whole
  subtree, and ``transitive_deps()`` reads only files, so a directory
  token cannot crash the scan (the original raised IsADirectoryError on
  one).
* **package imports**: ``from validate_marketplace_lib.checks_schema
  import …`` resolves to ``scripts/validate_marketplace_lib/checks_schema.py``
  (the original matched only bare module names, missing dotted imports).

This file is the kubestellar/docs port of that port (the same accepted
class ruling; the marketplace rollout comment on #790 names this repo's
instances). Three porting extensions over the marketplace original:

* **comment lines inside a paths: block**: this repository annotates its
  filter lists heavily (prettier-ratchet.yml opens both blocks with ~20
  lines of rationale), and the upstream list parser stopped at the first
  comment line, parsed the block as empty, and reported that workflow's
  own dependencies as uncovered - four false violations on this tree, all
  vanishing under the comment-skip fix in parse_path_filters().
* **TypeScript import edges**: the Internal Links job's gates are
  ``scripts/*.ts`` modules whose relative imports reach outside ``scripts/``
  (``check-internal-links-routes.ts`` beside the entry main,
  ``src/lib/sanitizeHtml.ts`` and ``src/lib/rewriteImagePaths.ts`` pulled
  in by the MDX compile sweep's helpers). A from/require-only model of
  ``.mjs`` dependencies cannot see them, so ``transitive_deps()`` gained a
  ``.ts``/``.tsx`` arm with TypeScript extension probing
  (``.ts``/``.tsx``/``.mjs``/``.cjs``/``.js``/``index.ts``).
* **dynamic ``import('…')``**: ``scripts/check-content-twins.mjs`` loads
  its twin-pair source through ``await import("./check-news-twins.mjs")``,
  which a from/require-only pattern misses; MJS_SPECIFIER_RE gained the
  dynamic form.

Usage: ``python3 scripts/check_workflow_paths.py [--root DIR]``
"""
from __future__ import annotations

import argparse
import os
import re
import sys
from pathlib import Path

WORKFLOW_DIR = ".github/workflows"
SCRIPTS_DIR = "scripts"
TRIGGERS = ("push", "pull_request")

PATHS_LINE_RE = re.compile(r"^(\s*)paths:\s*$")
LIST_ITEM_RE = re.compile(r"""^(\s*)-\s*['"]?([^'"#]+?)['"]?\s*(?:#.*)?$""")
KEY_LINE_RE = re.compile(r"^(\s*)([A-Za-z_][\w-]*):")
# Repo-relative paths a workflow may invoke or read.
REPO_PATH_RE = re.compile(r"(?<![\w/.-])(?:\./)?((?:\.github/[\w-]+|scripts)/[\w./-]+)")
# Root-level config files a workflow may read (`.coveragerc`, `foo.json`, …).
ROOT_FILE_RE = re.compile(
    r"(?<![\w/.-])(\.?[\w-]+(?:\.(?:txt|json|in|toml|cfg|ini|yml|yaml)|rc))(?![\w/.-])"
)
COMMENT_RE = re.compile(r"(^|\s)#.*$", re.M)
LIB_SOURCE_RE = re.compile(r"\b(lib_\w+\.sh)\b")
PY_IMPORT_RE = re.compile(r"^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w.]+))", re.M)
# A `scripts/…py` token a shell script executes. REPO_PATH_RE cannot be
# reused here: its `(?<![\w/.-])` lookbehind keeps workflow-body prose
# honest, but the live instance of this edge spells the path as
# `"$REPO_ROOT/scripts/formula_parser.py"` (#830), where the `/` before
# `scripts` fails that lookbehind. This pattern only rejects glued tokens
# (`fooscripts/x.py`); comment lines are stripped before the scan and a
# candidate only counts when it exists in the checkout, so prose in a
# stripped comment or a path to a missing file cannot create an edge.
SH_PY_PATH_RE = re.compile(r"(?<![\w-])(?:\./)?(scripts/[\w./-]+\.py)\b")
# `import … from '…'` / `require('…')` / dynamic `import('…')` specifiers in
# a scripts/*.mjs file. Only relative `.mjs` specifiers are captured;
# `node:*` builtins and package names never end in `.mjs`, so the existence
# filter in transitive_deps() is what rejects the rest. The dynamic form
# matters here: scripts/check-content-twins.mjs loads its twin-pair source
# through `await import("./check-news-twins.mjs")`, which a from/require-only
# pattern cannot see.
MJS_SPECIFIER_RE = re.compile(
    r"""(?:\bfrom\s+|\brequire\s*\(\s*|\bimport\s*\(\s*)['"]([^'"]+\.mjs)['"]"""
)
# `import … from "./x"` / `import x from "../src/lib/y"` in a scripts/*.ts
# gate (single or double quotes). Group 1 is the static-import form, group
# 2 the dynamic `import("…")` form. Only specifiers starting with ./ or ../
# count: bare names are packages and `node:*` is a builtin, neither of
# which can resolve to a repo file.
TS_SPECIFIER_RE = re.compile(
    r"""(?:\bfrom\s+["'](\.\.?/[^"']+)["']|\bimport\s*\(\s*["'](\.\.?/[^"']+)["'])"""
)
# A test runner a workflow's `run:` body invokes whose suite reads repo
# data files the earlier edges cannot see: `pytest tests/` is a command,
# not a file, so no REPO_PATH_RE/ROOT_FILE_RE token names the data roots
# the suite reads at test time (issue #1255: PR #1253 edited only
# `card-presets/` + `registry.json`, both outside python-unit-tests.yml's
# paths filter, and its two broken invariant arms merged un-run). Scoped
# to pytest deliberately: this repo's `node --test` suite reads
# workflow/runbook/script *sources* as drift pins, not the data roots
# the pytest invariants pin, so folding it in would model a dependency
# that does not exist.
TEST_RUNNER_RE = re.compile(r"\b(?:pytest|python\s+-m\s+pytest)\b")
# Module whose constants name the data roots the pytest suite reads
# (tests/repo_paths.py: DASHBOARDS / CARD_PRESETS / PRESETS / THEMES
# globs and REGISTRY_PATH). Resolved by runner_data_roots() below.
PYTEST_ROOTS_MODULE = "tests/repo_paths.py"
# Data roots the pytest suite reads directly (not through
# tests/repo_paths.py): the smoke-sample membership ratchet (#1117),
# the cards-locale title mirror, and the console-pin consistency
# golden. Keyed by runner so the map stays per-invocation explicit;
# values are repo-relative globs in GitHub paths-filter syntax.
RUNNER_READS: dict[str, list[str]] = {
    "pytest": [
        "e2e/console-render-smoke/smoke-sample.json",
        "web/src/locales/en/cards.json",
        ".github/actions/checkout-console-pin/action.yml",
    ],
}
# The node test runner (issue #1270): `node --test 'tests/**/*.test.mjs'`
# is a command, not a file, and the drift suites it runs (17 .test.mjs files
# under tests/ at the time of this comment) read workflow
# YAML, runbooks and README *sources* as their drift pins - the files whose
# PR shape is exactly the one the suites exist to gate. A workflow-file-only
# or runbook-only PR therefore skipped every one of them (the #1253
# failure mode's sibling direction). Matches the repo's invocation shapes
# (`node --test ...`, `node --experimental-test-coverage ... --test ...`):
# the `node` token followed by zero or more flags and then the literal
# `--test` flag, so the coverage flags between them do not break the match
# and a plain script invocation (`node scripts/x.mjs`) does not match.
NODE_TEST_RUNNER_RE = re.compile(r"\bnode\s+(?:--[\w-]+\s+)*--test\b")
# The vitest runner (issue #8186): `npx vitest run --coverage` is a
# command, not a file, and the drift suites it runs read the workflow
# tree and the gh-aw action-pin registry at test time through
# ``join(REPO_ROOT, ".github", "workflows")``-style construction -
# readdirSync over the directory plus reads of individual files - so
# neither the literal-read scan (_node_suite_reads) nor any workflow-body
# token names those roots. 18 suites under src/__tests__/ and scripts/
# read them (actions-lock-registry-drift, gh-aw-setup-contract-drift,
# aw-lock-body-hash-wiring, check-workflow-paths itself, ...). The live
# instance: the Dec-22 dependabot wave (#8157/#8158) bumped every
# gh-aw-actions/setup pin in seven workflow files, vitest.yml's filter
# skipped both PRs, and the #8151 drift guard first fired on the next
# push-side run - 11 hours of red main (issue #8173's incident). Matches
# the repo's invocation shape (`npx vitest run` optionally followed by
# flags such as --coverage): the `vitest` token after `npx`, with `run`
# or a flag between them, so a bare `npx vitest` (interactive watch,
# never a CI invocation) does not match.
VITEST_RUNNER_RE = re.compile(r"\bnpx\s+vitest(?:\s+(?:run|--[\w-]+))*\b")
# Data roots the vitest suite reads directly (issue #8186): the whole
# workflow directory (the drift suites readdirSync it and pin individual
# files' contents) and the gh-aw registry the actions-lock drift arm
# checks pins against. Explicit rather than scanned: the suites reach
# these through join() construction, which no literal scan can see (the
# same stance RUNNER_READS' pytest entries take for reads that go
# through no shared constant).
VITEST_READS: list[str] = [
    ".github/workflows",
    ".github/aw/actions-lock.json",
]
# The suite glob the runner invocation names (``tests/**/*.test.mjs``
# today); the source-read scan stays scoped to the files this pattern
# selects, so a suite the runner does not run cannot widen the edge.
# Python's ``Path.glob`` reads ``**`` as zero-or-more directories, so this
# selects the top-level suites the runner's globstar selects AND the ones
# nested under a ``tests/`` subdirectory - the same set
# ``node --test 'tests/**/*.test.mjs'`` collects. The single-``*`` form
# (issue #1279) scanned top-level files only, so a nested suite's source
# reads were invisible to the gate while the runner still ran it.
NODE_TEST_GLOB = "tests/**/*.test.mjs"
# `new URL('../x', import.meta.url)` / `readFileSync('../x', ...)` literals
# in a suite file: the repo-relative reads the node suites make. Only
# relative specifiers are captured (`node:*` and package names are not),
# and the existence filter in _node_suite_reads() rejects the rest.
URL_LITERAL_RE = re.compile(r"""(?:new URL|readFileSync)\(\s*['"](\.\.?/[^'"]+)['"]""")
# ``new URL(`../${var}`, ...)`` template prefixes: the literal directory a
# templated read resolves under. A prefix that normalizes to the repo root
# itself means the suite reads paths from a string array in the same file;
# _node_suite_reads() then scans that file's quoted array entries.
URL_TEMPLATE_RE = re.compile(r"""new URL\(\s*`(\.\.?/[^`$]*)\$\{""")
# Single-quoted string literals on their own line inside a suite file -
# the array-entry shape a repo-root template reads through
# (``sites: ['runbooks/x.md', ...]`` in closing-keyword-tracker-collision).
# MULTILINE so the ``^`` anchor matches at every line start, not only the
# file's first line.
ARRAY_ENTRY_RE = re.compile(r"^\s+'([\w./-]+)',\s*$", re.MULTILINE)


def glob_to_regex(pattern: str) -> re.Pattern[str]:
    """Translate a GitHub path-filter glob into a regex.

    ``**`` matches any characters including ``/``; ``*`` and ``?`` do not
    cross a path separator — the same rules GitHub applies to ``paths:``.
    """
    out = []
    i = 0
    while i < len(pattern):
        c = pattern[i]
        if pattern.startswith("**", i):
            out.append(".*")
            i += 2
            continue
        if c == "*":
            out.append("[^/]*")
        elif c == "?":
            out.append("[^/]")
        else:
            out.append(re.escape(c))
        i += 1
    return re.compile("^" + "".join(out) + "$")


def path_covered(path: str, patterns: list[str]) -> bool:
    """True when ``path`` matches the filter list (honouring ``!`` negations)."""
    covered = False
    for pattern in patterns:
        negate = pattern.startswith("!")
        regex = glob_to_regex(pattern[1:] if negate else pattern)
        if regex.match(path):
            covered = not negate
    return covered


def parse_path_filters(text: str) -> dict[str, list[str]]:
    """Return ``{trigger: [patterns]}`` for each ``paths:`` block under ``on:``.

    The owning trigger is the nearest preceding key with a shallower indent
    than the ``paths:`` line.
    """
    lines = text.splitlines()
    filters: dict[str, list[str]] = {}
    for idx, line in enumerate(lines):
        m = PATHS_LINE_RE.match(line)
        if not m:
            continue
        indent = len(m.group(1))
        trigger = None
        for prev in reversed(lines[:idx]):
            km = KEY_LINE_RE.match(prev)
            if km and len(km.group(1)) < indent:
                trigger = km.group(2)
                break
        if trigger not in TRIGGERS:
            continue
        items: list[str] = []
        for nxt in lines[idx + 1 :]:
            # A comment or blank line inside the block is not a terminator:
            # this repository annotates its filter lists heavily (e.g.
            # prettier-ratchet.yml opens both blocks with 20 lines of
            # rationale). The upstream port stopped at the first comment,
            # parsed the block as empty, and reported that workflow's own
            # dependencies as uncovered - four false violations on the
            # docs tree, all vanishing under this fix.
            if nxt.strip() == "" or nxt.lstrip().startswith("#"):
                continue
            im = LIST_ITEM_RE.match(nxt)
            if not im or len(im.group(1)) < indent:
                break
            items.append(im.group(2).strip())
        filters[trigger] = items
    return filters


def _existing(root: Path, candidates: set[str]) -> set[str]:
    found = set()
    for rel in candidates:
        rel = rel.rstrip("/.")
        target = root / rel
        if target.is_file():
            found.add(rel)
        elif target.is_dir():
            # A local action directory: any file under it should re-trigger.
            found.add(rel + "/")
    return found


def _mjs_import_deps(rel: str, specifiers: set[str]) -> set[str]:
    """Resolve ``.mjs`` import specifiers to repo-relative ``scripts/`` paths.

    ``'./x.mjs'``, ``'../x.mjs'`` and bare ``'x.mjs'`` specifiers resolve
    relative to the importing file's directory; only paths that normalize to
    something under ``scripts/`` are kept (an ``.mjs`` outside ``scripts/``
    cannot be a gate target anyway, and a specifier that escapes the repo
    root normalizes to a ``../`` path that is dropped here). Node builtins
    never match MJS_SPECIFIER_RE (only ``.mjs``-suffixed specifiers are
    collected), and anything that does not exist in the checkout is dropped
    by the caller.
    """
    base = os.path.dirname(rel)
    deps: set[str] = set()
    for spec in specifiers:
        # Pure string arithmetic (normpath), never a real-path resolve: the
        # caller owns the "only counts when it exists" rule.
        resolved = os.path.normpath(os.path.join(base, spec))
        if resolved.startswith(SCRIPTS_DIR + "/"):
            deps.add(resolved)
    return deps


def transitive_deps(root: Path, rel: str) -> set[str]:
    """Direct helpers a referenced script pulls in (one level only)."""
    deps: set[str] = set()
    target = root / rel
    # A directory token (e.g. a local action or a package dir named by a
    # workflow) has no body to scan; only files carry dependency edges.
    if not target.is_file():
        return deps
    body = target.read_text(encoding="utf-8", errors="replace")
    if rel.endswith(".sh"):
        deps.update(f"{SCRIPTS_DIR}/{name}" for name in LIB_SOURCE_RE.findall(body))
        # A shell-out like `"$PYTHON" "$REPO_ROOT/scripts/x.py"` (#830).
        # Comment lines must not count (a `# ... scripts/foo.py` mention in
        # prose is not a shell-out), so strip them the same way the
        # workflow-body scan in referenced_files() does.
        code = COMMENT_RE.sub(r"\1", body)
        deps.update(SH_PY_PATH_RE.findall(code))
    elif rel.endswith(".py"):
        for a, b in PY_IMPORT_RE.findall(body):
            name = a or b
            # `from pkg.mod import x` -> scripts/pkg/mod.py (dots become
            # path separators, the only spelling that can exist on disk);
            # `import mod` -> scripts/mod.py. Stdlib and third-party names
            # drop out via the is_file filter in the return statement.
            deps.add(f"{SCRIPTS_DIR}/{name.replace('.', '/')}.py")
    elif rel.endswith(".mjs"):
        # `import ... from './x.mjs'` / `require('./x.mjs')` (#830): resolve
        # the specifier against the importing file's directory.
        deps |= _mjs_import_deps(rel, set(MJS_SPECIFIER_RE.findall(body)))
    elif rel.endswith((".ts", ".tsx")):
        # `import ... from "./x"` / `from "../src/lib/y"` in a scripts/*.ts
        # gate: this repository's Internal Links job runs six TS/JS gates
        # whose helpers live outside scripts/ (check-internal-links-routes
        # beside the entry main, sanitizeHtml/rewriteImagePaths under
        # src/lib/, the versions table under src/config/). A relative
        # specifier resolves against the importing file's directory with
        # TS extension probing (.ts/.tsx/.mjs/.cjs/.js/index.ts); node
        # builtins (node:*) and package names carry no ./ or ../ prefix
        # and never match, and the existence filter in the return
        # statement rejects everything else.
        for m in TS_SPECIFIER_RE.finditer(body):
            spec = m.group(1) or m.group(2)
            base = os.path.dirname(rel)
            resolved = os.path.normpath(os.path.join(base, spec))
            for suffix in ("", ".ts", ".tsx", ".mjs", ".cjs", ".js", "/index.ts"):
                candidate = resolved + suffix
                if (root / candidate).is_file():
                    deps.add(candidate)
                    break
    return {d for d in deps if (root / d).is_file() and d != rel}


def _pytest_roots_constants(root: Path) -> list[str]:
    """Repo-relative paths ``tests/repo_paths.py`` names as data roots.

    The pytest suite's test-root constants are the repo's single
    definition of the data trees the suite reads (issue #582): the
    ``DASHBOARDS`` / ``CARD_PRESETS`` / ``PRESETS`` / ``THEMES`` globs
    and ``REGISTRY_PATH``. Rather than re-deriving that list here by
    hand (a second copy that drifts), this reads the same module the
    suite imports and expands its constants: a line shaped like
    ``DASHBOARDS = sorted((REPO_ROOT / "dashboards").glob("*/dashboard.json"))``
    yields the directory root ``dashboards``; ``REGISTRY_PATH =
    REPO_ROOT / "registry.json"`` yields the file ``registry.json``.
    Parsing is deliberately line-based and conservative, mirroring the
    gate's existing no-YAML-parser stance: only a constant assignment
    whose right side names exactly one repo directory or file counts,
    and the existence filter in the caller rejects the rest.
    """
    module = root / PYTEST_ROOTS_MODULE
    if not module.is_file():
        return []
    roots: list[str] = []
    body = module.read_text(encoding="utf-8", errors="replace")
    # `REPO_ROOT / "dashboards"` (a directory constant) and
    # `REPO_ROOT / "registry.json"` (a file constant).
    for m in re.finditer(r'REPO_ROOT / "([\w./-]+)"', body):
        rel = m.group(1)
        if "/" in rel:
            # A nested path (e.g. an e2e fixture): keep it only when it
            # exists as a file, so a moved constant cannot create a
            # permanent red herring.
            if (root / rel).is_file():
                roots.append(rel)
        else:
            roots.append(rel)
    return roots


def _node_suite_reads(root: Path) -> set[str]:
    """Repo-relative source paths the node test suites read as drift pins.

    Third half of the runner-reads edge (issue #1270): the
    ``tests/**/*.test.mjs`` drift suites (top-level and nested - the
    same set the runner's globstar collects, see ``NODE_TEST_GLOB``) read
    workflow YAML, runbooks and
    README sources at test time through ``new URL('../<path>',
    import.meta.url)`` and ``readFileSync`` literals. Rather than
    re-deriving that list by hand (a second copy that drifts), this
    scans the same files the runner's glob selects and resolves their
    read literals against each file's directory - the same
    ``read the suite's own definition`` stance
    ``_pytest_roots_constants`` takes for the pytest data roots.

    Parsing is deliberately line-based and conservative, mirroring the
    gate's existing no-YAML-parser stance:

    * only relative literals (``../x``, ``./x``) are captured; a
      ``node:*`` or package specifier never matches;
    * a template prefix (``new URL(`../.github/${name}`, ...)``) yields
      its literal directory, because every expansion of ``${name}``
      lives under it;
    * a template prefix that normalizes to the repo root itself means
      the suite reads paths from an array in the same file, so the
      scan additionally collects that file's single-quoted array
      entries (the ``sites:`` shape in
      closing-keyword-tracker-collision.test.mjs);
    * every candidate only counts when it exists in the checkout, so
      prose or a moved constant cannot create a permanent red herring;
    * a directory read (trailing ``/``) is normalized to the ``dir/``
      form the caller's coverage probe already handles for local
      actions, and the suites' own files under ``tests/`` are excluded
      (already covered by the workflow's ``tests/**`` filter).
    """
    reads: set[str] = set()
    suites = sorted(root.glob(NODE_TEST_GLOB))
    for suite in suites:
        body = suite.read_text(encoding="utf-8", errors="replace")
        # Resolve against the suite's repo-relative directory, not the
        # absolute path, so the collected set stays repo-relative.
        base = os.path.dirname(suite.relative_to(root).as_posix())
        repo_root_template = False
        for m in URL_LITERAL_RE.finditer(body):
            reads.add(os.path.normpath(os.path.join(base, m.group(1))))
        for m in URL_TEMPLATE_RE.finditer(body):
            candidate = os.path.normpath(os.path.join(base, m.group(1)))
            if candidate == ".":
                repo_root_template = True
                continue
            reads.add(candidate)
        if repo_root_template:
            for m in ARRAY_ENTRY_RE.finditer(body):
                reads.add(m.group(1))
    existing: set[str] = set()
    for rel in reads:
        if rel.startswith("tests/") or rel == "tests":
            continue
        target = root / rel
        if target.is_dir():
            existing.add(rel + "/")
        elif target.is_file():
            existing.add(rel)
    return existing


def runner_data_roots(root: Path, text: str) -> set[str]:
    """Data files a test runner invoked by ``text`` reads at test time.

    Three halves (issues #1255 and #1270) plus the vitest arm (#8186):
    the repo paths named by the pytest suite's own root constants
    (tests/repo_paths.py), the explicit ``RUNNER_READS`` map for the
    direct reads that go through no shared constant, the source paths
    the node test suites read as drift pins, and the workflow tree and
    gh-aw registry the vitest drift suites read through join()
    construction. All are returned as repo-relative paths; the caller's
    coverage probe treats a directory root as covering its subtree only
    via a ``dir/**``-style filter, so directory roots are normalized to
    the ``dir`` form the probe already handles for local actions.
    """
    roots: set[str] = set()
    if TEST_RUNNER_RE.search(text):
        roots.update(_pytest_roots_constants(root))
        roots.update(RUNNER_READS.get("pytest", []))
    if NODE_TEST_RUNNER_RE.search(text):
        roots.update(_node_suite_reads(root))
    if VITEST_RUNNER_RE.search(text):
        roots.update(VITEST_READS)
    return roots


def referenced_files(root: Path, workflow_rel: str, text: str) -> set[str]:
    """Files ``workflow_rel`` depends on, including itself."""
    text = COMMENT_RE.sub(r"\1", text)
    refs = _existing(root, set(REPO_PATH_RE.findall(text)))
    refs |= _existing(root, {t for t in ROOT_FILE_RE.findall(text) if "/" not in t})
    for rel in list(refs):
        if rel.startswith(SCRIPTS_DIR + "/"):
            refs |= transitive_deps(root, rel)
    # A test runner the workflow invokes reads repo data files at test
    # time (issues #1255 and #1270): those files must re-trigger the
    # workflow too. Directory roots already carry their trailing slash
    # from runner_data_roots(); normalize any doubled separator.
    for rel in runner_data_roots(root, text):
        target = root / rel
        if target.is_dir():
            refs.add(rel.rstrip("/") + "/")
        elif target.is_file():
            refs.add(rel)
    refs.add(workflow_rel)
    return refs


def check_workflow(root: Path, workflow_rel: str) -> list[str]:
    """Return human-readable violations for one workflow (empty = clean)."""
    text = (root / workflow_rel).read_text(encoding="utf-8")
    filters = parse_path_filters(text)
    if not filters:
        return []
    violations = []
    for rel in sorted(referenced_files(root, workflow_rel, text)):
        probe = rel + "action.yml" if rel.endswith("/") else rel
        for trigger, patterns in sorted(filters.items()):
            if not path_covered(probe, patterns):
                violations.append(f"{workflow_rel}: {trigger}.paths does not cover {rel}")
    return violations


def check_all(root: Path) -> list[str]:
    violations: list[str] = []
    wf_dir = root / WORKFLOW_DIR
    for path in sorted(wf_dir.glob("*.yml")) + sorted(wf_dir.glob("*.yaml")):
        violations.extend(check_workflow(root, os.path.relpath(path, root)))
    return violations


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--root", default=".", help="repository root (default: cwd)")
    args = parser.parse_args(argv)
    violations = check_all(Path(args.root).resolve())
    if violations:
        print("workflow path-filter gate: FAIL", file=sys.stderr)
        for line in violations:
            print(f"  {line}", file=sys.stderr)
        print(
            "\nAdd the missing files to the workflow's `paths:` filter(s) so a change "
            "to them re-runs the workflow.",
            file=sys.stderr,
        )
        return 1
    print("workflow path-filter gate: OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
