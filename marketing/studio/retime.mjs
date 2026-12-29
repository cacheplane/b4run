// node retime.mjs [--wpm N] [--check]
// Times every cue of the narration from its words and the film's pace, then the
// shots, the length and the poster from the cues. --check only reports.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { spoken, words } from './pace.mjs';

const manifest = resolve(
  process.env.STUDIO_FILM || resolve(import.meta.dirname, '../film/film.json')
);
const film = JSON.parse(readFileSync(manifest, 'utf8'));
const args = process.argv.slice(2);
const check = args.includes('--check');
const wpm = args.includes('--wpm')
  ? Number(args[args.indexOf('--wpm') + 1])
  : film.wpm;
if (!(wpm >= 80 && wpm <= 260)) throw Error('Expected --wpm from 80 to 260');
const { lead, breath, comma, tail } = film.timing;
const path = resolve(dirname(manifest), film.narration);
const source = readFileSync(path, 'utf8');
const lines = source
  .trim()
  .replaceAll('\r', '')
  .split(/\n\n+/)
  .slice(1)
  .map((block) => block.replace(/^.*-->.*\n/, ''));
if (!lines.length || lines.some((line) => !words(line)))
  throw Error('Expected WebVTT narration');

const opens = new Map(film.shots.map((shot) => [shot.cue, shot]));
// Whole milliseconds, rounded up, so no line is ever faster than the pace.
const ms = (seconds) => Math.ceil(seconds * 1000 - 1e-6);
let at = ms(lead);
const cues = lines.map((text, i) => {
  if (i) {
    // A sentence split over two captions takes a short breath at a comma or colon, else none.
    const ends = lines[i - 1].match(/[.!?,:](?=["”]?$)/)?.[0];
    at += ms(opens.get(i)?.pause ?? (/[,:]/.test(ends) ? comma : ends ? breath : 0));
  }
  const start = at;
  at += ms(spoken(text, wpm));
  return { start, end: at, text };
});
const duration = Math.ceil((at / 1000 + tail) * 10) / 10;
const shots = film.shots.map((shot) => {
  if (!cues[shot.cue]) throw Error('No cue ' + shot.cue + ' for ' + shot.label);
  return { ...shot, time: shot.cue ? cues[shot.cue].start / 1000 : 0 };
});
const poster = Math.round(
  (cues[film.timing.poster].end / 1000 + 0.1) * film.fps
);

console.table(
  cues.map(({ start, end, text }) => ({
    words: words(text),
    start: start / 1000,
    end: end / 1000,
    seconds: (end - start) / 1000,
    wpm: Math.round((words(text) * 600000) / (end - start)) / 10,
    text,
  }))
);
let short = false;
for (const [i, { label, time, needs }] of shots.entries()) {
  const has = (shots[i + 1]?.time ?? duration) - time;
  const slack = has - needs;
  if (slack < 0) short = true;
  console.log(
    `${label}: ${has.toFixed(1)} s, the picture needs ${needs.toFixed(1)} s, ` +
      (slack < 0 ? `${(-slack).toFixed(1)} s SHORT` : `${slack.toFixed(1)} s spare`)
  );
}
console.log(`${duration} seconds at ${wpm} words a minute`);
if (short)
  console.log('Give a short shot a longer pause in film.json, or its picture less to do.');

const stamp = (value) => {
  const pad = (n, size = 2) => String(Math.floor(n)).padStart(size, '0');
  const s = value / 1000;
  return `${pad(s / 3600)}:${pad((s / 60) % 60)}:${pad(s % 60)}.${pad(value % 1000, 3)}`;
};
const vtt = [
  'WEBVTT',
  ...cues.map(({ start, end, text }) => `${stamp(start)} --> ${stamp(end)}\n${text}`),
].join('\n\n');
const flat = (value) =>
  JSON.stringify(value).replaceAll('":', '": ').replaceAll(',"', ', "')
    .replace(/^([{[])(.*)([}\]])$/, (_, a, b, c) => (a === '{' ? `{ ${b} }` : a + b + c));
const json =
  '{\n' +
  Object.entries({ ...film, wpm, duration, poster, shots })
    .map(([key, value]) =>
      key === 'shots'
        ? `  "shots": [\n${value.map((shot) => '    ' + flat(shot)).join(',\n')}\n  ]`
        : `  "${key}": ${value && typeof value === 'object' ? flat(value) : JSON.stringify(value)}`
    )
    .join(',\n') +
  '\n}\n';
const current =
  vtt + '\n' === source && json === readFileSync(manifest, 'utf8');
if (check) {
  if (!current) console.log('The files do not match this pace. Run retime.');
  process.exitCode = current && !short ? 0 : 1;
} else {
  writeFileSync(path, vtt + '\n');
  writeFileSync(manifest, json);
  console.log(
    current ? 'Nothing changed.' : 'Wrote the narration and the manifest. Render the film again.'
  );
  if (short) process.exitCode = 1;
}
