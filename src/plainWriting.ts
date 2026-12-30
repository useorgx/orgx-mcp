/**
 * How the words a person reads in OrgX lists, cards and questions are written.
 * Clients write these fields, so the rule sits on the fields themselves. The
 * same limits guide OrgX's own agents (orgx lib/agents/prompts/plainWriting).
 */
export const PLAIN_TITLE =
  'Up to 8 plain words naming one thing; no id, version, date or subtitle after a dash.';
export const PLAIN_SUMMARY =
  'One plain sentence, up to 25 words, saying the result or point, not a list of contents.';
export const PLAIN_QUESTION =
  'One question, up to 20 plain words, answerable in a sentence; background goes in context.';
