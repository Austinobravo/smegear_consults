/**
 * Structured server logging: one JSON object per line, so a log platform can
 * filter by `event`, `level` or `requestId` without parsing prose.
 *
 * Only flat primitive fields are accepted, and any field whose name suggests
 * personal or secret data is dropped before writing, as a second line of
 * defence behind the rule that callers never pass such data.
 */

type Level = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, string | number | boolean | null | undefined>;

const SENSITIVE_KEY = /e-?mail|phone|password|passwd|secret|token|cookie|authorization|nin|bvn|account|address|name|ip$|^ip|body|subject/i;

export function sanitizeFields(fields: LogFields): Record<string, string | number | boolean | null> {
  const clean: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    clean[key] = SENSITIVE_KEY.test(key) ? "[redacted]" : typeof value === "string" ? value.slice(0, 500) : value;
  }
  return clean;
}

const LEVELS: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * The minimum level written, from LOG_LEVEL (default "info"). Read straight from the environment
 * rather than the validated config: logging must keep working when the configuration is invalid.
 */
function threshold(): number {
  const configured = process.env.LOG_LEVEL as Level | undefined;
  return LEVELS[configured && configured in LEVELS ? configured : "info"];
}

function write(level: Level, event: string, fields: LogFields = {}) {
  if (LEVELS[level] < threshold()) return;
  const line = JSON.stringify({ level, time: new Date().toISOString(), event, ...sanitizeFields(fields) });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const log = {
  debug: (event: string, fields?: LogFields) => write("debug", event, fields),
  info: (event: string, fields?: LogFields) => write("info", event, fields),
  warn: (event: string, fields?: LogFields) => write("warn", event, fields),
  error: (event: string, fields?: LogFields) => write("error", event, fields),
};
