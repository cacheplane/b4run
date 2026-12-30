import { HomebrewCommands } from "../../components/HomebrewCommands"
import styles from "./download.module.css"

export function Homebrew() {
  return (
    <div data-ui="panel" className={styles.brew}>
      <p className={styles.brewTitle}>Or use Homebrew</p>
      <HomebrewCommands surface="download" />
    </div>
  )
}
