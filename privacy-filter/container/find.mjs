// Memory and time grow faster than length, so long text is read in pieces.
// Pieces overlap so a name on a cut is still seen whole.
export const PIECE = 1200;
export const OVERLAP = 120;

export function pieces(text) {
  const result = [];
  for (let start = 0; start < text.length; start += PIECE - OVERLAP) {
    result.push(text.slice(start, start + PIECE));
    if (start + PIECE >= text.length) break;
  }
  return result;
}

const fold = (value) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/** Where a model's printed words sit in the text, ignoring spaces, case and accents. */
function position(text, printed, from) {
  const wanted = [...fold(printed.replace(/##/g, '')).replace(/\s+/g, '')];
  if (!wanted.length) return null;
  // Fold one character at a time, so each folded letter keeps its place.
  const letters = [];
  for (let at = 0; at < text.length; ) {
    const char = String.fromCodePoint(text.codePointAt(at));
    if (!/\s/.test(char)) for (const part of fold(char)) letters.push({ part, at, end: at + char.length });
    at += char.length;
  }
  for (let i = 0; i + wanted.length <= letters.length; i += 1) {
    if (letters[i].at >= from && wanted.every((part, offset) => letters[i + offset].part === part)) {
      return { start: letters[i].at, end: letters[i + wanted.length - 1].end };
    }
  }
  return null;
}

/**
 * Turns what a model printed back into the exact text it read. Models print
 * "O ' Connor" for "O'Connor", or "Kow" when they saw only part of "Kowalski".
 * Returns the whole words it came from, searching on from `from`.
 */
export function locate(text, printed, from = 0) {
  // A character cut in half prints as U+FFFD.
  const clean = printed.replace(/\uFFFD/g, '');
  const place = position(text, clean, from) ?? position(text, clean, 0);
  return place && widen(text, place.start, place.end);
}

const isWord = (char) => char !== undefined && /[\p{L}\p{M}\p{N}_]/u.test(char);
const isLink = (char) => char !== undefined && /['’-]/.test(char);

/** Grows a find to whole words, and across the marks inside "Mei-Ling" and "O'Connor". */
function widen(text, start, end) {
  if (isWord(text[start])) {
    while (isWord(text[start - 1]) || (isLink(text[start - 1]) && isWord(text[start - 2]))) start -= 1;
  }
  if (isWord(text[end - 1])) {
    while (isWord(text[end]) || (isLink(text[end]) && isWord(text[end + 1]))) end += 1;
  }
  return { text: text.slice(start, end), end };
}

/**
 * Finds people in a word-piece model's answer. `tokens` is every token in
 * order, people or not, so each can be matched to its place in the text. (The
 * library can join tokens itself, but it drops the marks between them.)
 */
export function people(text, tokens, minimum = 0.6) {
  const found = [];
  let from = 0;
  for (const { entity, word, score } of tokens) {
    const isPerson = /^(?:[BI]-)?PER$/.test(entity) && score >= minimum;
    let place;
    if (word === '[UNK]') {
      const next = /\S+/.exec(text.slice(from));
      if (!next) continue;
      place = { start: from + next.index, end: from + next.index + next[0].length };
    } else {
      place = position(text, word, from);
      if (!place) {
        if (isPerson) throw new Error('span not found in text');
        continue;
      }
    }
    from = place.end;
    if (isPerson) found.push(widen(text, place.start, place.end).text);
  }
  return [...new Set(found)];
}

/** Places a model's joined spans. Fails closed: a find we cannot place must not be stored. */
export function placed(text, spans) {
  let from = 0;
  return spans.map(({ label, word }) => {
    const place = locate(text, word, from);
    if (!place) throw new Error('span not found in text');
    from = place.end;
    return { label, text: place.text };
  });
}

// One request at a time, so memory stays at one piece whatever arrives.
let queue = Promise.resolve();
export function find(texts, load) {
  const run = queue.then(async () => {
    const models = await load();
    const spans = new Map();
    for (const text of texts) {
      for (const piece of pieces(text)) {
        if (!piece.trim()) continue;
        for (const model of models) {
          for (const span of await model(piece)) {
            const value = span.text.trim();
            if (value) spans.set(`${span.label}\n${value}`, { label: span.label, text: value });
          }
        }
      }
    }
    return [...spans.values()];
  });
  queue = run.catch(() => {});
  return run;
}
