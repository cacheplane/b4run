# Writing and building B4.run blog posts

This guide is for agents and people who plan, write, build, rewrite or review a post in this folder. Read all of it before you start. It covers what the blog is for, how a post reads, how it looks, the figure kit, and the checks a post must pass. The repository's own rules are in the root `AGENTS.md`, and they apply here too.

The order of work: agree the idea (2), find the truth by running it (5), build the figures (6 to 8), write the post around them (3, 4), verify (11), open the PR (12). Rewriting an old post adds section 9. Doing several at once adds section 10.

Paths are from the repository root. Run every command from there.

## 1. What the blog is for

A post teaches one idea that a developer building agents in TypeScript can use, and shows it working.

Brian's bar for every post: a reader should find it "extremely high quality, detailed presentation, focused, and also very informative. Polished."

What that means in practice:

- One idea per post, stated in the first paragraph and kept to the end.
- Every claim is true of the version the post names. A reader can run what it describes.
- Where there is behaviour to see (a run that stops, an approval, a retry), show it with a figure the reader can operate.
- Nothing decorative. A figure, an animation or a control earns its place by explaining something.

Before you build, read the reference post and its figure folder:

- `apps/web/content/blog/2026-10-22-b4-0-15-give-each-step-a-contract.mdx`: a release post with two figures from a recorded run.
- `apps/web/app/components/blog/figures/release-0-15/`: the figures, the recording, the script that made it, and the tests.

The design behind all of this is `docs/superpowers/specs/2026-12-31-blog-layout-and-figures-design.md`.

## 2. Pick one idea

Write a brief before you write a paragraph or build a figure:

- **The idea**, in one sentence a reader could repeat to a colleague. "Sandboxes in 0.13" is a topic. "When each thread is a different job, the environment belongs to the thread" is an idea.
- **The reader**, and what they already tried.
- **The figures**, and the claim each one proves.
- **What stays out**, with the post or docs page that covers it.

The brief goes to Brian before any figure is built. Wait for his answer. If he isn't available, you can record runs and check claims in the meantime.

### Which post owns which idea

Each idea has one home. Link to it instead of explaining it again, and don't rebuild its figure. Add a row for every new post. `apps/web/app/components/blog/post-ideas.test.ts` checks that every post has a row and that no row names a post that doesn't exist.

"To be confirmed in its batch brief" marks a post that hasn't been rewritten yet. Its row says what the post is closest to today. Replace the row when Brian agrees the idea.

| Post | Its idea |
|---|---|
| `why-we-built-b4` | Keep an agent's tool in one file beside its route, and the types and the model's schema follow every change you make to it. |
| `app-router-for-ai-agents` | A route folder can start as one file. Add a tool, a plan, a skill or a subagent beside it, and the model gets it without a change to the entry file. |
| `b4-0-4-release` | Script the model's answers and your prompt, tools and state still run for real, offline, from the first day. |
| `eve-validates-the-shape` | A file layout tells you where things are, not how they behave, so judge a framework by a conversation that survives a restart and an approval that waits. |
| `b4-0-8-framework-around-the-agent` | Whether a tool is visible, whether a call may run and where it runs are three separate decisions. |
| `b4-at-the-edge` | A database connection belongs to the request that opened it, and only a second request shows you got that wrong. |
| `build-a-code-fixing-agent-you-can-read` | The model proposes a fix; code checks it in a fresh copy, and a person approves those exact bytes. (to be confirmed in its batch brief) |
| `what-is-a-software-factory` | A software factory is a system whose builders can't influence the check on their own work, with a named person accountable for what ships. (to be confirmed in its batch brief) |
| `b4-0-12-the-answer-the-user-sees` | The final answer is something the server can shape, check and end the run on before the user sees it. |
| `b4-0-13-a-sandbox-per-thread` | When each thread is a different job, its image, files and permissions belong to the thread, not the app. |
| `b4-0-14-show-your-work` | The person in the chat should see what the agent did in plain language, and still see it after a reload. |
| `how-we-built-navlog` | Let the model choose what to look up, let code compute every number, and let a person approve the filing. (to be confirmed in its batch brief) |
| `20-questions-on-ai-engineering` | The engineering around the model, not the choice of model, decides whether an agent is ready for real users. (to be confirmed in its batch brief) |
| `first-class-copilotkit` | An agent turn is one block, not one row per tool call, and CopilotKit's slots let you draw it that way. (to be confirmed in its batch brief) |
| `b4-0-15-give-each-step-a-contract` | A tool call has one status, so the live chat and the restored thread show the same step. |

