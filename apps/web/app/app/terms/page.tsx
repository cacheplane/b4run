import { AppPage, DraftBanner } from "../AppPage"
import { appMetadata } from "../metadata"

export const metadata = appMetadata({
  path: "/app/terms",
  title: "Agent Workspace terms",
  description: "Terms of use for Agent Workspace.",
})

export default function Page() {
  return (
    <AppPage>
      <DraftBanner />
      <h1>Terms</h1>
      <p>Placeholder. The owner writes these terms of use for Agent Workspace before launch.</p>
    </AppPage>
  )
}
