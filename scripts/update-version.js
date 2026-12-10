#!/usr/bin/env node
/**
 * Updates src/config/versions/ with a new version entry.
 *
 * Usage:
 *   node scripts/update-version.js --project kubestellar --version 0.30.0 --branch docs/0.30.0 [--set-latest]
 *
 * Options:
 *   --project      Project ID (kubestellar, a2a, kubeflex, multi-plugin)
 *   --version      Version number (e.g., 0.30.0)
 *   --branch       Branch name for this version (e.g., docs/0.30.0)
 *   --set-latest   If provided, updates the "latest" label, branch, and currentVersion
 *
 * NOTE: src/config/versions/ is the single source of truth for version metadata.
 * Per-project version tables live in src/config/versions/data/{project}.ts; the
 * PROJECTS registry (and its currentVersion field) lives in
 * src/config/versions/lookup.ts. public/config/shared.json is generated from
 * these by scripts/generate-shared-config.ts (run automatically as the prebuild
 * step). This script still updates shared.json directly so that CI release
 * workflows remain self-contained, but the generate script is the canonical
 * mechanism for keeping the files in sync.
 */

const fs = require('fs');
const path = require('path');

// Parse command line arguments
const args = process.argv.slice(2);
const getArg = (name) => {
  const idx = args.indexOf(`--${name}`);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : null;
};

const project = getArg('project');
const version = getArg('version');
const branch = getArg('branch');
const setLatest = args.includes('--set-latest');

// Validate required arguments
if (!project || !version || !branch) {
  console.error('Usage: node update-version.js --project <project> --version <version> --branch <branch> [--set-latest]');
  console.error('');
  console.error('Required arguments:');
  console.error('  --project     Project ID (kubestellar, a2a, kubeflex, multi-plugin)');
  console.error('  --version     Version number (e.g., 0.30.0)');
  console.error('  --branch      Branch name (e.g., docs/0.30.0)');
  console.error('');
  console.error('Optional:');
  console.error('  --set-latest  Update "latest" label and currentVersion');
  process.exit(1);
}

// Project-specific version constant names
const versionConstants = {
  'kubestellar': 'KUBESTELLAR_VERSIONS',
  'a2a': 'A2A_VERSIONS',
  'kubeflex': 'KUBEFLEX_VERSIONS',
  'multi-plugin': 'MULTI_PLUGIN_VERSIONS',
  'kubestellar-mcp': 'KUBESTELLAR_MCP_VERSIONS',
  'console': 'CONSOLE_VERSIONS',
  'klaude': 'KLAUDE_VERSIONS'
};

// Project-specific data file names (src/config/versions/data/{file}).
const versionDataFiles = {
  'kubestellar': 'kubestellar.ts',
  'a2a': 'a2a.ts',
  'kubeflex': 'kubeflex.ts',
  'multi-plugin': 'multi-plugin.ts',
  'kubestellar-mcp': 'kubestellar-mcp.ts',
  'console': 'console.ts',
};

const constName = versionConstants[project];
if (!constName) {
  console.error(`Unknown project: ${project}`);
  console.error(`Valid projects: ${Object.keys(versionConstants).join(', ')}`);
  process.exit(1);
}

// Escape special regex characters to prevent regex injection
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Read the project's version data file (holds the {PROJECT}_VERSIONS table).
const dataFile = versionDataFiles[project];
const versionsPath = dataFile
  ? path.join(__dirname, '../src/config/versions/data', dataFile)
  : path.join(__dirname, '../src/config/versions/data', `${project}.ts`);
if (!fs.existsSync(versionsPath)) {
  console.error(`File not found: ${versionsPath}`);
  process.exit(1);
}

// Read the PROJECTS registry (holds currentVersion for each project).
const lookupPath = path.join(__dirname, '../src/config/versions/lookup.ts');
if (!fs.existsSync(lookupPath)) {
  console.error(`File not found: ${lookupPath}`);
  process.exit(1);
}

let content = fs.readFileSync(versionsPath, 'utf8');
const originalContent = content;
let lookupContent = fs.readFileSync(lookupPath, 'utf8');
const originalLookupContent = lookupContent;

