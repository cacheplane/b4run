// node produce.mjs mix <voice file> <film start in seconds>
// node produce.mjs export
// node produce.mjs publish
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  film,
  frames,
  narration,
  out,
  picture,
  publish,
  duration,
  captions,
} from './film.mjs';

const ffmpeg = (...args) =>
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit' });
const mix = resolve(out, 'mix.m4a');
const narrated = (cut) => resolve(out, film.name + '-' + cut + '-voice.mp4');
const [command, voice, start] = process.argv.slice(2);
if (command === 'mix') {
  const lead = Number(start);
  if (!voice || !start || !(lead >= 0 && Number.isFinite(lead)))
    throw Error('Expected: mix <voice file> <film start in seconds>');
  // Voice only. It covers the picture exactly, whatever the take's length.
  ffmpeg(
    '-i',
    resolve(voice),
    '-filter_complex',
    `[0:a]atrim=start=${lead},asetpts=PTS-STARTPTS,apad,alimiter=limit=0.95:latency=1[voice]`,
    '-map',
    '[voice]',
    '-t',
    String(duration),
    ...['-ar', '48000', '-ac', '2', '-c:a', 'aac', '-b:a', '128k'],
    mix
  );
  console.log('Mixed', mix);
} else if (command === 'export') {
  if (!existsSync(mix)) throw Error('Run mix first');
  const probe = (path) =>
    JSON.parse(
      execFileSync('ffprobe', [
        '-v',
        'error',
        '-show_streams',
        '-of',
        'json',
        path,
      ])
    ).streams;
  const audio = probe(mix).find((s) => s.codec_type === 'audio');
  if (
    audio?.codec_name !== 'aac' ||
    !(Math.abs(audio.duration - duration) < 0.1)
  )
    throw Error('The mix does not match the picture duration. Mix again.');
  for (const cut of film.cuts) {
    const video = probe(picture(cut)).find((s) => s.codec_type === 'video');
    if (
      Number(video?.nb_frames) !== frames ||
      Math.abs(video.duration - duration) > 0.05
    )
      throw Error('Render the current picture first');
    ffmpeg(
      ...['-i', picture(cut), '-i', mix, '-map', '0:v:0', '-map', '1:a:0'],
      ...['-c', 'copy', '-movflags', '+faststart', narrated(cut)]
    );
    console.log('Exported', narrated(cut));
  }
  writeFileSync(resolve(out, film.name + '.en.vtt'), captions.vtt);
  writeFileSync(resolve(out, film.name + '.en.srt'), captions.srt);
  console.log('Exported the captions beside them');
} else if (command === 'publish') {
  for (const cut of film.cuts)
    if (!existsSync(narrated(cut))) throw Error('Run export first');
  for (const cut of film.cuts)
    copyFileSync(
      narrated(cut),
      resolve(publish, film.name + '-' + cut + '-voice.mp4')
    );
  copyFileSync(narration, resolve(publish, film.name + '.en.vtt'));
  console.log('Copied the narrated film to', publish);
} else throw Error('Expected mix, export or publish');
