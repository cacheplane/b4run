import { Composition, registerRoot } from "remotion"
import { Film } from "./Film"
import { Guarded } from "./films/guarded/Guarded"
import guarded from "../films/guarded/film.json"
import { Hero } from "./films/hero/Hero"
import hero from "../films/hero/film.json"
import { tall, wide } from "./layout"
import { clips } from "./films/clip"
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
