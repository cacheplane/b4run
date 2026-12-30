import { APP_STORE_URL } from "../site-links"
import { SiteLink } from "../ui/SiteLink"

/** The words "App Store", which become a link once the iPhone app's address is set. */
export function AppStore({ url = APP_STORE_URL }: { readonly url?: string | null }) {
  if (!url) return "App Store"
  return (
    <SiteLink href={url} data-cta-id="iphone_app_store">
      App Store
    </SiteLink>
  )
}
