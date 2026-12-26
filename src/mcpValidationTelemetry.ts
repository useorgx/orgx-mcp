/** Closed validation summaries only. Private messages, paths and values stay local. */
export const VALIDATION_ISSUE_CODES = [
  'invalid_type', 'invalid_literal', 'unrecognized_keys', 'invalid_union',
  'invalid_union_discriminator', 'invalid_enum_value', 'invalid_string',
  'too_small', 'too_big', 'custom', 'invalid_intersection_types',
  'not_multiple_of', 'not_finite', 'invalid_value', 'invalid_format',
  // Rules of the public receipt standard (AWR), as the OrgX API names them.
  'schema.required', 'schema.additional_property', 'schema.type', 'schema.const', 'schema.enum',
  'schema.format', 'schema.pattern', 'schema.minLength', 'schema.maxLength', 'schema.minItems',
  'schema.maxItems', 'schema.minimum', 'schema.minProperties',
  'input.structure_limit', 'input.invalid_unicode', 'input.circular_reference', 'input.validation_failed',
  'semantic.terminal_action_timestamp', 'semantic.time_order', 'semantic.duplicate_id',
  'semantic.unknown_evidence_id', 'semantic.unknown_criterion_id', 'semantic.unknown_action_id',
  'semantic.unknown_expected_id', 'semantic.criterion_result_without_basis',
  'semantic.duplicate_criterion_result', 'semantic.succeeded_with_unmet_criterion',
  'semantic.verified_without_verifier', 'semantic.verified_without_timestamp',
  'semantic.verified_without_checks', 'semantic.inconsistent_verification_status',
  'semantic.inconsistent_authority', 'semantic.unresolved_provenance_path',
  'semantic.expected_range_order', 'semantic.duplicate_trace_commitment',
] as const;
const knownCodes = new Set<string>(VALIDATION_ISSUE_CODES);
const MAX_ISSUES = 20;
export type ValidationTelemetrySummary = {
  validationIssueCount?: number;
  validationIssueCodes?: string[];
  validationIssuesTruncated?: boolean;
};
export function summarizeValidationIssues(value: unknown): ValidationTelemetrySummary {
  if (!Array.isArray(value)) return {};
  const codes = new Set<string>();
  for (const issue of value.slice(0, MAX_ISSUES)) {
    if (!issue || typeof issue !== 'object' || Array.isArray(issue)) continue;
    const code = (issue as { code?: unknown }).code;
    if (typeof code === 'string' && knownCodes.has(code)) codes.add(code);
  }
  return { validationIssueCount: Math.min(value.length, MAX_ISSUES),
    validationIssueCodes: [...codes].slice(0, 10), validationIssuesTruncated: value.length > MAX_ISSUES };
}

/**
 * The MCP SDK refuses arguments that miss the tool's input schema before the
 * tool runs, and reports it only as prose. Read back which kind of rule was
 * missed from the fixed opening of each line; the rest of the line, which can
 * name fields or quote values, is dropped.
 */
const REFUSED_ARGUMENTS = /^(?:MCP error -32602: )?Input validation error: Invalid arguments for tool [a-z0-9_]+: /;
const REFUSAL_OPENINGS: ReadonlyArray<readonly [RegExp, (typeof VALIDATION_ISSUE_CODES)[number]]> = [
  [/^(?:Required\b|Invalid input: expected |Expected )/, 'invalid_type'],
  [/^Unrecognized key/, 'unrecognized_keys'],
  [/^Invalid (?:option|enum value|literal value)/, 'invalid_value'],
  [/^(?:Too small|String must contain at least|Array must contain at least)/, 'too_small'],
  [/^(?:Too big|String must contain at most|Array must contain at most)/, 'too_big'],
  [/^Invalid (?:ISO |URL|url|UUID|uuid|datetime|string)/, 'invalid_format'],
  [/^Invalid input\b/, 'invalid_union'],
];
export function refusedArgumentIssues(content: unknown): Array<{ code: string }> | undefined {
  const first = Array.isArray(content) ? (content[0] as { text?: unknown } | undefined)?.text : undefined;
  if (typeof first !== 'string') return undefined;
  const opening = REFUSED_ARGUMENTS.exec(first.slice(0, 256));
  if (!opening) return undefined;
  return first.slice(opening[0].length).split('\n', MAX_ISSUES + 1)
    .map((line) => ({ code: REFUSAL_OPENINGS.find(([pattern]) => pattern.test(line))?.[1] ?? 'custom' }));
}
