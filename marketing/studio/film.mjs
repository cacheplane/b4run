// The film being worked on: marketing/film unless STUDIO_FILM names another manifest.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { words } from './pace.mjs';

export const root = import.meta.dirname;
const manifest = resolve(
  process.env.STUDIO_FILM || resolve(root, '../film/film.json')
);
const at = (path) => resolve(dirname(manifest), path);
export const film = JSON.parse(readFileSync(manifest, 'utf8'));
const { name, fps, duration: length, poster, cuts } = film;
if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name)) throw Error('Invalid name');
export const duration = length;
export const frames = Math.round(duration * fps);
if (!(fps > 0 && Number.isInteger(poster) && poster >= 0 && poster < frames))
  throw Error('Invalid poster or duration');
export const video = at(film.video);
export const publish = at(film.publish);
export const narration = at(film.narration);
/** The silent picture of one cut, as the renderer leaves it. */
export const picture = (cut) => resolve(publish, name + '-' + cut + '.mp4');
export const out = resolve(root, 'out', name);
mkdirSync(out, { recursive: true });
export const { shots } = film;
if (
  !cuts?.length ||
  shots[0]?.time !== 0 ||
  shots.some(
    ({ time }, i) => !(time < duration && time > (shots[i - 1]?.time ?? -1))
  )
)
  throw Error('Check the cuts and the shot order');
const vtt = readFileSync(narration, 'utf8').trim().replaceAll('\r', '');
const [header, ...blocks] = vtt.split(/\n\n+/);
if (header !== 'WEBVTT' || !blocks.length)
  throw Error('Expected WebVTT narration');
function seconds(time) {
  if (!/^\d{2}:\d{2}:\d{2}\.\d{3}$/.test(time))
    throw Error('Expected HH:MM:SS.mmm');
  const [h, m, s] = time.split(':').map(Number);
  if (m >= 60 || s >= 60) throw Error('Invalid timestamp: ' + time);
  return h * 3600 + m * 60 + s;
}
let previous = 0;
export const cues = blocks.map((block) => {
  const [times, ...lines] = block.split('\n');
  const [start, end] = times.split(' --> ').map(seconds);
  if (!(start >= previous && end > start && end <= duration && lines.length))
    throw Error('Invalid cue: ' + block);
  previous = end;
  const text = lines.join(' ');
  return { start, end, text, words: words(text) };
});
/** The pace the film is timed for. A film without one paces its own cues. */
export const wpm =
  film.wpm ??
  Math.round(
    (60 * cues.reduce((sum, cue) => sum + cue.words, 0)) /
      cues.reduce((sum, cue) => sum + cue.end - cue.start, 0)
  );
export const captions = {
  vtt: vtt + '\n',
  srt:
    blocks
      .map(
        (block, i) =>
          i +
          1 +
          '\n' +
          block.replace(/^.*$/m, (line) => line.replaceAll('.', ','))
      )
      .join('\n\n') + '\n',
};
