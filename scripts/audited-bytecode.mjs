/**
 * audited-bytecode — the published bytecode is the reviewed commit's.
 *
 * Audit 21 Dec 2026, L3 (splash_spend review): checkImmutablePackage
 * (scripts/v2-end-state.mjs) proves the publish's UpgradeCap went straight to
 * 0x2::package::make_immutable, so the package can never change. It does not
 * prove WHAT was published. This check does: `sui client verify-source`
 * rebuilds the package from this checkout and compares every module's
 * bytecode and the package's linkage with what is on chain.
 *
 * It holds only if the checkout IS the reviewed commit, so before rebuilding
 * it requires:
 *   - HEAD is SPLASH_AUDITED_COMMIT (the full 40-character commit the
 *     external review signed off, MAINNET-JANUARY A3);
 *   - nothing under move/ differs from that commit: an edited source, lock
 *     file or Published.toml would be rebuilt instead of the reviewed one;
 *   - the package's Published.toml names the configured package for this
 *     network, since verify-source compares against the publication it reads
 *     there;
 *   - the local `sui` is the toolchain the package was published with, so a
 *     mismatch means different code, not a different compiler. It is passed
 *     as --toolchain, so verify-source never downloads one.
 *
 * Reads only: git, the package's files, and the chain through the CLI's
 * active environment. No key, no transaction. Fails closed; an id or commit
 * that is not configured is SKIP, never PASS. Records match
 * v2-end-state's: { check, status, detail }.
 */
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { normalizeSuiAddress } from '@mysten/sui/utils';

const execFileP = promisify(execFile);

/** The default runner: a command's exit code and output, never a throw. */
export async function runCommand(file, args, options = {}) {
  try {
    const { stdout, stderr } = await execFileP(file, args, { maxBuffer: 32 * 1024 * 1024, timeout: 600_000, ...options });
    return { code: 0, stdout, stderr };
  } catch (error) {
    return { code: typeof error.code === 'number' ? error.code : 1, stdout: error.stdout ?? '', stderr: error.stderr ?? String(error.message ?? error) };
  }
}

/** `published-at`, `original-id` and `toolchain-version` of `[published.<network>]`, or null. */
export function publishedEntry(toml, network) {
  const lines = String(toml).split(/\r?\n/);
  const header = `[published.${network}]`;
  const start = lines.findIndex((l) => l.trim() === header);
  if (start < 0) return null;
  const entry = {};
  for (const line of lines.slice(start + 1)) {
    const t = line.trim();
    if (t.startsWith('[')) break;
    const m = /^([a-z-]+)\s*=\s*"([^"]*)"\s*$/.exec(t);
    if (m) entry[m[1]] = m[2];
  }
  return entry['published-at']
    ? { publishedAt: entry['published-at'], originalId: entry['original-id'] ?? entry['published-at'], toolchainVersion: entry['toolchain-version'] ?? null }
    : null;
}

/**
 * One record: `packagePath` (repo-relative, e.g. move/splash_spend) rebuilt
 * at the audited commit is byte for byte `packageId` on `network`.
 */
