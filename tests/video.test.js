// Checks video finding and the playback relay against a small local "site".
//   node tests/video.test.js
const assert = require('assert');
const http = require('http');
const EventEmitter = require('events');
const service = '../shell/service-nextgen/service/';
const express = require(service + 'node_modules/express');
const fetch = require(service + 'node_modules/node-fetch');
const video = require(service + 'utils/video.js');

const MASTER = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\nlow/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720\nhigh/index.m3u8?t=1\n';
const MEDIA = '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n' + '#EXTINF:6.0,\nseg.ts\n'.repeat(100) + '#EXT-X-ENDLIST\n';
const AD = '#EXTM3U\n#EXTINF:4.0,\nad.ts\n#EXT-X-ENDLIST\n';
const seenReferers = [];

const site = http.createServer((req, res) => {
  seenReferers.push(req.url + ' <- ' + (req.headers.referer || '-'));
  const path = req.url.split('?')[0];
  if (path === '/v/master.m3u8') return res.end(MASTER);
  if (path === '/v/high/index.m3u8' || path === '/v/low/index.m3u8') { res.setHeader('Content-Type', 'application/vnd.apple.mpegurl'); return res.end(MEDIA); }
  if (path === '/ads/spot.m3u8') return res.end(AD);
  if (path === '/v/high/seg.ts') { res.setHeader('Content-Type', 'video/mp2t'); return res.end(Buffer.alloc(1000, 7)); }
  res.statusCode = 404; res.end();
});

function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

(async () => {
  // URL rules
  assert.equal(video.typeFromUrl('https://a/b/c.m3u8?x=1'), 'hls');
  assert.equal(video.typeFromUrl('https://a/b/c.mpd'), 'dash');
  assert.equal(video.typeFromUrl('https://a/b/c.MP4#t=1'), 'file');
  assert.equal(video.typeFromUrl('https://a/b/seg-1.ts'), null);
  assert.equal(video.typeFromUrl('https://a/b/chunk.m4s'), null);
  assert.equal(video.typeFromUrl('https://a/mp4/page.html'), null);
  assert.deepEqual(video.readHls('not a playlist'), null);
  assert.equal(video.readHls('#EXTM3U\n#EXTINF:5,\na.aac\n#EXT-X-ENDLIST'), null, 'sound-only playlist is not video');
  assert.equal(video.readDash('<MPD mediaPresentationDuration="PT1H2M3.5S"><AdaptationSet mimeType="video/mp4"><Representation width="1920" height="1080"/></AdaptationSet></MPD>').seconds, 3723.5);

  await new Promise(r => site.listen(0, '127.0.0.1', r));
  // 127.0.0.1 is the app's own address and is skipped, so the test site goes by "localhost".
  const base = 'http://localhost:' + site.address().port;

  const client = new EventEmitter();
  const pushed = [];
  client.Runtime = { evaluate(o, cb) {
    if (o.expression === 'document.title') return cb(null, { result: { value: 'Фільм' } });
    const m = /__viknoVideos\((.*)\)$/.exec(o.expression); if (m) pushed.push(JSON.parse(m[1])); cb && cb(null, {});
  } };
  video.attach(client);

  const page = 'https://site.test/watch/1';
  client.emit('Page.frameNavigated', { frame: { id: '1', url: page } });
  const req = (id, url) => client.emit('Network.requestWillBeSent', { requestId: id, request: { url, headers: { Referer: page, Range: 'bytes=0-', 'User-Agent': 'TV' } } });
  req('1', base + '/v/master.m3u8');
  req('2', base + '/v/master.m3u8');                 // same again
  req('3', base + '/ads/spot.m3u8');                 // 4-second ad
  req('4', base + '/v/high/seg.ts');                 // a piece, not a video
  req('5', 'https://cdn.test/film.mp4'); client.emit('Network.responseReceived', { requestId: '5', response: { url: 'https://cdn.test/film.mp4', mimeType: 'video/mp4', headers: { 'Content-Range': 'bytes 0-999/734003200' } } });
  req('6', 'https://cdn.test/tiny.mp4'); client.emit('Network.responseReceived', { requestId: '6', response: { url: 'https://cdn.test/tiny.mp4', mimeType: 'video/mp4', headers: { 'Content-Length': '90000' } } });
  req('7', 'https://cdn.test/stream?id=9'); client.emit('Network.responseReceived', { requestId: '7', response: { url: 'https://cdn.test/stream?id=9', mimeType: 'image/png', headers: {} } });
  await wait(600);
  client.emit('Page.loadEventFired', {});
  await wait(50);

  const list = pushed[pushed.length - 1];
  assert.deepEqual(list.map(v => v.label), ['720p · M3U8', 'MP4'], 'only the real videos, biggest picture first');
  assert.equal(list[0].seconds, 600);
  assert.equal(list[0].title, 'Фільм');
  assert.ok(seenReferers.some(l => l.indexOf('/v/master.m3u8 <- ' + page) === 0), 'the check re-sends the site\'s Referer');

  // Relay: the player gets the playlist with every address pointed back at the relay
  const app = express();
  app.all('*', (q, s) => q.url.indexOf('/relay?') === 0 ? video.relay(q, s) : s.status(404).end());
  const relayServer = app.listen(0, '127.0.0.1');
  await wait(50);
  const relayBase = 'http://127.0.0.1:' + relayServer.address().port;
  const info = video.info(list[0].id);
  assert.equal(info.direct, base + '/v/master.m3u8');
  const master = await (await fetch(relayBase + info.relayed)).text();
  const variant = master.split('\n').filter(l => l.indexOf('/relay?') === 0).pop();
  assert.ok(decodeURIComponent(variant).indexOf(base + '/v/high/index.m3u8?t=1') !== -1, 'variant goes through the relay');
  const media = await (await fetch(relayBase + variant)).text();
  assert.ok(media.indexOf('URI="/relay?id=' + info.id + '&u=' + encodeURIComponent(base + '/v/high/key.bin') + '"') !== -1, 'key address is relayed');
  const segLine = media.split('\n').find(l => l.indexOf('seg.ts') !== -1);
  seenReferers.length = 0;
  const seg = await fetch(relayBase + segLine, { headers: { Range: 'bytes=0-9' } });
  assert.equal((await seg.buffer()).length, 1000);
  assert.equal(seg.headers.get('content-type'), 'video/mp2t');
  assert.ok(seenReferers[0].indexOf('/v/high/seg.ts <- ' + page) === 0, 'pieces are fetched with the site\'s Referer');
  assert.equal((await fetch(relayBase + '/relay?id=999')).status, 404);

  // A new page starts with an empty list; skipped sites are not watched
  client.emit('Page.frameNavigated', { frame: { id: '1', url: 'https://www.youtube.com/watch?v=1' } });
  req('8', base + '/v/master.m3u8'); await wait(300);
  assert.deepEqual(video.publicList(), []);

  console.log('video: all checks passed');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });

