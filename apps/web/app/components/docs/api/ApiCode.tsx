import { Pre } from "../../mdx/CodeBlock"
import { IntentLink } from "../IntentLink"

const keyword =
  /^(?:import|export|from|default|declare|type|function|class|extends|const|interface|readonly|async|return|new|enum|namespace|implements)$/

export function ApiTokens({ code, links = {} }: { code: string; links?: Record<string, string> }) {
  // Keep literals and comments opaque, even if they mention a public type.
  const tokens = code.split(
    /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|[a-zA-Z_$][\w$]*)/g,
  )
  return tokens.map((token, i) => {
    const href = Object.hasOwn(links, token) ? links[token] : undefined
    const key = `${i}-${token}`
    if (href?.startsWith("/docs/api/"))
      return (
        <IntentLink key={key} href={href}>
          {token}
        </IntentLink>
      )
    return keyword.test(token) ? (
      <span className="api-keyword" key={key}>
        {token}
      </span>
    ) : (
      token
    )
  })
}

export function ApiCode({
  code,
  title = "TypeScript",
  links = {},
}: {
  code: string
  title?: string
  links?: Record<string, string>
}) {
  return (
    <Pre data-language="ts" data-long-lines data-rehype-pretty-code-title={title}>
      <code>
        <span data-line="">
          <ApiTokens code={code} links={links} />
        </span>
      </code>
    </Pre>
  )
}
