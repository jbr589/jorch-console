// The run of a registry of the tests made real, for its acceptance: a repository whose trunk has the plan, and a worktree of it on
// the branch of the run. The revision of that file takes the place of the made-up one.
import { join } from 'node:path';
import { T, addGo, makeRepo, temporary } from './registry.mjs';

/** For the live run of `pruning` in S2: gives it its repository and its go, and returns what a test acts on. */
export function realRun(t, registry) {
  const repo = makeRepo(t);
  const revision = repo.plan('pruning');
  const tree = join(temporary(t), 'S2');
  repo.git('worktree', 'add', '--quiet', '-b', 'S2', tree);
  registry.exec(`UPDATE repo SET path = '${repo.dir}'; UPDATE plan SET repo = '${repo.dir}', revision = '${revision}';
    UPDATE run SET revision = '${revision}'; UPDATE worktree SET path = '${tree}'`);
  addGo(registry, 1, T + 10, { id: 1, revision });
  const git = (...args) => repo.git('-C', tree, ...args);
  const commit = () => git('commit', '--quiet', '--allow-empty', '--message=made up');
  return { registry, repo, revision, git, commit, head: git('rev-parse', 'HEAD') };
}
