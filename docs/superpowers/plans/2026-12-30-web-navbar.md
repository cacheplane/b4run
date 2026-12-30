# Website navigation implementation plan

**Goal** Match Threadplane's navigation with the approved B4.run links, GitHub stars and Download.

**Architecture** Share typed panel content and rendering between desktop disclosures and mobile drill-downs. Cache public repository metadata independently of page rendering.

**Tech stack** Next.js, React, CSS Modules, Vitest and Playwright.

- [x] Update apps/web/app/components/homepage/header.test.tsx for three disclosures, direct Blog, GitHub and Download links, and shortcut-only header search.
- [x] Define A1, B1 and C1 in site-links.ts and render them in NavPanel.tsx. Use the shared Icon and SiteLink primitives.
- [x] Wire HeaderInner.tsx and MobileMenu.tsx to the same panels. Check keyboard dismissal, pointer transit, mobile back and viewport changes in a production browser session.
- [x] Serve a bounded, cached star count from app/api/github-stars/route.ts. Keep GitHub usable on failure.
- [x] Run web lint, typecheck, tests, production build and browser checks. Check the SEO manifest.
