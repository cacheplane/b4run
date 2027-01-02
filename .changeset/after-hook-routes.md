---
"@b4run/cli": patch
"@b4run/sdk": patch
---

A middleware `after` hook can now name the routes it applies to: `after: { routes: ["/chat", "/support/[tenant]"], run }`. Every other route runs as if the app had no `after` hook: the hook isn't called, text streams as the model writes it, and a graph's steps are saved as they happen. Entries are registered route ids, matched exactly. An entry that matches no route, an empty list or a wrong shape stops the server from starting, and fails `b4 check` and `b4 build`, with the new code `B4_E1012`. Both commands now import the middleware file to read the list. Neither reads `.env`, so if the file needs a secret at import, they say on stderr that the list wasn't checked and carry on. `b4 check` now fails on a middleware file that doesn't parse. `after: fn` still applies to every route.