The rewrites come in three batches, one PR each:

- **Releases:** 0.4, 0.8, 0.12, 0.13 and 0.14.
- **Concepts:** `why-we-built-b4`, `app-router-for-ai-agents`, `eve-validates-the-shape`, `b4-at-the-edge` and `what-is-a-software-factory`.
- **Builds:** `build-a-code-fixing-agent-you-can-read`, `how-we-built-navlog`, `first-class-copilotkit` and `20-questions-on-ai-engineering`.

## 3. How it reads

Posts are in Brian's name, so write the way he talks. He is a working engineer telling a peer what he learned.

**Sentences**

- Use contractions: "it's", "don't", "you're".
- Keep sentences short and direct, most under 20 words. Keep paragraphs to one to three sentences.
- Use "Let's" to move into the work, and do the work in the next line. "Let's look at the contract first."
- Speak to the reader as "you". Never write "obviously" or "as we all know".
- Flag opinions as opinions: "I think", "For me", "In my opinion".
- Use italics to stress a single word. Keep bold for terms, labels and the one thing a reader must do.
- Use a period where you'd reach for an em dash.
- An aside in parentheses or an exclamation mark is fine, once or twice in a post.
- Use zero to two emoji in a post, only from 💚 💙 🔥 🤔 🏖 👍 😲 😆. They color a sentence and never replace a word. Never put two together.

**Substance**

- Open with the point, in a sentence that says what the title promises. No "Introduction" heading, no "In this post", no scene, no history.
- **Never put a first-person event in Brian's mouth that didn't happen.** "I built it three ways and counted" is a claim about Brian. Opinions are fine ("I'd rather", "I like this boundary"), and so are facts he gave you. If you need a story, ask him for one.
- Never invent a customer, a quote or a measurement.
- Pair a recommendation with its cost or its limit.
- Ask Brian before you name another project, every time, even if an earlier post names it. Name one only to credit it or to compare facts, from its own documentation, with the date you checked. Never disparage a competitor's product.
- Say a thing once. If the figure shows it, the prose adds what the figure can't: why it happens, or what to do about it.
- No hype: no "blazing fast", "game-changing" or "revolutionary".
- No stagey fragments or announcements such as "Now the honest part." Don't narrate the post's structure, and don't end a section with a line that sums it up. If a line sounds like a caption for a slide, cut it.

There is no word limit. A post runs as long as its idea needs and no longer. If it keeps growing, check whether you have two ideas.

### The shape of a post

1. **The idea**, in the first paragraph.
2. **What we'll do**, in a sentence or two, with the version it covers: "This post covers **B4.run 0.15.0**." A tutorial adds `## Goals` with three to five bullets.
3. **Sections with question headings** the reader would ask ("What happens to a call when the run ends?"). The answer starts in the first line.
4. **`## What still needs care`**: the limits, the checks that stay with the reader, the upgrade steps. Short.
5. **`## Conclusion`**, which restates the idea in a few lines and links to the one or two posts to read next.
6. **An invitation**, not a call to action: "If a step ends in a way your UI can't explain, open an issue and tell me what it showed." The page adds the "Build your own agent" panel itself.

Order code by what the reader needs to believe next, not by file.

## 4. How it looks

- Name the file `YYYY-MM-DD-<slug>.mdx` in this folder. The date matches the `date` field, and the slug is the URL (`/blog/<slug>`). The loader (`apps/web/app/components/blog/post-index.ts`) reads only `.mdx` files, so this guide is never a post.
- The page (`apps/web/app/blog/[slug]/page.tsx`) gives you the header, the contents rail built from your H2s, the author card, the tags and the "Keep reading" cards. Don't rebuild any of them in a post.
- Running text is 600px wide. Code, tables, images and video get 720px. Figures are `text` (600px), `wide` (860px) or `full` (the whole article column). The widths are tokens in `apps/web/app/styles/tokens.css`.
- Figures replace screenshots. A screenshot goes stale, is hard to read at 320px and can't be operated. Keep one only when the reader needs to see the real app, give it alt text that says what it shows, and put it in `apps/web/public/blog/<file name without .mdx>/`. Add its path and pixel size to `POST_IMAGE_SIZES` in `apps/web/app/components/blog/PostImage.tsx`. `post-image.test.tsx` fails if an entry is missing, wrong or left over.
- End with something the reader can do: `next` in the frontmatter, pointing at a docs page or a runnable example.
- `@next/mdx` compiles the posts, so JSX expressions work in props: `<Figure number={1}>`.
- Labels are sentence case. The design-system test (`apps/web/app/styles/design-system.test.ts`) rejects uppercase and letter-spaced labels.
- Examples use gpt-5-family models only. The default is `gpt-5.4-mini`.

