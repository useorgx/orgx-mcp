import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';

type Issue = { code?: string; message: string; path?: PropertyKey[]; errors?: Issue[][] };
const MAX_LINES = 6;

/** The branch the agent was closest to: fewest problems, and the deepest first one. */
function closest(branches: Issue[][]): Issue[] {
  const depth = (issues: Issue[]) => Math.max(0, ...issues.map((issue) => issue.path?.length ?? 0));
  return [...branches].sort((a, b) => depth(b) - depth(a) || a.length - b.length)[0] ?? [];
}

function flatten(issues: Issue[], base: PropertyKey[] = []): Issue[] {
  return issues.flatMap((issue) => {
    const path = [...base, ...(issue.path ?? [])];
    const inner = issue.code === 'invalid_union' && issue.errors?.length ? closest(issue.errors) : [];
    return inner.length ? flatten(inner, path) : [{ ...issue, path }];
  });
}

/**
 * When a field accepts several shapes, the SDK says only "Invalid input at
 * fields", so an agent repeats the same call. Say what was wrong with the shape
 * it came closest to. Every other error passes through unchanged.
 */
export function nameUnionProblem(error: unknown, schema: unknown, args: unknown, toolName: string): unknown {
  if (!(error instanceof McpError) || error.code !== ErrorCode.InvalidParams || !/(?:: |\n)Invalid input(?: at |\n|$)/.test(error.message)) return error;
  const parse = (schema as { safeParse?: (value: unknown) => { success: boolean; error?: { issues?: Issue[] } } } | undefined)?.safeParse;
  if (typeof parse !== 'function') return error;
  let issues: Issue[] | undefined;
  try { issues = parse.call(schema, args ?? {}).error?.issues; } catch { return error; }
  if (!issues?.length) return error;
  const lines = [...new Set(flatten(issues).map(({ message, path }) => path?.length ? `${message} at ${path.map(String).join('.')}` : message))];
  return new McpError(ErrorCode.InvalidParams, `Input validation error: Invalid arguments for tool ${toolName}: ${lines.slice(0, MAX_LINES).join('\n')}`);
}
