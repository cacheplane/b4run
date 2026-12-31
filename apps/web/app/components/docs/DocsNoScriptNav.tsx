import { API_REFERENCE_PAGES } from "./api-reference-pages"
import { DOCS_AREAS } from "./doc-sections"
import { navFor, sidebarLabel } from "./nav"

/** Complete ordinary-link fallback for both audiences without client routing. */
export function DocsNoScriptNav() {
  return (
    <noscript>
      <details data-docs-noscript-nav className="lg:hidden mb-6 rounded-menu bg-surface">
        <summary data-ui="nav-group">Documentation menu</summary>
        {DOCS_AREAS.map((area) => (
          <nav
            key={area.id}
            aria-label={`${area.label} documentation`}
            className="border-t border-rule py-2"
          >
            <a href={area.href} data-ui="nav-group">
              {area.label}
            </a>
            {navFor(area.id).map((section) => (
              <div key={section.label} className="py-2">
                <p className="px-3 text-small font-semibold">{section.label}</p>
                <ul>
                  {section.items.map((item) => (
                    <li key={item.href}>
                      <a href={item.href} data-ui="nav-item">
                        {sidebarLabel(item.label)}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {area.id === "framework" && (
              <details>
                <summary data-ui="nav-group">API packages</summary>
                {API_REFERENCE_PAGES.map(({ href, label }) => (
                  <a key={href} data-ui="nav-item" href={href}>
                    {label}
                  </a>
                ))}
              </details>
            )}
          </nav>
        ))}
      </details>
    </noscript>
  )
}
