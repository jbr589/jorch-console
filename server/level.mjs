// The level asked for the work of a plan, from schema 6: a tier, which stands for a model, and an effort, as `levelOf` in
// src/plan.mjs of jorch. It is what was asked, never the model, which only the installed jorch knows.
const PARTS = ['tier', 'effort'];

/**
 * The go that counts for the plan and the revision given: the last one decided, before the time given when it is not NULL.
 */
export const LAST_GO = `SELECT tier, effort FROM gate WHERE type = 'go' AND decision = 'go' AND plan = ? AND revision = ?
  AND decided_at < ifnull(?, 9e999) ORDER BY decided_at DESC, id DESC LIMIT 1`;

/**
 * The fields of the task of a plan, which end at the first empty line, as jorch reads them: `field(name)` is the value of one, or
 * null. Null instead of `field` for a text without a task.
 */
export function taskFields(text) {
  const body = text.replaceAll('\r\n', '\n').replace(/^---\n[\s\S]*?\n---\n/, '');
  const task = body.split(/^## /m).slice(1).map((section) => /^(.*)\n?([\s\S]*)$/.exec(section).slice(1))
    .find(([title]) => title.trim() === 'Task')?.[1];
  if (task === undefined) return null;
  // A field may go on over indented lines.
  const fields = task.trim().split(/\n\s*\n/, 1)[0].replace(/\n {2,}(?=\S)/g, ' ').split('\n');
  return (name) => {
    const found = fields.map((line) => line.match(`^- ${name}:(?: ([^]*))?$`)).find(Boolean);
    return found?.[1]?.trim() || null;
  };
}

/** What the text of a plan asks: only the fields of its task count. */
export function levelInText(text) {
  const field = taskFields(text);
  return Object.fromEntries(PARTS.map((name) => [name, field?.(name) ?? null]));
}

/**
 * What a page says was asked, or null when nothing was. `go`: the row of `LAST_GO`, if any. `text`: what `levelInText` gives, null
 * when the text cannot be read; a part that the go does not give is then `unread`, or left out without that word.
 */
export function levelSaid(go, text, unread = null) {
  const parts = PARTS.map((name) => [name, go?.[name] ?? (text ? text[name] : unread)]).filter(([, value]) => value);
  return parts.map(([name, value]) => `${name} ${value}`).join(', ') || null;
}
