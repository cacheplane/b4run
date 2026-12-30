import { AppStore } from "../../../components/phone/AppStore"
import { PhoneShots } from "../../../components/phone/PhoneShots"
import { AppPage } from "../../AppPage"
import { appMetadata } from "../../metadata"

export const metadata = appMetadata({
  path: "/app/help/iphone",
  title: "Agent Workspace on iPhone",
  description: "Pair your iPhone with Agent Workspace on your Mac.",
})

export default function Page() {
  return (
    <AppPage>
      <h1>Agent Workspace on iPhone</h1>
      <p>
        The iPhone app is on the <AppStore />, for iOS 26 or later. These steps connect it to your
        Mac.
      </p>
      <h2>Pair your iPhone</h2>
      <ol>
        <li>
          On your Mac, open Agent Workspace, go to Settings, then Remote access, and choose “Add
          your iPhone”.
        </li>
        <li>
          On your iPhone, open Agent Workspace and scan the code. You can also point the iPhone’s
          Camera at the code and tap the link it shows.
        </li>
        <li>
          Confirm the pairing on your iPhone. The code works once and expires after 5 minutes; ask
          your Mac for a new one if it has expired.
        </li>
      </ol>
      <p>Once it is paired, the iPhone shows the threads on your Mac.</p>
      <PhoneShots ids={["threads"]} />
      <h2>Get the Mac app</h2>
      <p>
        The iPhone app works with Agent Workspace on a Mac. <a href="/app">Download it</a> first.
      </p>
    </AppPage>
  )
}