console.log(`Updating ${project} to v${version}...`);
console.log(`  Branch: ${branch}`);
console.log(`  Set as latest: ${setLatest}`);

// Update latest label if setting as latest
let previousLatestVersion = null;
let previousLatestBranch = null;

if (setLatest) {
  // Extract current latest version before updating (to preserve as historical entry)
  const extractLabelRegex = new RegExp(
    `(?:export\\s+)?const ${constName}.*?latest:\\s*\\{.*?label:\\s*"v([\\d.]+) \\(Latest\\)"`,
    's'
  );
  const extractBranchRegex = new RegExp(
    `(?:export\\s+)?const ${constName}.*?latest:\\s*\\{.*?branch:\\s*"([^"]+)"`,
    's'
  );

  const labelMatch = content.match(extractLabelRegex);
  const branchMatch = content.match(extractBranchRegex);

  if (labelMatch && branchMatch) {
    previousLatestVersion = labelMatch[1];
    previousLatestBranch = branchMatch[1];
    // Only preserve if it's different from main (actual release)
    if (previousLatestBranch !== 'main' && previousLatestVersion !== version) {
      console.log(`  Previous latest: v${previousLatestVersion} (${previousLatestBranch})`);
    } else {
      previousLatestVersion = null;
      previousLatestBranch = null;
    }
  }

  // Update the "latest" entry's label to show the new version
  const latestRegex = new RegExp(
    `((?:export\\s+)?const ${constName}.*?latest:\\s*\\{.*?label:\\s*")v[\\d.]+( \\(Latest\\)")`,
    's'
  );

  if (latestRegex.test(content)) {
    content = content.replace(latestRegex, `$1v${version}$2`);
    console.log(`  Updated latest label to v${version}`);
  } else {
    console.warn(`  Warning: Could not find latest label pattern in ${constName}`);
  }

  // Update the "latest" entry's branch to point to the frozen version branch
  const latestBranchRegex = new RegExp(
    `((?:export\\s+)?const ${constName}.*?latest:\\s*\\{.*?branch:\\s*")[^"]+(")`,
    's'
  );

  if (latestBranchRegex.test(content)) {
    content = content.replace(latestBranchRegex, `$1${branch}$2`);
    console.log(`  Updated latest branch to ${branch}`);
  } else {
    console.warn(`  Warning: Could not find latest branch pattern in ${constName}`);
  }

  // Update currentVersion in the project config (lives in lookup.ts's PROJECTS registry)
  // Match both quoted and unquoted project keys in PROJECTS.
  const projectKeyPattern = `"?${escapeRegex(project)}"?`;
  const currentVersionRegex = new RegExp(
    `(${projectKeyPattern}:\\s*\\{.*?currentVersion:\\s*")([^"]+)(")`,
    's'
  );

  if (currentVersionRegex.test(lookupContent)) {
    lookupContent = lookupContent.replace(currentVersionRegex, `$1${version}$3`);
    console.log(`  Updated currentVersion to ${version}`);
  } else {
    console.warn(`  Warning: Could not find currentVersion for ${project}`);
  }

  // Keep the doc-drift test's latest-pair pin travelling with the repoint
  // (docs#7880). src/__tests__/version-branch-freeze-doc-drift.test.ts
  // pins the version config's `latest` entry to a literal label/branch
  // pair so the runbook's frozen-branch example cannot drift from the
  // config (docs#7730). A --set-latest run repoints the config, so without
  // this arm the very next sync PR is permanently red on "Run unit tests"
  // until a human bumps the pin by hand — the shape that fired live on the
  // 0.4.1 sync (#7877) and that #7776 had already proved for this script's
  // shared.json arm. Warn-and-continue on every miss (never fail the
  // sync): the drift test stays the gate; this arm only keeps the pin's
  // literal in step with the repoint it just made.
  const driftTestPath = path.join(
    __dirname,
    '../src/__tests__/version-branch-freeze-doc-drift.test.ts'
  );
  if (!fs.existsSync(driftTestPath)) {
    console.warn(`  Warning: ${driftTestPath} not found, skipping drift-test pin update`);
  } else if (!previousLatestVersion) {
    // First release (previous latest pointed at main) or unreadable
    // previous latest: nothing to rewrite the pin from.
    console.log('  No previous latest to re-pin the drift test against');
  } else {
    let driftTestContent = fs.readFileSync(driftTestPath, 'utf8');
    const driftTestOriginal = driftTestContent;
    // Inside the pin's regex literal the pair is written regex-escaped
    // (v0\.4\.0, docs\/console\/0\.4\.0); the runbook assertions in the
    // same test case use the plain pair and pin deliberately historical
    // facts, so only the escaped forms move. Matching against the
    // PREVIOUS latest pair (captured above) makes a re-run against an
    // already-repointed tree a no-op. Plain split/join, not regex: the
    // forms themselves contain regex metacharacters.
    const escapeRegexLiteralForm = (s) => s.split('.').join('\\.').split('/').join('\\/');
    const oldLabelForm = `v${escapeRegexLiteralForm(previousLatestVersion)} \\(Latest\\)`;
    const newLabelForm = `v${escapeRegexLiteralForm(version)} \\(Latest\\)`;
    const oldBranchForm = `"${escapeRegexLiteralForm(previousLatestBranch || '')}"`;
    const newBranchForm = `"${escapeRegexLiteralForm(branch)}"`;

    if (driftTestContent.includes(oldLabelForm)) {
      driftTestContent = driftTestContent.split(oldLabelForm).join(newLabelForm);
      console.log(`  Updated drift test's latest-pair pin label to v${version}`);
    } else {
      console.warn(
        `  Warning: Could not find the drift test's latest-pair pin label for v${previousLatestVersion} (skipping)`
      );
    }
    if (driftTestContent.includes(oldBranchForm)) {
      driftTestContent = driftTestContent.split(oldBranchForm).join(newBranchForm);
      console.log(`  Updated drift test's latest-pair pin branch to ${branch}`);
    } else {
      console.warn(
        `  Warning: Could not find the drift test's latest-pair pin branch for ${previousLatestBranch} (skipping)`
      );
    }
    if (driftTestContent !== driftTestOriginal) {
      fs.writeFileSync(driftTestPath, driftTestContent);
      console.log(`  ✅ Updated ${driftTestPath}`);
    } else {
      console.log(`  No changes needed for ${driftTestPath}`);
    }
  }
}

