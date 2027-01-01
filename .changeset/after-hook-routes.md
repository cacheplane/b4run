---
"@b4run/cli": patch
"@b4run/sdk": patch
---

A middleware `after` hook can now name the routes it applies to: `after: { routes: ["/chat", "/support/[tenant]"], run }`. Every other route runs as if the app had no `after` hook: the hook isn't called, text streams as the model writes it, and a graph's steps are saved as they happen. Entries are registered route ids, matched exactly. An entry that matches no route, an empty list or a wrong shape stops the server from starting and fails `b4 check` with the new code `B4_E1012`. `b4 check` now imports the middleware file to read the list; if the import fails, it says so and still passes. `after: fn` still applies to every route.
