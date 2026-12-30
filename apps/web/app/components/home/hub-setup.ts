import type { CtaId } from "../../lib/analytics/events"

/* The commands that start a hub, copied line for line from cacheplane/b4app at
   159d1c04: Hub/deploy/compose/README.md, "First run", and Hub/chart/b4hub/README.md,
   "Install". Change them only with those files. */

interface HubSetup {
  readonly id: "compose" | "helm"
  readonly label: string
  readonly commands: readonly string[]
  /** What has to be there before the commands work. */
  readonly before: string
  readonly guide: { readonly href: string; readonly label: string; readonly ctaId: CtaId }
  /** The copy button. */
  readonly copyId: CtaId
}

export const HUB_SETUPS: readonly HubSetup[] = [
  {
    id: "compose",
    label: "Docker Compose",
    commands: [
      "docker compose --profile tls up -d",
      'docker compose run --rm migrate seed --org acme --org-name Acme --user you --name "Your Name" --email you@example.com',
      "docker compose run --rm migrate enroll --user you",
    ],
    before: "Write .env and the secrets files first. The Compose guide shows how.",
    guide: {
      href: "https://github.com/cacheplane/b4app/blob/main/Hub/deploy/compose/README.md",
      label: "Read the Compose guide",
      ctaId: "home_hub_compose",
    },
    copyId: "home_hub_copy_compose",
  },
  {
    id: "helm",
    label: "Helm",
    commands: [
      "helm install b4hub oci://ghcr.io/cacheplane/charts/b4hub --version <v> -f values.yaml",
    ],
    before:
      "Needs Helm 4. Write values.yaml and the database Secret first, and put the chart version in place of <v>.",
    guide: {
      href: "https://github.com/cacheplane/b4app/blob/main/Hub/chart/b4hub/README.md",
      label: "Read the Helm guide",
      ctaId: "home_hub_helm",
    },
    copyId: "home_hub_copy_helm",
  },
]