## 5. Truth: run it, record it, check it

Reading the source isn't enough. Run the feature, and show what it did.

1. **Find where the feature lives and run it**: the packages under `packages/`, the apps under `examples/`, and the docs under `apps/web/content/docs/`.
2. **Record what happened.** Write a `capture.mts` in the post's figure folder that runs the real feature and saves a `capture.json` beside it. Use a scripted model where a model is involved (`script()` and `createAgentHarness` in `@b4run/testing`). Commit the script and the recording. If the recording is large, have the script also write the part the figures show, as `endings.json` does, so readers don't download the rest.
3. **Put every value the figures show in one `scenario.ts`**, read from the recording. The figures' own words live there too. Don't retype a recorded value.
4. **Check it in `scenario.test.ts`**:
   - the scenario against the recording;
   - the source, when a figure or code block claims to be an example's code. Read the example's file and compare. If you changed the code to teach it better, say "adapted from" and run your version;
   - the post: it uses each figure once, inside a `Figure`, and quotes the scenario's strings exactly. Go through the remaining numbers and labels by hand, with the recording open.
5. **Run the post's own code and commands** as a reader would, from an empty folder, against the published packages the post names. Main is often ahead of what npm installs. Every import, key and port it needs is in the post or behind a link.

### Which version to check against

- **A post about current behaviour** replays its recording through the workspace packages in its test. When the behaviour moves, the test fails and the post gets updated.
- **A release post** describes one version for good. Record once against that published version, installed outside the repository, as `apps/web/app/components/blog/figures/release-0-15/capture.mts` does. CI checks the scenario against the committed recording and the post, and never installs the old packages.
- **The 0.4 post** shows the current starter's test, so it is checked against the current packages like a post about current behaviour.
- **A post about a version before the rename** is checked against `@b4run/*@0.8.28`, and the post says so. `@b4run/*` exists on npm only from 0.8.28; 0.4.0 to 0.8.21 were published under the project's earlier package scope. Don't write that earlier name in a post, a figure or this guide: `test/security-dependencies/brand-migration.test.ts` fails on it in any tracked file. This covers the 0.8 post.
- **The five concept posts** (`why-we-built-b4`, `app-router-for-ai-agents`, `eve-validates-the-shape`, `b4-at-the-edge` and `what-is-a-software-factory`) are posts about current behaviour.
- **A recording that needs a real server process, workerd or Docker** can't be replayed in CI. Its test checks the scenario and the post against the committed recording, so a change in behaviour won't fail it. Run its `capture.mts` again at each release, and say in the PR which posts this covers. Today that is `eve-validates-the-shape` and `b4-at-the-edge`.

Label data as illustrative where a reader could take it for a measurement.

## 6. The figure kit

Everything lives in `apps/web/app/components/blog/figures/`. The shared styles are in `figures.module.css` there.

| Piece | Use it for |
|---|---|
| `Figure` | The frame for every figure: a `number`, a required full-sentence `caption` and a `width` (`text` by default). A blank caption fails the build. |
| `SideBySide`, `SideBySidePane` | Labelled white panes, in one row from 768px and stacked below. Server components. |
| `BeforeAfter` | Two versions of one moment, in two panes. Server component. |
| `useStepper`, `StepperControls` | Start over, Back, Next and Play through a fixed sequence, such as the events of a run. Opens on the last step unless you give it an `initial` one. In `Stepper.tsx`. |
| `useRadioGroup` | A choice between cases, with one tab stop and arrow keys. Its `initial` choice is also what shows without JavaScript. In `use-radio-group.ts`. |

`figures.module.css` also has `.statusRow` (a status as a dot and a sentence, with a `data-tone`) and `.segmented` (the look of a radio group). Use these before you write new ones.

