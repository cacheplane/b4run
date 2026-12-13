/**
 * Thread authorization: may this caller create, read, mutate or destroy this
 * thread?
 *
 * Active, and inert in development: `src/auth.ts` resolves one local principal
 * when no `B4_INTERNAL_TOKEN` is set, and that principal owns every thread it
 * creates. Behind the deployed proxy each visitor is its own principal, so a
 * visitor sees only the threads it created. Without this file every thread
 * endpoint is open to anyone who can name a thread id. The policy is
 * deny-by-default and only a principal from `src/auth.ts` can open it.
 *
 * Route middleware protects access to each agent. This policy controls who
 * may read or modify a thread across all agents that contribute to it.
 *
 * Run `b4 docs thread-access` for the full reference.
 */

import { ownedThreads } from "@b4run/sdk"

import type { Principal } from "./auth.js"

// `ownedThreads` is the common policy as a value. What it does, and why:
//
// - `POST /threads`, and every run endpoint that finds no row for the id it was
//   given, asks under `action: "create"`. That create is permitted for a caller
//   with a principal and stamps the thread `{ ownerId }`, under a reserved key no
//   client can write. Every later request is checked against that stamp,
//   `req.thread.access`, never `thread.metadata`, which is client-supplied.
// - So a first AG-UI turn on a browser-chosen `threadId` (`POST /agui/{routeId}`)
//   is served: it creates the row. The cost: ownership of a client-chosen id is
//   first come, first served. Generate a fresh UUID in the AG-UI client.
//   Use separate ids for standard Threads created with `POST /threads`.
//   Each transport refuses ids already claimed through the other.
// - A request for a thread with no row is denied before any admin branch, so
//   "not yours" and "never existed" are the same answer.
// - Admins (`adminsRead`) may read every thread, and threads created before
//   this app had a policy; they never update or delete another caller's.
//
// Need more than ownership? Write the policy yourself with `defineThreadAccess`.
export default ownedThreads<Principal>({ adminsRead: (user) => user.isAdmin })
