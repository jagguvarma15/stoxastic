// A unified diff, read file by file. Everything that judges a change by rule
// reads it through here.

export interface Line {
  /** Its number in the file: after the change for a line added, before it for one removed. */
  line: number;
  text: string;
}

export interface FileChange {
  /** Its path after the change. For a file the change deleted, its path before. */
  file: string;
  created: boolean;
  deleted: boolean;
  added: Line[];
  removed: Line[];
}

/** git ends a name that holds a space with a tab. */
const named = (text: string) => text.replace(/\t$/, '').replace(/^[ab]\//, '');

/** The path in `diff --git a/x b/x`, where both sides name the same file. */
function shared(rest: string): string | undefined {
  const half = (rest.length - 5) / 2;
  return Number.isInteger(half) && rest.slice(2, 2 + half) === rest.slice(5 + half) ? rest.slice(2, 2 + half) : undefined;
}

/**
 * The files a diff changes, each with the lines it adds and removes. Lines are
 * counted off as each hunk says, so a removed line of `-- text`, which a diff
 * writes as `--- text`, is never taken for the start of a file.
 */
export function parse(diff: string): FileChange[] {
  const files: FileChange[] = [];
  let file: FileChange | undefined;
  let was = 0;
  let now = 0;
  let left = { old: 0, new: 0 };
  for (const text of diff.split('\n')) {
    // No line of a hunk begins this way, so a hunk that says it is longer than it is ends here all the same.
    if (text.startsWith('diff --git ')) left = { old: 0, new: 0 };
    if (left.old > 0 || left.new > 0) {
      if (!file) continue;
      if (text.startsWith('+')) {
        file.added.push({ line: now++, text: text.slice(1) });
        left.new--;
      } else if (text.startsWith('-')) {
        file.removed.push({ line: was++, text: text.slice(1) });
        left.old--;
      } else if (!text.startsWith('\\')) {
        was++;
        now++;
        left.old--;
        left.new--;
      }
      continue;
    }
    if (text.startsWith('diff --git ')) {
      file = { file: shared(text.slice('diff --git '.length)) ?? '', created: false, deleted: false, added: [], removed: [] };
      files.push(file);
    } else if (!file) {
      // A diff that starts without git's own header still names its files.
      if (text.startsWith('+++ ')) files.push((file = { file: named(text.slice(4)), created: false, deleted: false, added: [], removed: [] }));
    } else if (text.startsWith('new file mode')) file.created = true;
    else if (text.startsWith('deleted file mode')) file.deleted = true;
    else if (text.startsWith('--- ')) {
      if (text.slice(4) === '/dev/null') file.created = true;
      else file.file ||= named(text.slice(4));
    } else if (text.startsWith('+++ ')) {
      if (text.slice(4) === '/dev/null') file.deleted = true;
      else file.file = named(text.slice(4));
    } else {
      const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
      if (!hunk) continue;
      was = Number(hunk[1]);
      now = Number(hunk[3]);
      left = { old: Number(hunk[2] ?? 1), new: Number(hunk[4] ?? 1) };
    }
  }
  return files;
}