// Add version entry for previous latest (when setting new latest) or for non-latest versions
const versionEntryRegex = new RegExp(`"${escapeRegex(version)}":\\s*\\{`);
if (setLatest && previousLatestVersion) {
  // Add entry for the PREVIOUS latest version (so it remains accessible)
  const prevVersionEntryRegex = new RegExp(`"${escapeRegex(previousLatestVersion)}":\\s*\\{`);
  if (!prevVersionEntryRegex.test(content)) {
    const prevEntry = `  "${previousLatestVersion}": {
    label: "v${previousLatestVersion}",
    branch: "${previousLatestBranch}",
    isDefault: false,
  },`;

    const mainEntryRegex = new RegExp(
      `((?:export\\s+)?const ${constName}.*?main:\\s*\\{[^}]+\\},)`,
      's'
    );

    if (mainEntryRegex.test(content)) {
      content = content.replace(mainEntryRegex, `$1\n${prevEntry}`);
      console.log(`  Added historical entry for previous latest v${previousLatestVersion}`);
    }
  } else {
    console.log(`  Previous latest v${previousLatestVersion} already has an entry`);
  }
} else if (setLatest) {
  console.log(`  No previous latest to preserve (was pointing to main)`);
} else if (versionEntryRegex.test(content)) {
  console.log(`  Version ${version} already exists in ${constName}, skipping addition`);
} else {
  // Add new version entry after 'main' entry
  const newEntry = `  "${version}": {
    label: "v${version}",
    branch: "${branch}",
    isDefault: false,
  },`;

  // Find the main entry in the specific version constant and add after it
  const mainEntryRegex = new RegExp(
    `((?:export\\s+)?const ${constName}.*?main:\\s*\\{[^}]+\\},)`,
    's'
  );

  if (mainEntryRegex.test(content)) {
    content = content.replace(mainEntryRegex, `$1\n${newEntry}`);
    console.log(`  Added version entry for ${version}`);
  } else {
    // Fallback: try to add after latest entry
    const latestEntryRegex = new RegExp(
      `((?:export\\s+)?const ${constName}.*?latest:\\s*\\{[^}]+\\},)`,
      's'
    );

    if (latestEntryRegex.test(content)) {
      content = content.replace(latestEntryRegex, `$1\n${newEntry}`);
      console.log(`  Added version entry after latest for ${version}`);
    } else {
      console.error(`  Error: Could not find insertion point for new version`);
      process.exit(1);
    }
  }
}