export async function checkAuditedBytecode(
  { label, envKey, packageId, packagePath, network, auditedCommit, suiBin = 'sui', repoRoot = process.cwd() },
  { run = runCommand, read = (p) => readFile(p, 'utf8') } = {},
) {
  const result = (status, detail) => ({ check: label, status, detail });
  if (!packageId) return result('SKIP', `skipped: set ${envKey} to check its bytecode is the reviewed commit's.`);
  if (!auditedCommit) return result('SKIP', 'skipped: set SPLASH_AUDITED_COMMIT to the full commit the external review signed off (MAINNET-JANUARY A3).');
  if (!/^[0-9a-f]{40}$/.test(auditedCommit)) {
    return result('FAIL', `SPLASH_AUDITED_COMMIT (${auditedCommit}) is not a full 40-character commit; a short or symbolic one could name a different commit later.`);
  }
  const id = normalizeSuiAddress(packageId);

  const head = await run('git', ['rev-parse', 'HEAD'], { cwd: repoRoot });
  if (head.code !== 0) return result('FAIL', `git could not say which commit is checked out (${head.stderr.trim()}), so the source cannot be tied to the review.`);
  if (head.stdout.trim() !== auditedCommit) {
    return result('FAIL', `the checkout is ${head.stdout.trim()}, not the audited commit ${auditedCommit}. Check out the audited commit and run this again.`);
  }
  const dirty = await run('git', ['status', '--porcelain', '--', 'move/'], { cwd: repoRoot });
  if (dirty.code !== 0) return result('FAIL', `git could not list changes under move/ (${dirty.stderr.trim()}).`);
  // Porcelain lines are "XY path": two status columns, a space, the path.
  // Not trimmed first, so a leading blank status column is kept.
  const changed = dirty.stdout.split(/\r?\n/).filter((l) => l.trim());
  if (changed.length) {
    const files = changed.slice(0, 5).map((l) => l.slice(3)).join(', ');
    return result('FAIL', `move/ differs from the audited commit (${files}${changed.length > 5 ? ', …' : ''}), so the rebuild would not be the reviewed code.`);
  }

  let toml;
  try {
    toml = await read(path.join(repoRoot, packagePath, 'Published.toml'));
  } catch {
    return result('FAIL', `${packagePath}/Published.toml is missing at the audited commit, so verify-source has no publication to compare with. Commit the Published.toml the publish wrote.`);
  }
  const entry = publishedEntry(toml, network);
  if (!entry) return result('FAIL', `${packagePath}/Published.toml has no [published.${network}] entry.`);
  // An upgraded splash_core is configured by its original id; verify-source
  // checks the latest version, published-at. Either id names this package.
  if (normalizeSuiAddress(entry.publishedAt) !== id && normalizeSuiAddress(entry.originalId) !== id) {
    return result('FAIL', `${packagePath}/Published.toml names ${normalizeSuiAddress(entry.publishedAt)} on ${network}, not ${envKey} ${id}: verify-source would check the wrong package.`);
  }

  const version = await run(suiBin, ['--version']);
  if (version.code !== 0) return result('FAIL', `${suiBin} --version failed (${version.stderr.trim()}); set SUI_BIN to the Sui CLI.`);
  if (entry.toolchainVersion && !version.stdout.includes(entry.toolchainVersion)) {
    return result('FAIL', `the package was published with Sui ${entry.toolchainVersion}, but ${suiBin} is ${version.stdout.trim()}. Rebuild with ${entry.toolchainVersion} (set SUI_BIN), so a difference means different code.`);
  }

  const verified = await run(suiBin, ['client', 'verify-source', '.', '--toolchain', suiBin, '-e', network], { cwd: path.join(repoRoot, packagePath) });
  if (verified.code !== 0) {
    const why = `${verified.stdout}\n${verified.stderr}`
      .split(/\r?\n/)
      .filter((l) => /does not match|error|mismatch|not found|missing/i.test(l) && !/^\s*warning/i.test(l))
      .slice(0, 6)
      .map((l) => l.trim())
      .join('; ');
    return result('FAIL', `${id} is not the audited build of ${packagePath} at ${auditedCommit.slice(0, 12)}: ${why || 'sui client verify-source failed'}.`);
  }
  return result('PASS', `${id} is byte for byte ${packagePath} at the audited commit ${auditedCommit.slice(0, 12)}, linkage included (sui client verify-source).`);
}

/** Every package D11 publishes, in the order the ceremony publishes them. */
export const AUDITED_PACKAGES = [
  { label: 'splash_core is the audited build', envKey: 'SPLASH_CORE_PACKAGE_ID', packagePath: 'move/splash_core' },
  { label: 'splash_spend is the audited build', envKey: 'SPLASH_SPEND_PACKAGE_ID', packagePath: 'move/splash_spend' },
  { label: 'upgrade_delay is the audited build', envKey: 'SPLASH_UPGRADE_DELAY_PACKAGE_ID', packagePath: 'move/splash_upgrade_delay' },
  { label: 'record_access is the audited build', envKey: 'SPLASH_RECORD_ACCESS_PACKAGE_ID', packagePath: 'move/splash_record_access' },
];

/** All four records, from the environment. */
export async function checkAuditedPackages(env = process.env, deps) {
  const network = env.SUI_NETWORK?.trim() || 'testnet';
  const records = [];
  for (const p of AUDITED_PACKAGES) {
    records.push(
      await checkAuditedBytecode(
        { ...p, packageId: (env[p.envKey] || (p.envKey === 'SPLASH_CORE_PACKAGE_ID' ? env.SPLASH_PACKAGE_ID : ''))?.trim(), network, auditedCommit: env.SPLASH_AUDITED_COMMIT?.trim(), suiBin: env.SUI_BIN?.trim() || 'sui' },
        deps,
      ),
    );
  }
  return records;
}

// node scripts/audited-bytecode.mjs: print the records; exit 1 on any FAIL.
if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/').replace(/^(?=[A-Za-z]:)/, '/')}`) {
  const records = await checkAuditedPackages();
  for (const r of records) console.log(`${r.status.padEnd(4)}  ${r.check}: ${r.detail}`);
  process.exit(records.some((r) => r.status === 'FAIL') ? 1 : 0);
}
