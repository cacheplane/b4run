import { Composition, registerRoot } from "remotion"
import { Film } from "./Film"
import { Guarded } from "./films/guarded/Guarded"
import guarded from "../films/guarded/film.json"
import { Hero } from "./films/hero/Hero"
import hero from "../films/hero/film.json"
import { tall, wide } from "./layout"
import { clips } from "./films/clip"
import { Durable } from "./films/durable/Durable"
import durable from "../films/durable/film.json"
import { Files } from "./films/files/Files"
import files from "../films/files/film.json"
import { Protocols } from "./films/protocols/Protocols"
import protocols from "../films/protocols/film.json"
import { Visible } from "./films/visible/Visible"
import visible from "../films/visible/film.json"
import { Tested } from "./films/tested/Tested"
import tested from "../films/tested/film.json"
import { Shipped } from "./films/shipped/Shipped"
import shipped from "../films/shipped/film.json"
import { AppHero } from "./films/app-hero/AppHero"
import appHero from "../films/app-hero/film.json"
import { AppAttended } from "./films/app-attended/AppAttended"
import appAttended from "../films/app-attended/film.json"
import { Organized } from "./films/app-organized/Organized"
import organized from "../films/app-organized/film.json"
import { Saved } from "./films/app-saved/Saved"
import saved from "../films/app-saved/film.json"
import { Previewed } from "./films/app-previewed/Previewed"
import previewed from "../films/app-previewed/film.json"
import { AppTogether } from "./films/app-together/AppTogether"
import appTogether from "../films/app-together/film.json"
import { AppReadable } from "./films/app-readable/AppReadable"
import appReadable from "../films/app-readable/film.json"
import { DURATION, FPS } from "./timing"

registerRoot(() => (
  <>
    {[wide, tall].map((l) => (
      <Composition
        key={l.id}
        id={`save-to-running-${l.id}`}
        component={() => <Film l={l} />}
        fps={FPS}
        durationInFrames={DURATION * FPS}
        width={l.output.width}
        height={l.output.height}
      />
    ))}
    {[
      { film: hero, Clip: Hero },
      { film: guarded, Clip: Guarded },
      { film: files, Clip: Files },
      { film: durable, Clip: Durable },
      { film: protocols, Clip: Protocols },
      { film: visible, Clip: Visible },
      { film: tested, Clip: Tested },
      { film: shipped, Clip: Shipped },
      { film: organized, Clip: Organized },
      { film: saved, Clip: Saved },
      { film: previewed, Clip: Previewed },
      { film: appHero, Clip: AppHero },
      { film: appTogether, Clip: AppTogether },
      { film: appAttended, Clip: AppAttended },
      { film: appReadable, Clip: AppReadable },
    ].flatMap(({ film, Clip }) =>
      clips.map((l) => (
        <Composition
          key={film.name + l.id}
          id={`${film.name}-${l.id}`}
          component={() => <Clip l={l} />}
          fps={film.fps}
          durationInFrames={Math.round(film.duration * film.fps)}
          width={l.output.width}
          height={l.output.height}
        />
      )),
    )}
  </>
))