// Write updated content
if (content !== originalContent) {
  fs.writeFileSync(versionsPath, content);
  console.log(`\n✅ Updated ${versionsPath}`);
} else {
  console.log(`\nNo changes needed for ${versionsPath}`);
}

if (lookupContent !== originalLookupContent) {
  fs.writeFileSync(lookupPath, lookupContent);
  console.log(`✅ Updated ${lookupPath}`);
} else {
  console.log(`No changes needed for ${lookupPath}`);
}

// Also update shared.json for dynamic version loading
const sharedJsonPath = path.join(__dirname, '../public/config/shared.json');
if (fs.existsSync(sharedJsonPath)) {
  console.log('\nUpdating shared.json...');
  const sharedConfig = JSON.parse(fs.readFileSync(sharedJsonPath, 'utf8'));
  // Snapshot everything except the generated timestamp so a no-op run
  // (all versions already present) leaves the file byte-for-byte untouched.
  // Otherwise the daily sync workflow sees a timestamp-only diff and opens
  // a PR that changes nothing.
  const sharedConfigSnapshot = (config) => JSON.stringify({ ...config, updatedAt: undefined });
  const sharedConfigBefore = sharedConfigSnapshot(sharedConfig);

  // Reorder this project's version map to the TS source's key order before
  // serializing (docs#7776). The mutations below add new keys with plain
  // assignment, which lands them at the END of the map, while the canonical
  // generator (generate-shared-config.ts) emits Object.entries order of the
  // TS source — the same file this run just edited, whose key sequence is
  // therefore authoritative for this write. Without the reorder, every run
  // that adds a key produces key-order drift that the shared-config drift
  // gate fails (the sync-console-release-versions PR goes red; the workflow
  // never runs the canonical generator, and it force-pushes, so a human
  // fixup does not survive the next daily run).
  const tsVersionKeyOrder = (() => {
    const decl = new RegExp(`(?:export\\s+)?const ${constName}[^=]*=\\s*\\{`);
    const m = content.match(decl);
    if (!m) return null;
    // Walk to the const's closing brace (depth count), then read the
    // top-level keys of the table — quoted (double or single) or bare.
    let i = m.index + m[0].length, depth = 1;
    while (depth > 0 && i < content.length) {
      if (content[i] === '{') depth++;
      else if (content[i] === '}') depth--;
      i++;
    }
    const body = content.slice(m.index + m[0].length, i - 1);
    const keyRe = /^ {2}(["](?:[^"\\]|\\.)+["]|['](?:[^'\\]|\\.)+[']|[A-Za-z0-9_-]+):\s*\{/gm;
    const keys = [];
    let k;
    while ((k = keyRe.exec(body)) !== null) keys.push(k[1].replace(/^["']|["']$/g, ''));
    return keys.length > 0 ? keys : null;
  })();
  const reorderProjectVersionsToTsOrder = (config) => {
    if (!tsVersionKeyOrder) return;
    const current = config.versions[project];
    if (!current) return;
    const reordered = {};
    let copied = 0;
    for (const key of tsVersionKeyOrder) {
      if (Object.prototype.hasOwnProperty.call(current, key)) {
        reordered[key] = current[key];
        copied++;
      }
    }
    // Any key present in shared.json but absent from the TS table (a
    // hand-maintained entry the generator would preserve through the
    // merge) keeps its relative position after the TS-ordered keys.
    for (const key of Object.keys(current)) {
      if (!Object.prototype.hasOwnProperty.call(reordered, key)) reordered[key] = current[key];
    }
    if (copied > 0) config.versions[project] = reordered;
  };

  // Initialize project versions if not exists
  if (!sharedConfig.versions[project]) {
    sharedConfig.versions[project] = {};
  }

  // Capture previous latest before updating (for shared.json)
  let sharedPrevVersion = null;
  let sharedPrevBranch = null;
  if (setLatest && sharedConfig.versions[project].latest) {
    const prevLabel = sharedConfig.versions[project].latest.label;
    sharedPrevBranch = sharedConfig.versions[project].latest.branch;
    // Extract version from label like "v0.4.4 (Latest)"
    const match = prevLabel.match(/^v([\d.]+)/);
    if (match && sharedPrevBranch !== 'main' && match[1] !== version) {
      sharedPrevVersion = match[1];
      console.log(`  Previous latest: v${sharedPrevVersion} (${sharedPrevBranch})`);
    }
  }

  // Update latest label and branch if setting as latest
  if (setLatest && sharedConfig.versions[project].latest) {
    sharedConfig.versions[project].latest.label = `v${version} (Latest)`;
    sharedConfig.versions[project].latest.branch = branch;
    console.log(`  Updated latest label to v${version}`);
    console.log(`  Updated latest branch to ${branch}`);
  }

  // Update currentVersion in projects
  if (setLatest && sharedConfig.projects && sharedConfig.projects[project]) {
    sharedConfig.projects[project].currentVersion = version;
    console.log(`  Updated currentVersion to ${version}`);
  }

  // Add entry for previous latest (when setting new latest) or for non-latest versions
  if (setLatest && sharedPrevVersion && !sharedConfig.versions[project][sharedPrevVersion]) {
    // Add entry for the PREVIOUS latest version (so it remains accessible)
    sharedConfig.versions[project][sharedPrevVersion] = {
      label: `v${sharedPrevVersion}`,
      branch: sharedPrevBranch,
      isDefault: false
    };
    console.log(`  Added historical entry for previous latest v${sharedPrevVersion}`);
  } else if (setLatest && sharedPrevVersion) {
    console.log(`  Previous latest v${sharedPrevVersion} already has an entry`);
  } else if (setLatest) {
    console.log(`  No previous latest to preserve (was pointing to main)`);
  } else if (!sharedConfig.versions[project][version]) {
    sharedConfig.versions[project][version] = {
      label: `v${version}`,
      branch: branch,
      isDefault: false
    };
    console.log(`  Added version entry for ${version}`);
  }

  // Update editBaseUrls for kubestellar to always point to the current branch.
  // The NEXT_PUBLIC_BRANCH env var (set in netlify.toml) takes precedence at build
  // time, but keeping shared.json in sync helps as a documentation reference and
  // serves as the fallback value for any deploy that pre-dates the env-var approach.
  if (project === 'kubestellar' && sharedConfig.editBaseUrls) {
    const newEditBaseUrl = `https://github.com/kubestellar/docs/edit/${branch}/docs/content`;
    if (sharedConfig.editBaseUrls.kubestellar !== newEditBaseUrl) {
      sharedConfig.editBaseUrls.kubestellar = newEditBaseUrl;
      console.log(`  Updated editBaseUrls.kubestellar to ${newEditBaseUrl}`);
    }
  }

  // Emit the canonical key order (docs#7776): after all mutations, reorder
  // this project's version map to the TS source order so the written file
  // matches what generate-shared-config.ts would produce. Runs on every
  // path — including the no-op one, where the snapshot comparison below
  // still keeps an already-canonical file byte-for-byte untouched (the
  // reorder is a no-op when the orders already agree).
  reorderProjectVersionsToTsOrder(sharedConfig);

  if (sharedConfigSnapshot(sharedConfig) === sharedConfigBefore) {
    console.log(`No changes needed for ${sharedJsonPath}`);
  } else {
    // Only stamp the file when version metadata actually changed.
    sharedConfig.updatedAt = new Date().toISOString();
    fs.writeFileSync(sharedJsonPath, JSON.stringify(sharedConfig, null, 2) + '\n');
    console.log(`✅ Updated ${sharedJsonPath}`);
  }
} else {
  console.log(`\nWarning: ${sharedJsonPath} not found, skipping shared config update`);
}
