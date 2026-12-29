import { load } from './load.js';
const $ = (id) => document.getElementById(id);
const film = $('film');
const { cues: lines } = await load(film).catch((error) => {
  $('status').textContent = error.message;
  throw error;
});
const cues = lines.map(({ start, text }, index) => [index ? start : 0, text]);
$('bar').max = film.duration;
document.querySelector('footer').inert = false;
const stamp = (t) =>
  Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
const paragraphs = cues.map(([, words]) => {
  const p = document.createElement('p');
  p.textContent = words;
  $('script').append(p);
  return p;
});
let stream,
  context,
  meter,
  recorders = [],
  timer,
  count = 0,
  active = false;
let stops = [],
  currentCue = -1,
  animationFrame;
function measureScript() {
  // Use the actual line breaks after font loading, resizing or changing size.
  const origin = $('script').getBoundingClientRect().top;
  const lineHeight = parseFloat(getComputedStyle($('script')).lineHeight);
  stops = paragraphs.map((p, i) => {
    const rect = p.getBoundingClientRect();
    const first = rect.top - origin + lineHeight / 2;
    const last =
      rect.bottom -
      origin -
      parseFloat(getComputedStyle(p).paddingBottom) -
      lineHeight / 2;
    return { first, last, end: cues[i + 1]?.[0] ?? $('bar').max };
  });
  refresh();
}
function refresh() {
  cancelAnimationFrame(animationFrame);
  const t = film.currentTime;
  const i = cues.findLastIndex(([time]) => time <= t);
  $('clock').textContent = stamp(t) + ' / ' + stamp($('bar').max);
  $('bar').value = t;
  if (i !== currentCue) {
    currentCue = i;
    paragraphs.forEach((p, index) => {
      if (index === i) p.setAttribute('aria-current', 'true');
      else p.removeAttribute('aria-current');
      p.classList.toggle('past', index < i);
    });
  }
  const { first, last, end } = stops[i];
  const start = cues[i][0];
  // Cross each cue's first line at its exact timestamp. Keep the last
  // line of the closing read at the marker through the end of the film.
  const target = stops[i + 1]?.first ?? last;
  const progress = Math.min(1, (t - start) / (end - start));
  // Match scroll speed on either side of a paragraph break.
  const slope = (j) => {
    const stop = stops[j];
    return (
      ((stops[j + 1]?.first ?? stop.last) - stop.first) /
      (stop.end - cues[j][0])
    );
  };
  const blend = (a, b) => (a && b ? (2 * a * b) / (a + b) : 0);
  const speed = slope(i);
  const enter = i ? blend(slope(i - 1), speed) : speed;
  const exit = stops[i + 1] ? blend(speed, slope(i + 1)) : 0;
  const u = progress;
  const offset =
    first +
    (target - first) * u +
    (end - start) *
      u *
      (1 - u) *
      ((1 - u) * (enter - speed) - u * (exit - speed));
  $('script').style.transform = 'translate3d(0,' + -offset + 'px,0)';
  if (active) animationFrame = requestAnimationFrame(refresh);
}
let size = 10;
function resizeScript(delta) {
  size = Math.min(15, Math.max(7, size + delta));
  $('prompter').style.setProperty('--size', size / 10);
  $('smaller').disabled = size === 7;
  $('larger').disabled = size === 15;
  measureScript();
}
$('smaller').onclick = () => resizeScript(-1);
$('larger').onclick = () => resizeScript(1);
new ResizeObserver(measureScript).observe($('script'));
document.fonts.ready.then(measureScript);
film.addEventListener('seeked', refresh);
measureScript();
const mic = $('mic');
const devices = navigator.mediaDevices;
async function listMics() {
  const inputs = (await devices.enumerateDevices()).filter(
    (d) => d.kind === 'audioinput' && d.deviceId
  );
  const selected = mic.value;
  mic.replaceChildren(new Option('Default microphone', ''));
  for (const input of inputs) {
    if (input.deviceId !== 'default')
      mic.add(new Option(input.label || 'Mic ' + mic.length, input.deviceId));
  }
  if (inputs.some((d) => d.deviceId === selected)) mic.value = selected;
}
devices?.addEventListener('devicechange', listMics);
if (devices) listMics();
function lock(busy) {
  mic.disabled =
    $('check').disabled =
    $('preview').disabled =
    $('record').disabled =
      busy;
}
let levelFrame;
function releaseMic() {
  cancelAnimationFrame(levelFrame);
  stream?.getTracks().forEach((track) => track.stop());
  context?.close();
  stream = context = meter = null;
  $('level').value = 0;
  $('check').textContent = 'Check mic';
}
async function openMic() {
  releaseMic();
  stream = await devices.getUserMedia({
    audio: {
      ...(mic.value ? { deviceId: { exact: mic.value } } : {}),
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });
  stream.getAudioTracks()[0].onended = () => finish('Mic disconnected');
  context = new AudioContext();
  meter = context.createAnalyser();
  context.createMediaStreamSource(stream).connect(meter);
  const samples = new Float32Array(meter.fftSize);
  function measure() {
    meter.getFloatTimeDomainData(samples);
    let peak = 0;
    for (const s of samples) peak = Math.max(peak, Math.abs(s));
    $('level').value = Math.max(peak, $('level').value * 0.91);
    levelFrame = requestAnimationFrame(measure);
  }
  measure();
  $('check').textContent = 'Mic off';
  await listMics();
}
async function checkMic() {
  lock(true);
  $('status').textContent = '';
  try {
    await openMic();
  } catch (error) {
    finish(error.message);
  } finally {
    lock(false);
  }
}
$('check').onclick = () => (stream ? releaseMic() : checkMic());
mic.onchange = () => {
  if (stream) checkMic();
};
function finish(message = '') {
  active = false;
  clearTimeout(timer);
  film.pause();
  refresh();
  for (const recorder of recorders)
    if (recorder.state !== 'inactive') recorder.stop();
  recorders = [];
  releaseMic();
  $('status').textContent = message;
  lock(false);
  $('stop').disabled = true;
}
function capture(source, row, name) {
  const recorder = new MediaRecorder(
    source,
    name === 'Film'
      ? { videoBitsPerSecond: 12000000 }
      : { audioBitsPerSecond: 192000 }
  );
  const chunks = [];
  recorder.ondataavailable = (e) => chunks.push(e.data);
  recorder.onstop = () => {
    const blob = new Blob(chunks, { type: recorder.mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download =
      row.id + '-' + name + (blob.type.includes('mp4') ? '.mp4' : '.webm');
    link.textContent = 'Save ' + name;
    row.append(link);
    const player = document.createElement(name === 'Film' ? 'video' : 'audio');
    player.src = url;
    player.controls = true;
    row.append(player);
  };
  recorder.start();
  recorders.push(recorder);
}
async function start(record) {
  film.muted = record;
  lock(true);
  film.currentTime = 0;
  try {
    if (record && !stream) await openMic();
    if (!record) releaseMic();
    active = true;
    refresh();
    $('stop').disabled = false;
    let row, started;
    if (record) {
      row = document.createElement('section');
      row.id = 'take-' + ++count;
      row.textContent = 'Take ' + count;
      $('takes').prepend(row);
      capture(stream, row, 'Voice');
      started = performance.now();
    }
    let remaining = 3;
    const countdown = () => (record ? '● REC ' : '') + remaining;
    $('status').textContent = countdown();
    timer = setInterval(async () => {
      if (--remaining) {
        $('status').textContent = countdown();
        return;
      }
      clearInterval(timer);
      try {
        $('status').textContent = record ? '● REC' : '';
        if (record && film.captureStream && location.protocol !== 'file:') {
          // Chrome ends tracks attached to the movie's own stream at EOF.
          // Keep the mic on an independent stream so it survives the last frame.
          const [video] = film.captureStream().getVideoTracks();
          if (video) {
            capture(
              new MediaStream([video, stream.getAudioTracks()[0]]),
              row,
              'Film'
            );
          }
        }
        await film.play();
        if (record && active) {
          const lead = (performance.now() - started) / 1000 - film.currentTime;
          row.append(' · Film starts at ' + lead.toFixed(3) + 's');
        }
      } catch (error) {
        finish(error.message);
      }
    }, 1000);
  } catch (error) {
    finish(error.message);
  }
}
$('record').onclick = () => start(true);
$('preview').onclick = () => start(false);
$('stop').onclick = () => finish();
film.onended = () => {
  if (!recorders.length) return finish();
  // Leave the last line visible and capture the end of the read.
  active = false;
  refresh();
  $('status').textContent = '● REC +3s';
  timer = setTimeout(() => finish(), 3000);
};
window.addEventListener('pagehide', () => finish());
film.onerror = () => finish('Could not load video');
