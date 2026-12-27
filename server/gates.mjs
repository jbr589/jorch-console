// A question of jorch as a page shows it: its answers, and whether jorch alone has worded it.

// `gate.options` is a list of [label, act, description], the recommended one first. Of another shape, no answer is shown.
function answers(options) {
  let list;
  try {
    list = JSON.parse(options);
  } catch {
    return [];
  }
  const fits = (one) => Array.isArray(one) && one.length === 3 && typeof one[0] === 'string'
    && (one[1] === null || typeof one[1] === 'string') && typeof one[2] === 'string';
  return Array.isArray(list) && list.every(fits) ? list.map(([label, , text]) => ({ label, text })) : [];
}

/**
 * Of a row of `gate`; `waits`, whether it waits for an answer, else it has none to show. jorch alone words the go of a plan, a
 * closure, and the arbitration of a second failure, whose subject is empty: in any other question a session has a say.
 */
export const questionOf = ({ type, plan, subject, options }, waits) => ({
  options: waits ? answers(options) : null,
  byJorch: (type === 'go' && plan !== null) || type === 'closure' || (type === 'arbitration' && subject === ''),
});
