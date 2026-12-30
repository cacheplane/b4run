"use client"

import { useId, useState } from "react"
import { HomebrewCommands } from "../HomebrewCommands"
import { Button } from "../ui/Button"
import { Icon } from "../ui/Icon"
import styles from "./home.module.css"

export function HomebrewInstall() {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <>
      <Button
        variant="secondary"
        className={styles.homebrew ?? ""}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        Install with Homebrew
        <Icon name="chevronRight" />
      </Button>
      <div id={id} hidden={!open} className={styles.install}>
        {open && (
          <div>
            <HomebrewCommands surface="home" />
          </div>
        )}
      </div>
    </>
  )
}
