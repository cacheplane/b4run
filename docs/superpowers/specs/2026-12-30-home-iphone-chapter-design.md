# Home page iPhone chapter design

Owner-approved from a browser mockup on 2026-12-30
(`.superpowers/brainstorm/5016-1798609232/content/iphone-chapter-mockup.html`).

## Intent

The iPhone app had one small card on the home page ("Everywhere"). It gets a
chapter of its own, so a visitor sees what the phone does, feature by feature,
with the real app in motion.

## Approaches considered

- **A. An iPhone chapter (chosen).** A band of its own after the Mac capability
  cards, one section per feature.
- B. Phone in the hero, plus one compact three-screen section. More prominent,
  less room to explain.
- C. Mac and phone paired inside each existing capability card. Busier cards,
  and the phone never gets its own moment.

## The chapter

- **Where:** on `/`, after the capability cards and before "Bring the agents
  you use". The "Everywhere" card is removed; the chapter replaces it.
- **Heading:** "Follow your agents from your iPhone." Lead: "Your agents keep
  working on your Mac. The iPhone app shows you what they are doing, and sends
  your answers back." Then "On the App Store, for iOS 26 or later." (words only
  until `APP_STORE_URL` is set).
- **Four sections**, each a tinted card with copy on one side and the phone on
  the other, alternating:
  1. **Follow every thread.** The thread list, with Need you, Working and
     Finished.
  2. **Answer what's waiting.** A command request answered on the phone.
  3. **Read the work.** A step opened to its input and output, then the answer.
  4. **Know when you're needed.** A notification and the Threads widget.
- **Media:** each section plays a short silent video of the real iPhone app,
  recorded from the iOS Simulator against the local sample setup (no real
  account). The poster is a real frame. A section whose video does not exist
  falls back to its screenshot; a section with neither shows copy only.
- **Sizes and layout** follow the home page as it is: the same container,
  section spacing, card radius and padding, heading and body sizes as the
  existing capability cards. The phone is shown without a drawn device, in a
  hairline rounded frame, about 300 px wide on desktop and 240 px on phones.

## Constraints

- Copy states only what the app is seen to do in the recordings. Section 4 is
  written after its capture; if notifications or the widget cannot be shown
  honestly, the section is cut to what can.
- Videos: silent, muted, inline, looped, at most about 600 kB each, played only
  while in view, with the page's existing pause control and reduced-motion
  behaviour; no layout shift.
- Clip files: `apps/web/public/media/app/iphone-clip-<id>.{mp4,png}` with ids
  `follow`, `answer`, `read`, `notified`, 600x1304.
- Review before any PR.

## Addendum: three chapters and the iPhone frame (owner decisions, 2026-12-30)

- **Hero on phones:** below 48rem the hero shows the iPhone app instead of the
  Mac window.
- **Section 4** covers notifications only; the widget was not seen working.
- **iPhone frame:** the screen was hard to tell from the card. Options shown:
  hairline (as built), device bezel, ink stage, lime stage, darker inset. Chosen:
  a device bezel that looks like a current iPhone (thin dark band around the
  screen inside a metal edge, corners concentric with the screen, side buttons),
  not a generic outline. Drawn in CSS around the real recording; nothing is
  drawn over the screen. Used wherever the site shows the iPhone app.
- **Three chapters under the hero**, each with a heading and lead, in this
  order:
  1. **Agent folders sync to LangSmith:** the existing Synced, Versioned and
     Previewed cards and the narrated film.
  2. **The iPhone app:** the four sections above.
  3. **The Mac app (new):** three sections, each a silent recording of the real
     Mac app: all your agents in one window, answering a request, reading a
     turn's steps. Ends with a link to `/app` for the rest. Files:
     `apps/web/public/media/app/mac-clip-<id>.{mp4,png}`, ids `together`,
     `attended`, `readable`, 16:10. A section falls back to its Mac screenshot
     (`shot-<id>.png`); the Attended section falls back to the existing
     clickable approval demo.
