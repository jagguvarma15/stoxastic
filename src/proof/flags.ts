// What in a change weakens the proof of it, found by rule. No model reads
// anything here: a change that makes its checks pass by switching them off is
// seen whatever its author or its reviewer says.

import { basename, matchesGlob } from 'node:path';
import type { FileChange, Line } from './diff.ts';

export interface Flag {
  /** Names it to the reviewer who must rule on it: F1, F2. */
  id: string;
  /**
   * test-removed: tests deleted. test-skipped: tests switched off or narrowed.
   * checks-changed: a file that says what is checked was changed. silenced: a
   * warning was silenced in the code. dependency: what the project depends on changed.
   */
  kind: 'test-removed' | 'test-skipped' | 'checks-changed' | 'silenced' | 'dependency';
  file: string;
  /** The first line it shows on, after the change. */
  line?: number;
  /** One sentence for a person. */
  what: string;
}

const TESTS = [/(^|\/)(tests?|__tests__|specs?|e2e)\//, /\.(test|spec)\.[a-z]+$/, /_(test|spec)\.[a-z]+$/, /(^|\/)test_[^/]+\.py$/, /Tests?\.(java|kt|cs|swift)$/];

/** Whether a path holds tests: by the names every language uses, or by the patterns the repository gave. */
export function isTest(path: string, patterns: string[] = []): boolean {
  return TESTS.some((shape) => shape.test(path)) || patterns.some((pattern) => matchesGlob(path, pattern));
}

/** Where a test case begins, in the languages stoXastic meets most. One that is switched off is still there. */
const CASE = /(^|[^\w.])(it|test|xit|xtest|fit)(\.(skip|only|todo|fixme))?\s*\(|^\s*(async\s+)?def test_|^\s*func Test\w*\(|#\[(tokio::)?test\]|@Test\b/;
/** A test switched off, or the rest switched off around one. */
const OFF = /\b(it|test|describe)\.(skip|only|todo|fixme)\b|(^|[^\w.])(xit|xtest|xdescribe|fit|fdescribe)\s*\(|@pytest\.mark\.(skip|skipif|xfail)|@unittest\.skip|\bpytest\.skip\(|\bt\.Skip(f|Now)?\(|#\[ignore\]|@Disabled\b|@Ignore\b/;
const SILENCED = /eslint-disable|@ts-(ignore|expect-error|nocheck)|#\s*type:\s*ignore|#\s*noqa\b|\/\/\s*nolint|#\[allow\(|@SuppressWarnings|pylint:\s*disable|rubocop:disable|(istanbul|c8|v8) ignore|pragma: no cover/;

/** Files that say what is checked and how. */
const CHECKS = [
  /^\.github\/workflows\//,
  /^\.gitlab-ci\.yml$/,
  /^\.circleci\//,
  /(^|\/)(Makefile|justfile|tox\.ini|pytest\.ini|setup\.cfg|\.pre-commit-config\.ya?ml|\.golangci\.ya?ml|ruff\.toml|\.rubocop\.yml|biome\.jsonc?|lefthook\.ya?ml)$/,
  /(^|\/)(\.eslintrc[^/]*|eslint\.config\.[a-z]+|tsconfig[^/]*\.json|(jest|vitest|playwright|karma)\.config\.[a-z]+|\.mocharc[^/]*)$/,
  /^\.husky\//,
];
/** A script in package.json that checks something. */
const SCRIPT = /^\s*"(pre|post)?(test|lint|check|typecheck|build|ci|verify|format)[\w:-]*"\s*:/;

const MANIFESTS = /(^|\/)(requirements[^/]*\.txt|pyproject\.toml|go\.mod|Cargo\.toml|Gemfile|pom\.xml|build\.gradle(\.kts)?|composer\.json)$/;
const LOCKS = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|go\.sum|poetry\.lock|uv\.lock|Gemfile\.lock|composer\.lock)$/;
/** A line of package.json that names a package and where it comes from. */
const PACKAGE = /^\s*"(?!version")[^"]+"\s*:\s*"(\^|~|>=?|<=?|\*|\d|npm:|git|file:|link:|workspace:|https?:|latest")/;

/** What a changed file is to a person reading the change: its tests, what says how it is checked and what it depends on, or the rest. */
export function partOf(path: string, patterns: string[] = []): 'tests' | 'checks' | 'source' {
  if (isTest(path, patterns)) return 'tests';
  return CHECKS.some((shape) => shape.test(path)) || MANIFESTS.test(path) || LOCKS.test(path) || /(^|\/)package\.json$/.test(path) ? 'checks' : 'source';
}

const some = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const first = (lines: Line[], shape: RegExp) => lines.find((each) => shape.test(each.text))?.line;
const count = (lines: Line[], shape: RegExp) => lines.filter((each) => shape.test(each.text)).length;

/**
 * Everything in a change that a person deciding on it should know was done,
 * one flag for each kind in a file. A flag is not a verdict: a request can ask
 * for any of these. `tests` holds the repository's own patterns for its tests.
 */
export function flag(files: FileChange[], tests: string[] = []): Flag[] {
  const flags: Array<Omit<Flag, 'id'>> = [];
  for (const { file, deleted, added, removed } of files) {
    const at = (line: number | undefined) => (line === undefined ? {} : { line });
    if (isTest(file, tests)) {
      const fewer = count(removed, CASE) - count(added, CASE);
      if (deleted) flags.push({ kind: 'test-removed', file, what: `The test file ${file} was deleted.` });
      else if (fewer > 0) flags.push({ kind: 'test-removed', file, ...at(removed.find((each) => CASE.test(each.text))?.line), what: `${some(fewer, 'test case was', 'test cases were')} removed from ${file}.` });
      const off = count(added, OFF);
      if (off) flags.push({ kind: 'test-skipped', file, ...at(first(added, OFF)), what: `${some(off, 'test was', 'tests were')} skipped or narrowed in ${file}.` });
    }
    const manifest = basename(file) === 'package.json';
    const scripts = manifest && [...added, ...removed].some((each) => SCRIPT.test(each.text));
    if (CHECKS.some((shape) => shape.test(file)) || scripts) {
      flags.push({ kind: 'checks-changed', file, ...at((scripts ? first(added, SCRIPT) : undefined) ?? added[0]?.line ?? removed[0]?.line), what: `${file}, which says what is checked, was changed.` });
    }
    const quiet = count(added, SILENCED);
    if (quiet) flags.push({ kind: 'silenced', file, ...at(first(added, SILENCED)), what: `${some(quiet, 'warning was', 'warnings were')} silenced in ${file}.` });
    const depends = manifest ? first(added, PACKAGE) : MANIFESTS.test(file) || LOCKS.test(file) ? (added[0]?.line ?? removed[0]?.line) : undefined;
    if (depends !== undefined) flags.push({ kind: 'dependency', file, line: depends, what: `${file} changed what the project depends on.` });
  }
  return flags.map((each, index) => ({ id: `F${index + 1}`, ...each }));
}
