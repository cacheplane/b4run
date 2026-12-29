import { AppPage, DraftBanner } from "../AppPage"
import { appMetadata } from "../metadata"

export const metadata = appMetadata({
  path: "/app/privacy",
  title: "Agent Workspace privacy",
  description: "How Agent Workspace handles your data.",
})

export default function Page() {
  return (
    <AppPage>
      <DraftBanner />
      <h1>Privacy</h1>
      <p>
        Placeholder. The owner writes the privacy policy for Agent Workspace before launch. This is
        separate from the privacy policy for the B4.run framework and website.
      </p>
    </AppPage>
  )
}
