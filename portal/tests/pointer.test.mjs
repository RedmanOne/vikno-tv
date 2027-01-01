// Checks the cursor against the numbers taken from BrowseHere, with a fake clock and screen.
//   node tests/pointer.test.mjs
import assert from 'node:assert/strict';

let now = 1000000;
Date.now = () => now;

let frame = null;
const timers = [];
const events = [];
const scrolls = [];
const cursor = { style: {}, shown: false, classList: { add: () => { cursor.shown = true; }, remove: () => { cursor.shown = false; } } };
const target = { tagName: 'A', ownerDocument: { defaultView: null }, focus() {}, dispatchEvent(e) { events.push(e.type); } };

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.MouseEvent = class { constructor(type) { this.type = type; } };
// The cursor asks the service for real mouse events through console lines: they are collected here
const realLog = console.log;
console.log = (...args) => {
  const line = String(args[0]);
  if (line.indexOf('__vikno__:') !== 0) return realLog(...args);
  const message = JSON.parse(line.slice('__vikno__:'.length));
  if (message.action === 'mouse') events.push(message.type);
};
globalThis.requestAnimationFrame = (fn) => { frame = fn; return 1; };
globalThis.cancelAnimationFrame = () => { frame = null; };
globalThis.setTimeout = (fn, ms) => { timers.push({ fn, at: now + ms }); return timers.length; };
globalThis.clearTimeout = (id) => { if (timers[id - 1]) timers[id - 1].fn = null; };
globalThis.window = { innerWidth: 1920, innerHeight: 1080, addEventListener() {}, getComputedStyle: () => ({}), scrollBy: (x, y) => scrolls.push([x, y]) };
globalThis.document = {
  hidden: false, body: { appendChild() {} }, documentElement: {},
  getElementById: () => null, createElement: () => cursor, addEventListener() {},
  elementFromPoint: () => target,
};

const p = await import('../input/pointer.js');
const KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13 };
const down = (keyCode, repeat = false) => p.handlePointerKeyDown({ keyCode, repeat });
const up = (keyCode) => p.handlePointerKeyUp({ keyCode });

function advance(ms, stepMs = 1000 / 60) {
  const end = now + ms;
  while (now < end - 1e-6) {
    now += Math.min(stepMs, end - now);
    for (const t of timers) if (t.fn && t.at <= now) { const fn = t.fn; t.fn = null; fn(); }
    if (frame) { const fn = frame; frame = null; fn(); }
  }
}
const x = () => p.getPointerPosition().x;
const y = () => p.getPointerPosition().y;
const size = () => parseInt(cursor.style.width, 10);

p.initPointer();
assert.equal(p.isPointerActive(), true, 'cursor mode is on from the start on a site');
assert.equal(cursor.shown, false, 'cursor starts hidden');
assert.deepEqual([x(), y()], [960, 540], 'starts in the middle');

// Tap: a short press nudges the cursor a few pixels
down(KEY.RIGHT); advance(100); up(KEY.RIGHT);
const tap = x() - 960;
assert.ok(tap > 8 && tap < 25, `100 ms tap moves a little, got ${tap}`);
assert.equal(cursor.shown, true, 'an arrow shows the cursor');
assert.equal(size(), 14 * 2 + 4, 'radius is width/132 plus the ring');

// Key-up stops at once, and the next press starts again
const stopped = x(); advance(200);
assert.equal(x(), stopped, 'no drift after key-up');
down(KEY.LEFT); advance(100); up(KEY.LEFT);
assert.ok(x() < stopped - 8, 'moves again after a stop');

// Acceleration: speed grows by 0.05 px per ms each frame, up to width/25 per frame
p.setPointerPosition(0, 540);
down(KEY.RIGHT); advance(500);
const at500 = x();
assert.ok(Math.abs(at500 - 0.5 * (0.05 * 1000 / 60) * 30 * 31) < 20, `distance after 0.5 s, got ${at500}`);
up(KEY.RIGHT);
p.setPointerPosition(0, 540);
down(KEY.RIGHT); advance(1700); const b1 = x(); advance(1000 / 60); const perFrame = x() - b1; up(KEY.RIGHT);
assert.ok(Math.abs(perFrame - 1920 / 25) < 0.01 || x() === 1919, `top speed is width/25 per frame, got ${perFrame}`);

// Same on-screen speed at 30 frames per second
p.setPointerPosition(0, 540);
down(KEY.RIGHT); advance(500, 1000 / 30); up(KEY.RIGHT);
assert.ok(Math.abs(x() - at500) < 30, `30 fps covers about the same distance: ${x()} vs ${at500}`);

// Edge zone (width/15 from an edge): the page scrolls with the cursor
p.setPointerPosition(960, 540); scrolls.length = 0;
down(KEY.DOWN); advance(300); assert.equal(scrolls.length, 0, 'no scroll in the middle');
advance(700); up(KEY.DOWN);
assert.ok(scrolls.length > 0 && scrolls.every(s => s[0] === 0 && s[1] > 0), 'scrolls down near the bottom edge');
assert.ok(y() <= 1079, 'cursor stays on screen');
p.setPointerPosition(1900, 540); scrolls.length = 0;
down(KEY.RIGHT); advance(200); up(KEY.RIGHT);
assert.ok(scrolls.length > 0 && scrolls.every(s => s[0] > 0 && s[1] === 0), 'scrolls sideways near the right edge');

// OK presses on key-down, clicks on key-up, and the disc grows while held
p.setPointerPosition(500, 500); events.length = 0;
down(KEY.OK);
assert.deepEqual(events, ['mouseMoved', 'mousePressed']); assert.equal(size(), (14 + 8) * 2 + 4, 'grows while held');
down(KEY.OK, true); assert.deepEqual(events, ['mouseMoved', 'mousePressed'], 'key repeat does not press again');
down(KEY.RIGHT); advance(100); up(KEY.RIGHT);
assert.ok(events.filter(e => e === 'mouseMoved').length > 1, 'moving while held drags');
up(KEY.OK);
assert.equal(events[events.length - 1], 'mouseReleased'); assert.equal(size(), 32);

// Hides after 5 s; the first OK only brings it back
advance(4900, 100); assert.equal(cursor.shown, true, 'still shown before 5 s');
advance(400, 100); assert.equal(cursor.shown, false, 'hidden after 5 s');
events.length = 0;
down(KEY.OK); up(KEY.OK);
assert.deepEqual(events, [], 'wake-up press does not click'); assert.equal(cursor.shown, true);
down(KEY.OK); up(KEY.OK);
assert.deepEqual(events, ['mouseMoved', 'mousePressed', 'mouseReleased'], 'next press clicks');

// A lost key-up does not let the cursor run away
p.setPointerPosition(960, 540);
down(KEY.UP); advance(2500); const lost = y(); advance(500);
assert.equal(y(), lost, 'stops by itself when key repeats stop arriving');

// Green button: off and on
assert.equal(p.togglePointer(), false); assert.equal(down(KEY.LEFT), false, 'arrows are free when the cursor is off');
assert.equal(p.togglePointer(), true); assert.equal(cursor.shown, true);

console.log('pointer: all checks passed');
