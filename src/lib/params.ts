/** Parse a hyperparameter input field using the type of the method's default value. */
export function coerceParam(defaultValue: unknown, input: string): unknown {
  const text = input.trim();
  if (typeof defaultValue === "number" || (typeof defaultValue === "string" && isNumeric(text))) {
    if (!isNumeric(text)) throw new Error(`Not a number: ${input}`);
    return Number(text);
  }
  if (typeof defaultValue === "boolean") {
    if (text !== "true" && text !== "false") throw new Error(`Not true/false: ${input}`);
    return text === "true";
  }
  if (typeof defaultValue === "string") return text;
  return JSON.parse(text) as unknown;
}

export function formatParam(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

function isNumeric(text: string): boolean {
  return text !== "" && Number.isFinite(Number(text));
}
