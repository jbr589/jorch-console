// Turns content/concepts/*.md into app/concepts/content.generated.ts, run from the root of the repository (npm does it).
// It first refuses a copy that differs from content/concepts.lock.json, and addresses other than content/addresses.json.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { lexer } from 'marked';

const COPY = 'content/concepts';
const blobHash = (content) => createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex');
// As the forge makes its anchors.
const slug = (title) => title.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').trim().replaceAll(' ', '-');
const fail = (name, line, reason) => {
  throw new Error(`${COPY}/${name}:${line}: ${reason}`);
};

// One page of the fixed form: a title, paragraphs, flat lists, and one `### \`name\`` for each state or kind.
function parsePage(name, text, links) {
  const source = text.replaceAll('\r\n', '\n');
  const page = { id: name.slice(0, -3), title: '', lead: [], sections: [] };
  const anchors = new Set();
  let offset = 0;
  let section;
  let entry;
  for (const token of lexer(source)) {
    const found = source.indexOf(token.raw, offset);
    const start = found < 0 ? offset : found;
    const line = source.slice(0, start).split('\n').length;
    offset = start + token.raw.length;
    const lineOf = (raw) => line + token.raw.slice(0, Math.max(0, token.raw.indexOf(raw))).split('\n').length - 1;
    const refuse = (what, raw = token.raw) => fail(name, lineOf(raw), `${what} is outside the fixed form`);

    const inline = (part) => {
      if (part.type === 'codespan') return { code: part.text };
      if (part.type === 'strong') return { strong: part.tokens.map(inline) };
      if (part.type === 'link') return link(part);
      if (part.type !== 'text' && part.type !== 'escape') return refuse(part.type, part.raw);
      // An entity would be shown as written.
      if (/&#?\w+;/.test(part.text)) return refuse('an HTML entity', part.raw);
      return { text: part.text.replaceAll('\n', ' ') };
    };
    const link = (part) => {
      // Bare addresses and titles are not the plain `[text](target)`.
      if (!part.raw.startsWith('[') || part.title) return refuse('this link form', part.raw);
      const [file, fragment] = part.href.split('#');
      const spans = part.tokens.map(inline);
      // The specification and the README of jorch are not copied here: the links to them are written out.
      if (file === '../../README.md') {
        const where = fragment ? `README.md, section “${fragment.replaceAll('-', ' ')}”` : 'README.md';
        return { text: `${part.text} (${where})` };
      }
      if (/^\.\.\/spec\/[\w-]+\.md$/.test(file)) {
        const document = file.slice(file.lastIndexOf('/') + 1);
        return { text: fragment ? `${document}, section ${part.text.replace(/, in the model$/, '')}` : `${part.text} (${document})` };
      }
      if (!/^([\w-]+\.md)?$/.test(file) || !part.href) return refuse(`the link target ${part.href}`, part.raw);
      const target = (file || name).slice(0, -3);
      links.push({ name, line: lineOf(part.raw), target, fragment });
      return { to: target === 'README' ? '/' : `/concepts/${target}`, fragment, spans };
    };
    const push = (block) => (entry ?? section)?.blocks.push(block) ?? page.lead.push(block);
    const anchor = (title) => {
      const id = slug(title);
      if (!id || anchors.has(id)) fail(name, line, `the anchor "${id}" is empty or used twice`);
      anchors.add(id);
      return id;
    };

    if (token.type === 'space') continue;
    if (token.type === 'heading') {
      const [first, ...rest] = token.tokens;
      const plain = !rest.length && first?.type === (token.depth === 3 ? 'codespan' : 'text');
      if (token.depth === 1 && plain && !page.title && !section) page.title = first.text;
      else if (token.depth === 2 && plain) {
        entry = undefined;
        section = { id: anchor(first.text), title: first.text, blocks: [], entries: [] };
        page.sections.push(section);
      } else if (token.depth === 3 && plain && ['states', 'kinds'].includes(section?.id)) {
        entry = { id: anchor(first.text), name: first.text, blocks: [] };
        section.entries.push(entry);
      } else refuse(`this heading of level ${token.depth}`);
    } else if (token.type === 'paragraph') {
      push({ p: token.tokens.map(inline) });
    } else if (token.type === 'list') {
      if (token.ordered && token.start !== 1) refuse('a list that does not start at 1');
      const items = token.items.map((item) => {
        const [body, ...more] = item.tokens.filter((part) => part.type !== 'space');
        if (item.task || more.length || (body?.type !== 'text' && body?.type !== 'paragraph')) refuse('a nested or composed list item', item.raw);
        return body.tokens.map(inline);
      });
      push({ items, ordered: token.ordered });
    } else refuse(token.type);
  }
  if (!page.title) fail(name, 1, 'the page has no title');
  return page;
}

/** `files` maps each name of the copy to its text. The order of the concepts is that of the list of the README. */
export function parse(files) {
  const links = [];
  const pages = new Map();
  for (const [name, text] of Object.entries(files)) {
    if (!/^(README|[a-z][a-z-]*)\.md$/.test(name)) fail(name, 1, 'not a concept page');
    pages.set(name.slice(0, -3), parsePage(name, text, links));
  }
  const intro = pages.get('README') ?? fail('README.md', 1, 'missing');
  const listed = intro.sections.find((section) => section.id === 'the-pages')?.blocks
    .flatMap((block) => block.items ?? []).flatMap((item) => item.filter((span) => span.to)) ?? [];
  const concepts = listed.map((span) => pages.get(span.to.slice('/concepts/'.length)));
  const unlisted = [...pages.keys()].filter((id) => id !== 'README' && !concepts.some((page) => page?.id === id));
  if (unlisted.length || concepts.includes(undefined) || new Set(concepts).size !== concepts.length) {
    fail('README.md', 1, `"The pages" must list every page once; not listed: ${unlisted.join(', ') || 'none'}`);
  }
  for (const { name, line, target, fragment } of links) {
    const page = pages.get(target);
    const ids = page?.sections.flatMap((section) => [section.id, ...section.entries.map((entry) => entry.id)]);
    if (!page || (fragment !== undefined && !ids.includes(fragment))) fail(name, line, 'broken link');
  }
  return { intro, concepts };
}

/** The published addresses: each page, each state and each kind. */
export const addressesOf = ({ concepts }) => concepts.flatMap((page) => [
  `/concepts/${page.id}`,
  ...page.sections.flatMap((section) => section.entries.map((entry) => `/concepts/${page.id}#${entry.id}`)),
]).sort();

function build() {
  const lock = JSON.parse(readFileSync('content/concepts.lock.json', 'utf8')).files;
  const present = readdirSync(COPY, { recursive: true, withFileTypes: true })
    .filter((item) => !item.isDirectory()).map((item) => relative(COPY, join(item.parentPath, item.name)));
  const files = {};
  const findings = Object.keys(lock).filter((name) => !present.includes(name)).map((name) => `${COPY}/${name}: missing`);
  for (const name of present.sort()) {
    const content = readFileSync(join(COPY, name));
    if (!Object.hasOwn(lock, name)) findings.push(`${COPY}/${name}: not in the lock`);
    else if (blobHash(content) !== lock[name]) findings.push(`${COPY}/${name}: differs from the lock (no edit by hand: sync it)`);
    files[name] = content.toString('utf8');
  }
  if (findings.length) throw new Error(findings.join('\n'));

  const site = parse(files);
  const built = addressesOf(site);
  const published = JSON.parse(readFileSync('content/addresses.json', 'utf8'));
  const lost = published.filter((address) => !built.includes(address));
  const unlisted = built.filter((address) => !published.includes(address));
  if (lost.length || unlisted.length) {
    throw new Error(`content/addresses.json: published without a page: ${lost.join(' ') || 'none'}; `
      + `on a page but not listed: ${unlisted.join(' ') || 'none'}`);
  }
  writeFileSync('app/concepts/content.generated.ts', `// Generated from ${COPY} by scripts/build-concepts.mjs: do not edit by hand.
import type { Page } from './blocks';

export const INTRO: Page = ${JSON.stringify(site.intro)};
export const CONCEPTS: readonly Page[] = ${JSON.stringify(site.concepts)};
`);
  console.log(`build-concepts: ${site.concepts.length} concepts, ${built.length} addresses`);
}

if (import.meta.main) {
  try {
    build();
  } catch (error) {
    console.error(`build-concepts: ${error.message}`);
    process.exitCode = 1;
  }
}
