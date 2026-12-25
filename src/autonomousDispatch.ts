import { z } from 'zod';

/** A caller may narrow credential authority, never opt out of inherited policy. */
export const autonomousSpawnSchema = z.literal(true).optional().describe(
  'Set true for unattended or scheduled work. Narrows execution to the existing autonomous credential policy; never grants org-key fallback or additional effects. False is not supported and cannot clear inherited restrictions.'
);

type RecordValue = Record<string, unknown>;
type SpawnBackendTool = 'spawn_agent_task' | 'handoff_task';
const record = (value: unknown): RecordValue | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as RecordValue : null;

function backendToolProperties(catalog: unknown, targetTool: SpawnBackendTool): RecordValue | null {
  const tools = record(catalog)?.tools;
  if (!Array.isArray(tools)) return null;
  const entries = tools.map(record).filter((tool): tool is RecordValue =>
    Boolean(tool && (tool.id === `chatgpt.${targetTool}` || tool.id === targetTool))
  );
  return entries.length === 1 ? record(record(entries[0].parameters)?.properties) : null;
}

function supportsLiteral(fieldValue: unknown, type: 'boolean' | 'string', value: true | 'bounded_text_only'): boolean {
  const field = record(fieldValue);
  if (field?.type !== type) return false;
  const hasConst = Object.hasOwn(field, 'const');
  const hasEnum = Object.hasOwn(field, 'enum');
  return (hasConst || hasEnum) &&
    (!hasConst || field.const === value) &&
    (!hasEnum || (Array.isArray(field.enum) && field.enum.length === 1 && field.enum[0] === value));
}

/** Read the existing backend tool catalog; a generic boolean is not this contract. */
export function backendSupportsAutonomousSpawn(catalog: unknown): boolean {
  return supportsLiteral(backendToolProperties(catalog, 'spawn_agent_task')?.autonomous, 'boolean', true);
}

export function backendSupportsBoundedTextSpawn(catalog: unknown, targetTool: SpawnBackendTool): boolean {
  return supportsLiteral(backendToolProperties(catalog, targetTool)?.execution_profile, 'string', 'bounded_text_only');
}

/** Fresh support for every requested narrowing is required, including after a backend rollback. */
export async function checkAutonomousSpawnSupport(
  args: RecordValue,
  loadCatalog: () => Promise<unknown>,
  targetTool: SpawnBackendTool = 'spawn_agent_task'
): Promise<{ ok: true } | { ok: false; message: string; details: RecordValue }> {
  if (args.autonomous === undefined && args.execution_profile === undefined) return { ok: true };
  if (args.autonomous !== undefined && (args.autonomous !== true || targetTool !== 'spawn_agent_task')) {
    return { ok: false, message: 'autonomous must be the literal true; omit it for ordinary work.',
      details: { code: 'invalid_autonomous_declaration' } };
  }
  if (args.execution_profile !== undefined && args.execution_profile !== 'bounded_text_only') {
    return { ok: false, message: 'execution_profile must be bounded_text_only; omit it for ordinary work.',
      details: { code: 'invalid_execution_profile' } };
  }
  let catalog: unknown;
  try {
    catalog = await loadCatalog();
  } catch {
    // Unavailable discovery cannot prove that the app will enforce either narrowing.
  }
  if (args.autonomous === true && !backendSupportsAutonomousSpawn(catalog)) {
    return {
      ok: false,
      message: 'The OrgX backend has not confirmed autonomous credential narrowing support. No work was dispatched.',
      details: { code: 'autonomous_dispatch_unsupported', required_backend_tool: 'chatgpt.spawn_agent_task',
        required_field: 'autonomous', required_value: true },
    };
  }
  if (args.execution_profile === 'bounded_text_only' && !backendSupportsBoundedTextSpawn(catalog, targetTool)) {
    return {
      ok: false,
      message: 'The OrgX backend has not confirmed bounded text execution support. No work was dispatched.',
      details: { code: 'bounded_execution_unsupported', required_backend_tool: `chatgpt.${targetTool}`,
        required_field: 'execution_profile', required_value: 'bounded_text_only' },
    };
  }
  return { ok: true };
}
