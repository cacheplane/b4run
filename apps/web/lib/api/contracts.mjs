import snapshot from "../../generated/api/index.json" with { type: "json" }

const declarations = new Map(snapshot.symbols.map((s) => [s.id, s]))

/** Keep the reviewed source fingerprints as verification inputs. Readers
 * follow a link to the current declaration, including all its overloads. */
export function contractLink(key) {
  const id = key.replace("#.", "").replace(":", "#")
  const item = declarations.get(id)
  if (!item) throw new Error(`Missing public declaration for ${key}`)
  return { href: item.href, label: `View the ${item.name} declaration` }
}