// Subtitles: SubRip becomes WebVTT, the language is read from the address
assert.equal(video.toVtt('1\r\n00:00:01,500 --> 00:00:02,000\r\nHi\r\n'), 'WEBVTT\n\n1\n00:00:01.500 --> 00:00:02.000\nHi\n');
assert.equal(video.toVtt('WEBVTT\n\n00:01.000 --> 00:02.000\nHi'), 'WEBVTT\n\n00:01.000 --> 00:02.000\nHi');
assert.equal(video.languageFromUrl('https://a.example/subs/film.uk.vtt?x=1'), 'Українська');
assert.equal(video.languageFromUrl('https://a.example/subs/eng/film.srt'), 'English');
assert.equal(video.languageFromUrl('https://a.example/subs/film.vtt'), '');
console.log('subtitles: all checks passed');

// A playlist with several qualities is cut down to one: the best up to 1080p, sound tracks kept
{
  const master = ['#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="uk",URI="audio/uk.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,AUDIO="a"', 'v/360.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=9000000,RESOLUTION=3840x2160,AUDIO="a"', 'v/2160.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,AUDIO="a"', 'v/1080.m3u8',
    '#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=100,URI="v/i.m3u8"'].join('\n');
  assert.equal(video.pinMaster(master, 'https://a.example/film/master.m3u8'), ['#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="uk",URI="https://a.example/film/audio/uk.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,AUDIO="a"', 'https://a.example/film/v/1080.m3u8'].join('\n'));
  assert.equal(video.readHls(master).height, 1080);
  assert.equal(video.pinMaster('#EXTM3U\n#EXTINF:5,\na.ts', 'https://a.example/x.m3u8'), null);
  console.log('one quality: all checks passed');
}
