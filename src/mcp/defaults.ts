// Every value someone might tune, as plain data. Nothing here computes, reads the environment or imports.

/** Bounds on the MCP door. */
export interface McpSettings {
  /** Levels of relations a tool's result includes. Deeper pulls whole relations into the agent's context. */
  selectionDepth: number;
  /** Largest entry one tool may have in the listing, in characters of JSON. */
  maxToolSchemaChars: number;
  /** Largest `tools/list` answer, in characters of JSON. Clients cut or refuse one much larger. */
  maxToolListChars: number;
}

/** What the MCP helpers and `checkMcpBudget` use when the app overrides nothing. */
export const MCP_DEFAULTS: Readonly<McpSettings> = Object.freeze({
  selectionDepth: 1,
  maxToolSchemaChars: 40_000,
  maxToolListChars: 250_000,
});
