import { config } from "@b4run/cli"

export default config({
  server: { agui: { clientForwardedProps: { "/support-bot": ["responseSchema"] } } },
})