The kit grows with the posts. If your post needs a piece that isn't here, build it for that post, and move it into the kit when a second post needs it.

The post writes the frame, and your component is what goes inside it:

```mdx
<Figure
  number={1}
  width="wide"
  caption="A run can stop before a call returns, and the call still settles: when the run is cancelled, its open call becomes cancelled."
>
  <ToolStepEndings />
</Figure>
```

Keep the frame in the MDX. `post-figures.test.ts` reads figure numbers from there to catch duplicates.

### Choosing the right kind

- **"What if I did it the other way?"** A radio group over cases. One question, two to five answers.
- **"What happens when?"** A stepper over a recorded run.
- **"What changed?"** `BeforeAfter`.
- **"How do these fit together?"** A static picture. No controls.

Open every figure on the state that surprises, such as the cancelled call. It's the first thing a reader sees, and the only thing a reader without JavaScript sees.

When a figure is a picture of an interface, draw its buttons as text. A button that does nothing is a broken button.

### How a figure looks

Figures are light, so they never look like a code block. The frame is `--color-surface`, and panes are `--color-page`. The selected or surprising state is `--color-relay-tint` with `--color-relay-ink` text. Use that color for that one state. A failure is `--color-danger` on `--color-danger-tint`, so it never looks like a success, and an ordinary success is a `--color-ok` dot on the white pane. The `data-tone` values of `.statusRow` do this. All spacing uses the `--space-*` tokens, and `:hover` styles go inside `@media (hover: hover)`. The site is light-only, so there is no dark variant.

### Adding a post's own figure

1. Make a folder for the post, such as `figures/release-0-15/`, for its figures, recording, scenario and tests.
2. Write the figure as a component that reads only from the scenario. Add `"use client"` only if it needs state.
3. Register it by name in `blog-mdx-components.tsx`. Import a server figure straight from the post's folder. Export a client figure from the folder's `index.ts`, then from `lazy-figures.tsx` through `dynamic()`, so only that post loads its script. A static import of a client figure ships its script to every post.
4. Put its styles in a CSS module in the post's folder. Scripts are kept apart by post, but styles aren't: the module joins the shared blog stylesheet that `/blog` and every post load. Keep it small, and use the kit's classes first.

A figure can also open the post, above the contents rail and the text. Register it in `lead-figures.tsx` and name its key in `leadFigure`. The page renders it outside the MDX, so this component includes its own `Figure`, and you check by hand that its number isn't used again in the post.

## 7. Every figure must

- Have a full-sentence caption that states the point. Someone who reads only the captions should get the post's argument.
- Render a meaningful first state on the server.
- Work by keyboard. When a control disappears or disables itself, move focus to what comes next.
- Announce each result once. A result that takes focus sits outside any live region. A result that appears while focus stays put goes in a `role="status"` element. `StepperControls` already does this for steps, so don't add a second one.
- Honour `prefers-reduced-motion`: no autoplay, and Play goes straight to the end state.
- Stack at 320px without clipping or sideways page scroll.
- Say everything in text as well as color.
- Use `useId` for ids inside a figure. `Figure` builds its caption's id from its number, so numbers must be unique on a page.

## 8. Frontmatter and art

`post-index.ts` defines the fields. A missing required field, or an invalid `kind`, `cover` or `next`, fails the build.

- `title`, `description`, `date` and `author` (a key in `AUTHORS`) are required. The description states the idea in 50 to 155 characters. The header shows it under the title, so don't open the text by repeating it.
- `tags`: from `KNOWN_TAGS`. An unknown tag only logs a warning, so check yours.
- `kind`: `release`, `explainer` or `tutorial`. The default is `explainer`, or `release` when `type` is `release`.
- `type: release` marks a release post, adds the `releases` tag and keeps it out of the featured card. A release needs `version`.
- `next`: `{ label, href }` for the "Next step" card.
- `cover`: `records`, `stack`, `flow`, `grid`, `orbit` or `split`, from `post-covers.ts`. Set it on every post, to one the posts next to it by date don't use. `post-covers.test.ts` checks that. Without it the post gets a stable pick from its slug.
- `leadFigure`: the key of a registered lead figure.
- `image`: the picture the RSS feed carries. The default is the post's first image.
- `ogImage`: a hand-made share card. Most posts don't need one, because `apps/web/app/blog/[slug]/opengraph-image.tsx` draws one with the title, the cover and the author.
- `draft`: hides a post from the production site. A post dated in the future must be a draft, or `node scripts/check-docs.mjs` fails.
- `updated`: the day of a real correction to a published post. A rewrite doesn't get one.

