/** PostgreSQL decodes unrelated strings when extracting JSON fields, and
 * rejects escaped NULs and lone surrogates. For server-generated ASCII
 * fields only, replace each Unicode introducer with an escaped backslash
 * in the lookup copy. Read original text for any application data. */
export function runtimeFields(
  column: "payload" | "i.payload" | "r.payload" | "u.payload" | "j.payload",
) {
  return `replace(${column},chr(92)||'u',chr(92)||'u005c')::json`
}
