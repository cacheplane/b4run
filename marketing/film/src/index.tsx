import { Composition, registerRoot } from "remotion"
import { Film } from "./Film"
import { tall, wide } from "./layout"
import { DURATION, FPS } from "./timing"

registerRoot(() => (
  <>
    {[wide, tall].map((l) => (
      <Composition
        key={l.id}
        id={l.id}
        component={() => <Film l={l} />}
        fps={FPS}
        durationInFrames={DURATION * FPS}
        width={l.output.width}
        height={l.output.height}
      />
    ))}
  </>
))