## 9. Rewriting an old post

- The slug, `title` and `date` stay, because people link to them and search results show them. Don't add an `updated` date. The body can change completely, and so can the `description`.
- Reread the whole post first and test its claims against a real run. List what was wrong in the PR.
- Find the idea the post was really about. Cut the rest, or link to the post or docs page that covers it.
- Delete the screenshots your figures replace, their entries in `POST_IMAGE_SIZES` (section 4), and any component that only they used. Search first, because something else may use them.
- The diagrams in `apps/web/app/components/blog/diagrams/` move into the figure system when `how-we-built-navlog` is rewritten.
- Check who depends on the post: `git grep <slug>` across the repository. Tests, docs pages and other posts name some of them.
- Keep links from other posts true. If one points here for something you cut, change it. Check heading links too: a new heading has a new anchor.

## 10. Several posts in one go

- One batch is one PR, on the lists in section 2.
- Write all the briefs first and read them side by side. Overlap is easy to fix there and expensive to fix in finished figures.
- Add to the shared files (`blog-mdx-components.tsx`, `lazy-figures.tsx`, `lead-figures.tsx`) one post at a time, and keep each post's styles in its own folder, so parallel branches merge cleanly.
- Extend `apps/web/e2e/blog-post.spec.ts` for the batch: the figures at 320, 768 and 1440, each interaction, only the post's own figure scripts loaded, and the reading without JavaScript.
- If agents work in parallel, each gets its own worktree, its own port and its own posts. Run one production build at a time.

## 11. Verify before you say it's done

Run these, read the output, and report what you ran.

1. The tests for what you touched: `pnpm --dir apps/web exec vitest run <path>`. The path is relative to `apps/web`. Then the whole web suite: `pnpm --dir apps/web test --maxWorkers=2`.
2. `pnpm lint` and `pnpm --dir apps/web typecheck`. If typecheck can't find a workspace package's `dist/`, run `pnpm build` first. Its cache can miss a changed `capture.json`, so after a new recording run `node_modules/.bin/tsc --noEmit --incremental false` from `apps/web`.
3. `node scripts/check-docs.mjs`. It scans this folder for banned phrases, listed as `forbiddenContent` in the script, and for links to docs pages that don't exist.
4. A production build: `pnpm --filter @b4run/web build`.
5. The browser tests against that build: `pnpm --dir apps/web test:browser`. The blog's spec is `apps/web/e2e/blog-post.spec.ts`. No CI workflow runs these, so your run is the only one.
6. Page weight. Serve the build with `pnpm --dir apps/web exec next start -p 3100`, then run `node apps/web/scripts/measure-blog-weight.mjs http://localhost:3100 /blog/<slug> /blog /docs/getting-started`. Measure "before" on a build of the commit your branch started from. Report the CSS change as well as the JavaScript change for the batch, because every figure's styles add to the stylesheet all blog pages share. It's a regression if `/blog` or a docs page loads a figure's script, or if a post loads another post's.
7. Look at the post at 320, 768, 1024 and 1440 wide, and at its share card at `/blog/<slug>/opengraph-image`. Operate every control once.
8. Commit the content, then run `pnpm --dir apps/web seo:lastmod` and commit the changed manifest in the same PR. The order matters, because the script dates a route from its newest commit. The root `AGENTS.md` explains why.
9. Have someone who didn't write it review it: another agent with this guide, the post and the recording, asked to find false claims, invented events and lines Brian wouldn't write.

The browser tests never build, so a stale `.next` gives stale results. Build again after your last change.

`@b4run/web` is private, so a post needs no changeset. If you change a published package on the way, that change does.

## 12. Hand-off

The PR description has:

- The idea, the reader and the figures of each post, in two or three lines.
- For a rewrite: what was cut and what was wrong.
- The calls you made on Brian's behalf, and any open question.
- Page weight before and after, with the change in JavaScript and in CSS from `apps/web/scripts/measure-blog-weight.mjs`, and what you ran with its result.

Then:

- Captions and every prose change go to Brian as drafts, with pictures of the figures. He approves the words.
- Merging publishes. A post that isn't a draft is live as soon as the site deploys. Nothing merges without his yes.
