import type { LogFields, Logger } from './logger.ts';

/** One line a recording logger was given. */
export interface LogLine {
  level: keyof Logger;
  message: string;
  fields?: LogFields;
}

/** A logger that keeps its lines, for tests. */
export interface RecordingLogger extends Logger {
  /** Every line so far, in order. */
  lines: LogLine[];
}

/**
 * Makes a logger that keeps every line it is given.
 *
 * @returns The logger, with its lines.
 */
export function recordingLogger(): RecordingLogger {
  const lines: LogLine[] = [];
  const record =
    (level: keyof Logger) =>
    (message: string, fields?: LogFields): void => {
      lines.push(fields === undefined ? { level, message } : { level, message, fields });
    };
  return { lines, info: record('info'), warn: record('warn'), error: record('error') };
}
