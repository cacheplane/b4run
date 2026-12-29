import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { film, root, video, cues, shots, duration, wpm } from './film.mjs';

const files = new Map([
  ['/', ['text/html', 'studio/index.html']],
  ['/review', ['text/html', 'studio/review.html']],
  ['/studio.js', ['text/javascript', 'studio/studio.js']],
  ['/load.js', ['text/javascript', 'studio/load.js']],
  ['/font.ttf', ['font/ttf', '../film/assets/HankenGrotesk.ttf']],
  ['/video', ['video/mp4', video]],
]);
export function serve(port) {
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const url = req.url;
    if (url === '/release') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ title: film.title, cues, shots, duration, wpm }));
      return;
    }
    const file = files.get(url);
    if (!file) {
      res.writeHead(404).end();
      return;
    }
    try {
      const data = await readFile(resolve(root, file[1]));
      res.writeHead(200, { 'Content-Type': file[0] });
      res.end(data);
    } catch {
      res.writeHead(404).end();
    }
  });
  return server.listen(port, '127.0.0.1', () =>
    console.log('Recording studio http://127.0.0.1:' + server.address().port)
  );
}
if (import.meta.main) serve(Number(process.env.PORT ?? 8741));
