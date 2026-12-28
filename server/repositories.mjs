// The repositories that jorch leads, from schema 6 of its registry: the name by which a page says a plan, a repository or a
// session once there are several, in the forms of jorch, and what one of them lacks for jorch to work there. Without a row of
// the table `repo`, as for a former schema, every name is the bare one.

/** A word of a command: quoted when the shell would not take it as one. */
export const word = (text) => (/^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`);

// jorch writes `<folder>//(<name>)` for a repository whose folder another one has taken: no folder has such a path.
export const isAside = (path) => path.includes('//');
const folderOf = (path) => path.split('//')[0];

export const takenProblem = (path) => `it is gone from ${folderOf(path)}, where another repository stands`;
export const otherProblem = (path) =>
  `${path} does not hold its first commit: another repository stands there, or its history was made again`;

/** The names, from the rows `{ path, label }` of the repositories: full ones with several of them, two at least. */
export function namesOf(rows) {
  const several = rows.length > 1;
  const labels = new Map(several ? rows.map(({ path, label }) => [path, label]) : []);
  return {
    several,
    plan: (repo, name) => (labels.get(repo) ? `${labels.get(repo)}:${name}` : name),
    repository(path) {
      const label = labels.get(path);
      if (!label) return path;
      return `${label}: ${isAside(path) ? `gone from ${folderOf(path)}` : path}`;
    },
    // The folder of an orchestrator is only where it runs.
    session: ({ name, repo, type }) => (type !== 'orchestrator' && labels.get(repo) ? `${name} (${labels.get(repo)})` : name),
  };
}

/** The calls of git that tell what a repository lacks, each made by itself; null for one that is not to be made. */
export const lackCalls = ({ trunk, root }) => [
  ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir'],
  root ? ['rev-parse', '--verify', '--quiet', `${root}^{commit}`] : null,
  ['rev-parse', '--verify', '--quiet', `refs/heads/${trunk}^{commit}`],
];

/**
 * What the repository of a row lacks, or nothing: the first line that is true of the table of docs/live-views.md. `answers` are
 * those of `lackCalls`, null for a call without one, whose line is passed over; `codes`, those of jorch for its plans in the queue.
 */
export function lackOf({ path, trunk, root, label }, [top, first, branch] = [], codes = new Set()) {
  // A main checkout in this very folder: neither a folder inside one, nor a linked worktree, nor a link to another place.
  const elsewhere = () => {
    const [folder, own, common] = top.stdout.split('\n');
    return folder !== path || own !== common;
  };
  const move = `jorch repo move ${label} <its new path>`;
  const moved = 'give its new folder, with this command';
  if (isAside(path)) return { problem: takenProblem(path), act: moved, command: move };
  if (top?.status === 128 || (top?.status === 0 && elsewhere())) {
    const problem = `it is no longer in ${path}`;
    if (root) return { problem, act: moved, command: move };
    const act = `put its folder back in ${path}, run jorch repo add ${word(path)}, then move it again and run ${move}`;
    return { problem, act, command: null };
  }
  if (first?.status === 1) {
    const act = `if it has moved, ${moved}. If its history was made again there, end its work first, then run \
jorch repo add ${word(path)} --name ${label}`;
    return { problem: otherProblem(path), act, command: move };
  }
  if (branch?.status === 1) {
    const command = `jorch repo add ${word(path)} --trunk <its branch>`;
    return { problem: `it has no branch ${trunk}`, act: 'put the branch back, or give another one with this command', command };
  }
  if (codes.has('no-project-file') || codes.has('bad-project-file')) {
    const act = 'jorch repo list says what is wrong: correct it there, by a commit of yours. Then run jorch status, for jorch to look again';
    return { problem: `jorch finds no jorch.json that it can use on ${trunk}`, act, command: null };
  }
  if (codes.has('not-trusted')) {
    const act = `start claude once in ${path}, and accept its trust question. Then run jorch status, for jorch to look again`;
    return { problem: 'it is not approved in Claude Code', act, command: null };
  }
  return null;
}

// The codes of jorch that the page works out by itself, the three of the table above among them.
const SEEN = new Set([
  'revision-changed', 'unreadable', 'no-plan', 'prerequisite', 'bad-config', 'moved', 'no-trunk',
  'no-project-file', 'bad-project-file', 'not-trusted', 'over-quota',
]);

/** What a page says of a plan that jorch holds with `code`, or nothing for a code that the page works out by itself. */
export function refusalOf(code) {
  if (!code || SEEN.has(code)) return null;
  if (code === 'plan-tier') {
    const act = 'give this tier a model in setup/model-policy.toml of jorch, then run jorch status; or have a new go asked with another level';
    return { problem: 'the level that it asks has no model in the policy of jorch', act };
  }
  const act = 'read jorch status, which says why. If its text is to change, correct it on the trunk by a commit of yours, then have a new go asked';
  return { problem: `jorch refuses it, with the code ${code}`, act };
}
