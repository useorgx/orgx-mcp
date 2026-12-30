import { z } from 'zod';

/**
 * A field whose shape a client reads as words, while the full schema still
 * checks what it sends and says which entry is wrong. For deep, rarely used
 * shapes only: ChatGPT once left out a 14.9 KB OrgX tool without saying so, and
 * the largest one it is known to have called was 11.1 KB.
 */
export function shapeInWords<Shape extends z.ZodRawShape>(full: z.ZodType, listed: Shape, words: string) {
  return z.looseObject(listed).superRefine((value, context) => {
    for (const issue of full.safeParse(value).error?.issues ?? [])
      context.addIssue({ ...issue } as Parameters<typeof context.addIssue>[0]);
  }).describe(words);
}
