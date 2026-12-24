/** The words for the characters that the server has left out of a text: `left` of them, one at least. */
export const leftOut = (left: number) => left === 1 ? { said: '1 character is', them: 'it' } : { said: `${left} characters are`, them: 'them' };
