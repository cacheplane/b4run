# Agent Protocol HTTPS and WSS rehearsal, 2026-12-17

**Local TLS passed. Authenticated remote qualification remains open.**
No staged Agent Protocol endpoint and matching runtime bearer were available.
Production activation, the hub floor and the website hold are unchanged.

## What ran

- Published 0.15.10 from the [app integration lock](https://github.com/cacheplane/b4app/blob/e14aaaf7705f0d5f13c5368af9aeefcd6f04af10/Tests/B4Runtime/package-lock.json), corresponding to [b4run d665fb556](https://github.com/cacheplane/b4run/commit/d665fb556d15e30a0ff46cdd61e61514cbf07c77). Node 24.20.0 on macOS arm64.
- A private loopback HTTPS listener used the published runtime's HTTP and upgrade handlers with SQLite, a temporary TLS certificate and a fresh bearer. Only the probe process trusted the certificate. No machine trust settings changed.
- The [transport check](../../../test/agent-protocol/README.md#authenticated-https-and-wss) passed with a deterministic graph and with OpenAI `gpt-5.4-mini`. The final provider-backed run made one successful model request with tools disabled.
- Missing and incorrect credentials were refused for both thread reads and upgrades. A valid bearer allowed subscription and a single admitted start. The client disconnected after the start event, confirmed settlement over HTTPS, then restored the subscription on a new socket. Both subsequent lifecycle events replayed in order and the stored reply matched.

## Remaining evidence

Run the same probe and the Swift live check through an approved staging
ingress using the deployment's runtime credential. Verify the deployed build
and provider independently. This rehearsal covers neither remote routing
and certificate provisioning nor a signed Mac or physical phone. Leave both
live remote evidence rows open until those transport checks run remotely.
