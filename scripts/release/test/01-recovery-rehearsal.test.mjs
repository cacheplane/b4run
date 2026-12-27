// Run the other half on a second existing test worker. The explicit fault
// harness still runs both files serially.
import { registerRecoveryInterruptions } from "./support/recovery-interruptions.mjs"

registerRecoveryInterruptions("after")
