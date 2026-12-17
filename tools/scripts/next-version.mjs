/** `1.2.3` or a pre-release `1.2.3-rc.1` (no build metadata). */
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

/**
 * The version after `current` for `arg`: `major`, `minor` or `patch` (as npm counts them: from a pre-release, the
 * release it leads to, e.g. `4.2.0-rc.1` + `minor` → `4.2.0`), or an exact version such as `4.2.0-rc.1`.
 * Throws on anything else.
 */
export function nextVersion(current, arg) {
  const parsed = SEMVER.exec(current);
  if (!parsed) throw new Error(`The current version "${current}" is not a semantic version`);
  const [major, minor, patch] = parsed.slice(1, 4).map(Number);
  const prerelease = parsed[4] !== undefined;

  if (arg === 'major') return prerelease && minor === 0 && patch === 0 ? `${major}.0.0` : `${major + 1}.0.0`;
  if (arg === 'minor') return prerelease && patch === 0 ? `${major}.${minor}.0` : `${major}.${minor + 1}.0`;
  if (arg === 'patch') return prerelease ? `${major}.${minor}.${patch}` : `${major}.${minor}.${patch + 1}`;
  if (typeof arg === 'string' && SEMVER.test(arg)) return arg;
  throw new Error(`Expected major, minor, patch or a version such as 4.2.0 or 4.2.0-rc.1, got "${arg}"`);
}
