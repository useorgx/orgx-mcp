import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import type {
  JsonSchemaType,
  JsonSchemaValidator,
  jsonSchemaValidator,
} from '@modelcontextprotocol/sdk/validation/types.js';

const MAX_CACHED_VALIDATORS = 512;

/**
 * Memoizes compiled AJV validators by object identity (WeakMap fast path) and
 * serialized JSON Schema so repeated Durable Object wake-ups and MCP client
 * listTools() handshakes reuse the exact compiled validator instead of
 * re-running AJV codegen or JSON.stringify per schema.
 */
export class CachedAjvJsonSchemaValidator implements jsonSchemaValidator {
  private readonly inner = new AjvJsonSchemaValidator();
  private readonly byRef = new WeakMap<object, JsonSchemaValidator<unknown>>();
  private readonly byJson = new Map<string, JsonSchemaValidator<unknown>>();

  getValidator<T>(schema: JsonSchemaType): JsonSchemaValidator<T> {
    if (schema && typeof schema === 'object') {
      const refHit = this.byRef.get(schema);
      if (refHit) {
        return refHit as JsonSchemaValidator<T>;
      }
    }
    const key = JSON.stringify(schema);
    let compiled = this.byJson.get(key);
    if (!compiled) {
      compiled = this.inner.getValidator<T>(schema) as JsonSchemaValidator<unknown>;
      if (this.byJson.size >= MAX_CACHED_VALIDATORS) {
        this.byJson.clear();
      }
      this.byJson.set(key, compiled);
    }
    if (schema && typeof schema === 'object') {
      this.byRef.set(schema, compiled);
    }
    return compiled as JsonSchemaValidator<T>;
  }
}

let sharedValidator: CachedAjvJsonSchemaValidator | undefined;

export function getSharedJsonSchemaValidator(): CachedAjvJsonSchemaValidator {
  return (sharedValidator ??= new CachedAjvJsonSchemaValidator());
}
