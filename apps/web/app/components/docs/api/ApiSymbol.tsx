import type { Detail } from "../../../../lib/api/model"
import { index } from "../../../../lib/api/read.mjs"
import { DOCS_PAGES } from "../nav"
import { ApiCode, ApiTokens } from "./ApiCode"

/** Documentation is untrusted text. Render only inline code and safe links. */
function Description({ text }: { text: string }) {
  return text
    .split(/(`[^`\n]+`|\[[^\]\n]+\]\((?:https:\/\/|\/docs\/)[^\s)]+\))/g)
    .map((part, i) => {
      const key = `${i}-${part}`
      if (part.startsWith("`") && part.endsWith("`") && part.length > 1)
        return (
          <code key={key} className="mdx-inline-code">
            {part.slice(1, -1)}
          </code>
        )
      const link = /^\[([^\]]+)\]\(((?:https:\/\/|\/docs\/)[^\s)]+)\)$/.exec(part)
      return link ? (
        <a href={link[2]} key={key}>
          {link[1]}
        </a>
      ) : (
        part
      )
    })
}

export function ApiSymbol({
  detail,
  entryHref,
  version,
  guide,
}: {
  detail: Detail
  entryHref: string
  version: string
  guide: string
}) {
  const {
    kind,
    name,
    importPath,
    source,
    summary,
    deprecated,
    remarks,
    signatures,
    links,
    parameters,
    returns,
    members,
    examples,
    aliases,
  } = detail
  const [returnType, ...returnNotes] = returns?.split(" — ") ?? []
  const guideTitle = DOCS_PAGES.find((page) => page.href === guide)?.label ?? "Read the guide"
  const alternates = aliases?.flatMap((href) => index.symbols.filter((s) => s.href === href))
  return (
    <div data-api-symbol>
      <div className="api-meta">
        <span className="api-tag">{kind}</span>
        <a href={entryHref}>{importPath}</a> · v{version}
        {source && (
          <a href={`https://github.com/cacheplane/b4run/blob/main/${source}`} className="ml-auto">
            View source
          </a>
        )}
      </div>
      <h1>{name}</h1>
      {summary && (
        <p>
          <Description text={summary} />
        </p>
      )}
      {deprecated !== undefined && (
        <blockquote>
          <strong>Deprecated</strong> <Description text={deprecated} />
        </blockquote>
      )}
      <ApiCode title="Import" code={detail.importStatement} />
      {remarks && (
        <p className="whitespace-pre-line">
          <Description text={remarks} />
        </p>
      )}
      {signatures.length > 0 && (
        <>
          <h2 id="signature">Signature</h2>
          {signatures.map((code) => (
            <ApiCode key={code} code={code} links={links} />
          ))}
        </>
      )}
      {parameters.length > 0 && (
        <>
          <h2 id="parameters">Parameters</h2>
          <dl>
            {parameters.map(({ name, type, description, optional }) => (
              <div key={`${name}-${type}`} className="api-member">
                <dt className="api-meta">
                  <code className="mdx-inline-code">{name}</code>{" "}
                  <code>
                    <ApiTokens code={type} links={links} />
                  </code>{" "}
                  <span className="api-tag">{optional ? "Optional" : "Required"}</span>
                </dt>
                {description && (
                  <dd>
                    <Description text={description} />
                  </dd>
                )}
              </div>
            ))}
          </dl>
        </>
      )}
      {returns && (
        <>
          <h2 id="returns">Returns</h2>
          <code>
            <ApiTokens code={returnType ?? returns} links={links} />
          </code>
          {returnNotes.length > 0 && (
            <p>
              <Description text={returnNotes.join(" — ")} />
            </p>
          )}
        </>
      )}
      {members.length > 0 && (
        <>
          <h2 id="members">Members</h2>
          <dl>
            {members.map(({ name, anchor, signature, description }) => (
              <div key={anchor} id={anchor} className="api-member">
                <dt>
                  <a href={`#${anchor}`}>
                    <code>{name}</code>
                  </a>
                </dt>
                <dd>
                  <code>
                    <ApiTokens code={signature} links={links} />
                  </code>
                </dd>
                {description && (
                  <dd>
                    <Description text={description} />
                  </dd>
                )}
              </div>
            ))}
          </dl>
        </>
      )}
      {detail.throws?.length ? (
        <>
          <h2 id="throws">Throws</h2>
          {detail.throws.map((t) => (
            <p key={t}>
              <Description text={t} />
            </p>
          ))}
        </>
      ) : null}
      {examples.length > 0 && (
        <>
          <h2 id="examples">{examples.length === 1 ? "Example" : "Examples"}</h2>
          {examples.map((code) => (
            <ApiCode key={code} code={code} />
          ))}
        </>
      )}
      {alternates?.length ? (
        <>
          <h2 id="aliases">Also exported as</h2>
          {alternates.map((s) => (
            <p key={s.href}>
              <a href={s.href}>
                {s.name} from {s.importPath}
              </a>
            </p>
          ))}
        </>
      ) : null}
      {detail.usage && (
        <details className="api-member">
          <summary>Package notes</summary>
          <p>
            <Description text={detail.usage} />
          </p>
        </details>
      )}
      <h2 id="related-guides">Related guides</h2>
      <a href={guide}>{guideTitle} →</a>
    </div>
  )
}
