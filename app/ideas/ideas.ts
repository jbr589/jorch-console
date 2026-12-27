// What the page Ideas works out from an answer, without Angular: which idea has a box, the line to copy, and the filter.
import type { Idea, IdeaRepo } from '../live/types';

// What jorch can set aside, and a terminal and a copy of the page give back as it is: a copy makes a space of a no-break space.
// A name that is not UTF-8 is read with loss, as U+FFFD, and jorch refuses it.
export const hasBox = (idea: Idea, repo: IdeaRepo): boolean =>
  repo.acts === repo.path && idea.state === 'open' && idea.title !== null && !/[\p{Cc}\u00a0\ufffd]/u.test(idea.name);

// `repo`: the short name of the repository, when there are several; jorch makes it of small letters, digits and hyphens.
const command = (start: string, repo: string | null) => (repo === null ? start : `${start} --repo ${repo}`);

export const captureLine = (repo: string | null) => `${command('jorch idea', repo)} "<title>"`;

/** The command for a shell, which gets each name as one word and runs nothing of it. */
export function dropLine(names: string[], repo: string | null = null): string {
  return [command('jorch idea --drop', repo), ...names.map((name) => {
    // A hyphen would make an option of it, and jorch could take `.md` for another idea: the whole path says which file.
    const one = name.startsWith('-') || name.endsWith('.md') ? `docs/ideas/${name}.md` : name;
    return /^[A-Za-z0-9_@%+=:,./-]+$/.test(one) ? one : `'${one.replaceAll("'", `'\\''`)}'`;
  })].join(' ');
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Whether each word of the filter is in one of the texts, whatever the case and the accents. */
export function holds(filter: string, ...texts: string[]): boolean {
  const text = plain(texts.join('\n'));
  return plain(filter).split(/\s+/).every((word) => text.includes(word));
}

/** Whether each word of the filter is in the title of the idea, or in its name when it has none. */
export const matches = (idea: Idea, filter: string): boolean => holds(filter, idea.title || idea.name);
