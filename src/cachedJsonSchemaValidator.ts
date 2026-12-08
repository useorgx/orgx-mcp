import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import type {
  JsonSchemaType,
  JsonSchemaValidator,
  jsonSchemaValidator,
} from '@modelcontextprotocol/sdk/validation/types.js';

const MAX_CACHED_VALIDATORS = 512;

/**
 * Memoizes compiled AJV validators by serialized JSON Schema so repeated
 * Durable Object wake-ups and MCP client listTools() handshakes reuse the
 * exact compiled validator instead of re-running AJV codegen per schema.
 */
export class CachedAjvJsonSchemaValidator implements jsonSchemaValidator {
  private readonly inner = new AjvJsonSchemaValidator();
  private readonly cache = new Map<string, JsonSchemaValidator<unknown>>();

  getValidator<T>(schema: JsonSchemaType): JsonSchemaValidator<T> {
    const key = JSON.stringify(schema);
    const existing = this.cache.get(key);
    if (existing) {
      return existing as JsonSchemaValidator<T>;
    }
    const compiled = this.inner.getValidator<T>(schema);
    if (this.cache.size >= MAX_CACHED_VALIDATORS) {
      this.cache.clear();
    }
    this.cache.set(key, compiled as JsonSchemaValidator<unknown>);
    return compiled;
  }
}

let sharedValidator: CachedAjvJsonSchemaValidator | undefined;

export function getSharedJsonSchemaValidator(): CachedAjvJsonSchemaValidator {
  return (sharedValidator ??= new CachedAjvJsonSchemaValidator());
}
