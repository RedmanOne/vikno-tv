/**
 * On-screen cursor driven by the remote's D-pad.
 *
 * Look and behaviour follow the BrowseHere TV browser:
 * - a blue disc with a white ring that grows while OK is held;
 * - holding an arrow accelerates the cursor smoothly up to a top speed;
 * - near a screen edge the page scrolls with the cursor, in both axes;
 * - OK presses at key-down and releases at key-up, so holding and dragging work;
 * - after 5 seconds without input the cursor hides; the first OK then only
 *   brings it back and does not click.
 */

import { KEYS } from './keys.js';
import { configRead, configWrite } from '../core/config.js';

/** Speed gained per frame for each millisecond of that frame (px). */
var ACCEL_PER_MS = 0.05;

/** Frame length the speeds are defined for; slower screens are scaled to it. */
var FRAME_MS = 1000 / 60;

/** Longest frame gap taken into account, so a stall does not make the cursor jump. */
var MAX_FRAME_GAP_MS = 100;

/** Speeds below this stop the cursor (px per frame). */
var MIN_SPEED = 0.1;

/** The cursor hides after this long without input. */
var HIDE_AFTER_MS = 5000;

/** Screen width is divided by these to get the sizes below. */
var RADIUS_DIVISOR = 132;    // disc radius
var MAX_SPEED_DIVISOR = 25;  // top speed, px per frame
var EDGE_DIVISOR = 15;       // width of the edge zone that scrolls the page

/** White ring width and how much the radius grows while OK is held (px). */
var RING_WIDTH = 4;
var PRESS_GROW = 8;

/**
 * A held arrow repeats its key-down. If none arrives for this long the key-up
 * was lost (focus moved, keyboard opened), so the cursor stops by itself.
 */
var LOST_KEYUP_MS = 2000;

/** How long the element that scrolls under the cursor is remembered. */
var SCROLL_TARGET_TTL_MS = 250;

var pointerElement = null;

/** Cursor mode is on (arrows drive the cursor). */
var isActive = false;

/** Cursor position, direction of held arrows (-1, 0, 1) and speed in px per frame. */
var posX = 960;
var posY = 540;
var dirX = 0;
var dirY = 0;
var velX = 0;
var velY = 0;

/** OK is held down on the page. */
var isPressed = false;

/** OK went down while the cursor was hidden: it only shows the cursor. */
var isWakePress = false;

var lastInputTime = 0;
var lastArrowTime = 0;
var lastTickTime = 0;
var rafId = 0;
var hideTimer = null;

var scrollTarget = null;
var scrollTargetTime = 0;

// Asking the browser for the window's size makes it lay the page out again, which is slow on a
// heavy page; the size is asked once and again only when the window says it changed.
var viewportSize = null;

function getViewport() {
  if (!viewportSize) {
    viewportSize = {
      width: window.innerWidth || document.documentElement.clientWidth || 1920,
      height: window.innerHeight || document.documentElement.clientHeight || 1080
    };
  }
  return viewportSize;
}

window.addEventListener('resize', function() { viewportSize = null; });

function isPortalPage() {
  return !!document.getElementById('tp-shell');
}

function clamp(value, min, max) {
  return value < min ? min : (value > max ? max : value);
}

/**
 * Initialize the pointer system
 */
export function initPointer() {
  createPointerElement();

  // Sites get the cursor from the start; the portal's tiles use the D-pad.
  if (!isPortalPage() && configRead('pointerMode') !== false) {
    isActive = true;
    centerPointer();
  }

  window.addEventListener('blur', stopMoving);
  document.addEventListener('visibilitychange', function() {
    if (document.hidden) stopMoving();
  });
}

function createPointerElement() {
  if (pointerElement) return;

  pointerElement = document.createElement('div');
  pointerElement.id = 'tp-pointer';
  pointerElement.className = 'tp-pointer';

  document.body.appendChild(pointerElement);
  render();
}

function centerPointer() {
  var view = getViewport();
  posX = view.width / 2;
  posY = view.height / 2;
  render();
}

/**
 * Draw the cursor at its position and size
 */
function render() {
  if (!pointerElement) return;

  var radius = Math.floor(getViewport().width / RADIUS_DIVISOR) + (isPressed ? PRESS_GROW : 0);
  var size = radius * 2 + RING_WIDTH;
  var style = pointerElement.style;

  style.width = size + 'px';
  style.height = size + 'px';
  var transform = 'translate3d(' + Math.round(posX - size / 2) + 'px,' + Math.round(posY - size / 2) + 'px,0)';
  style.webkitTransform = transform;
  style.transform = transform;
}

function isShown() {
  return Date.now() - lastInputTime <= HIDE_AFTER_MS;
}

function show() {
  if (pointerElement) pointerElement.classList.add('visible');
}

function hide() {
  if (pointerElement) pointerElement.classList.remove('visible');
}

function scheduleHide() {
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = setTimeout(function() {
    hideTimer = null;
    if (isPressed || rafId) return;
    if (isShown()) {
      scheduleHide();
    } else {
      hide();
    }
  }, HIDE_AFTER_MS + 50);
}

function noteInput() {
  lastInputTime = Date.now();
  show();
  scheduleHide();
}

function stopMoving() {
  dirX = 0;
  dirY = 0;
  velX = 0;
  velY = 0;
}

/**
 * Enable pointer mode
 */
export function enablePointer() {
  if (isActive) return;

  isActive = true;
  if (!isPortalPage()) configWrite('pointerMode', true);

  centerPointer();
  noteInput();

  console.log('TizenPortal: Pointer mode enabled');
}

/**
 * Disable pointer mode
 */
export function disablePointer() {
  if (!isActive) return;

  isActive = false;
  if (!isPortalPage()) configWrite('pointerMode', false);

  if (isPressed) releaseAtPointer(false);
  isWakePress = false;
  stopMoving();
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  if (hideTimer) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
  hide();

  console.log('TizenPortal: Pointer mode disabled');
}

/**
 * Toggle pointer mode
 */
export function togglePointer() {
  if (isActive) {
    disablePointer();
  } else {
    enablePointer();
  }
  return isActive;
}

/**
 * Check if pointer mode is active
 * @returns {boolean}
 */
export function isPointerActive() {
  return isActive;
}

/**
 * Get current pointer position
 * @returns {{x: number, y: number}}
 */
export function getPointerPosition() {
  return { x: posX, y: posY };
}

/**
 * Set pointer position directly
 * @param {number} x
 * @param {number} y
 */
export function setPointerPosition(x, y) {
  var view = getViewport();
  posX = clamp(x, 0, view.width - 1);
  posY = clamp(y, 0, view.height - 1);
  render();
}

/**
 * Move the cursor by a distance, as a touchpad does. Turns the cursor on when it is off.
 * @param {number} dx
 * @param {number} dy
 */
export function movePointerBy(dx, dy) {
  if (!isActive) enablePointer();
  noteInput();
  if (dy < 0 && posY + dy < 0) pushAtTop(-(posY + dy), TOP_PUSH_PX);
  else if (dy > 0) topPush = 0;
  setPointerPosition(posX + dx, posY + dy);
  sendMove();

  // Pushing on inside the edge zone scrolls the page, as a held arrow does
  if (!isPressed) {
    var view = getViewport();
    var edge = Math.floor(view.width / EDGE_DIVISOR);
    var scrollX = 0;
    var scrollY = 0;
    if ((posX > view.width - edge && dx > 0) || (posX < edge && dx < 0)) scrollX = dx;
    if ((posY > view.height - edge && dy > 0) || (posY < edge && dy < 0)) scrollY = dy;
    if (scrollX || scrollY) scrollUnderPointer(scrollX, scrollY);
  }
  leaveTextField();
}

/** How far outside a text field the cursor may be before the field lets go (px). */
var FIELD_LEAVE_MARGIN = 40;

function isTextField(el) {
  if (!el || !el.tagName) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
  if (el.tagName !== 'INPUT') return false;
  var type = (el.getAttribute('type') || 'text').toLowerCase();
  return ['text', 'search', 'url', 'email', 'tel', 'password', 'number'].indexOf(type) !== -1;
}

/**
 * A text field that was clicked keeps the TV's keyboard coming back on every key.
 * Once the cursor has moved away from it, the field lets go.
 * @param {boolean} [always] - let go wherever the cursor is
 */
function leaveTextField(always) {
  var field = document.activeElement;
  if (!isTextField(field) || (field.id || '').indexOf('tp-') === 0) return;
  if (!always) {
    var box = field.getBoundingClientRect();
    if (posX >= box.left - FIELD_LEAVE_MARGIN && posX <= box.right + FIELD_LEAVE_MARGIN &&
        posY >= box.top - FIELD_LEAVE_MARGIN && posY <= box.bottom + FIELD_LEAVE_MARGIN) return;
  }
  try {
    field.blur();
  } catch (err) {
    // Stays as it is
  }
}

/** Screen width is divided by this to get how far OK looks for something to press. */
var SNAP_DIVISOR = 18;
var SNAP_STEP = 12;
var SNAP_DIRECTIONS = 12;
var PRESSABLE_TAGS = { A: 1, BUTTON: 1, INPUT: 1, SELECT: 1, TEXTAREA: 1, LABEL: 1, SUMMARY: 1, VIDEO: 1, AUDIO: 1, IFRAME: 1, OBJECT: 1, EMBED: 1 };
var PRESSABLE_ROLES = { button: 1, link: 1, tab: 1, menuitem: 1, checkbox: 1, radio: 1, option: 1, 'switch': 1, slider: 1 };

/**
 * Does pressing this element do something?
 */
function isPressable(element) {
  if (!element || element === document.body || element === document.documentElement) return false;
  try {
    // The hand cursor is inherited, so one look covers the element's parents too
    if (window.getComputedStyle(element).cursor === 'pointer') return true;
  } catch (err) {
    // Goes on to the tags
  }
  for (var el = element, depth = 0; el && el !== document.body && depth < 6; el = el.parentElement, depth++) {
    if (PRESSABLE_TAGS[el.tagName] || el.isContentEditable) return true;
    if (PRESSABLE_ROLES[el.getAttribute('role')] || el.hasAttribute('onclick')) return true;
    var tab = el.getAttribute('tabindex');
    if (tab !== null && tab !== '-1') return true;
  }
  return false;
}

/**
 * OK on an empty spot: move the cursor to the nearest thing that can be pressed, if one is close
 */
function snapToPressable() {
  if (isPressable(document.elementFromPoint(posX, posY))) return;
  var view = getViewport();
  var reach = view.width / SNAP_DIVISOR;
  for (var radius = SNAP_STEP; radius <= reach; radius += SNAP_STEP) {
    for (var i = 0; i < SNAP_DIRECTIONS; i++) {
      var angle = i * 2 * Math.PI / SNAP_DIRECTIONS;
      var x = posX + Math.cos(angle) * radius;
      var y = posY + Math.sin(angle) * radius;
      if (x < 0 || y < 0 || x >= view.width || y >= view.height) continue;
      if (isPressable(document.elementFromPoint(x, y))) {
        posX = x;
        posY = y;
        return;
      }
    }
  }
}

/**
 * Click what is under the cursor, as a tap on a touchpad does
 */
export function tapAtPointer() {
  if (!isActive) enablePointer();
  noteInput();
  pressAtPointer();
  releaseAtPointer(true);
}

/**
 * Scroll what is under the cursor
 * @param {number} dy - pixels, positive scrolls down
 */
export function scrollAtPointer(dy) {
  scrollUnderPointer(0, dy);
}

/**
 * Kept for callers of the old hover highlight; the cursor no longer marks elements.
 */
export function clearHoverHighlight() {}

/**
 * Handle key down for pointer movement
 * @param {KeyboardEvent} event
 * @returns {boolean} True if handled
 */
export function handlePointerKeyDown(event) {
  if (!isActive) return false;

  switch (event.keyCode) {
    case KEYS.LEFT:
      steer(-1, null);
      return true;
    case KEYS.RIGHT:
      steer(1, null);
      return true;
    case KEYS.UP:
      steer(null, -1);
      return true;
    case KEYS.DOWN:
      steer(null, 1);
      return true;
    case KEYS.ENTER:
      if (!event.repeat) pressAtPointer();
      return true;
  }
  return false;
}

/**
 * Handle key up for pointer
 * @param {KeyboardEvent} event
 * @returns {boolean} True if handled
 */
export function handlePointerKeyUp(event) {
  if (!isActive) return false;

  switch (event.keyCode) {
    case KEYS.LEFT:
    case KEYS.RIGHT:
      dirX = 0;
      velX = 0;
      velY = 0;
      noteInput();
      return true;
    case KEYS.UP:
    case KEYS.DOWN:
      dirY = 0;
      velX = 0;
      velY = 0;
      noteInput();
      return true;
    case KEYS.ENTER:
      if (isWakePress) {
        isWakePress = false;
        noteInput();
      } else if (isPressed) {
        releaseAtPointer(true);
      }
      return true;
  }
  return false;
}

/**
 * Start or keep moving. null leaves that axis as it is.
 * @param {number|null} x
 * @param {number|null} y
 */
function steer(x, y) {
  if (x !== null) dirX = x;
  if (y !== null) dirY = y;
  lastArrowTime = Date.now();
  noteInput();

  if (!rafId) {
    lastTickTime = Date.now();
    rafId = requestAnimationFrame(tick);
  }
}

/**
 * One animation frame of cursor movement
 */
function tick() {
  rafId = 0;
  if (!isActive) return;

  var now = Date.now();
  var frames = Math.min(now - lastTickTime, MAX_FRAME_GAP_MS) / FRAME_MS;
  lastTickTime = now;

  if ((dirX || dirY) && now - lastArrowTime > LOST_KEYUP_MS) {
    stopMoving();
  }

  var view = getViewport();
  var maxSpeed = view.width / MAX_SPEED_DIVISOR;
  var gain = ACCEL_PER_MS * FRAME_MS * frames;

  velX = clamp(velX + dirX * gain, -maxSpeed, maxSpeed);
  velY = clamp(velY + dirY * gain, -maxSpeed, maxSpeed);
  if (Math.abs(velX) < MIN_SPEED) velX = 0;
  if (Math.abs(velY) < MIN_SPEED) velY = 0;

  if (!dirX && !dirY && !velX && !velY) {
    scheduleHide();
    return;
  }
  lastInputTime = now;

  var oldX = posX;
  var oldY = posY;
  posX = clamp(posX + velX * frames, 0, view.width - 1);
  posY = clamp(posY + velY * frames, 0, view.height - 1);

  // The page hears about the move too: menus open under the cursor, players show their buttons
  if (posX !== oldX || posY !== oldY) sendMove();
  if (!isPressed) {
    var edge = Math.floor(view.width / EDGE_DIVISOR);
    var scrollX = 0;
    var scrollY = 0;
    if ((posX > view.width - edge && velX > 0) || (posX < edge && velX < 0)) scrollX = velX * frames;
    if ((posY > view.height - edge && velY > 0) || (posY < edge && velY < 0)) scrollY = velY * frames;
    if (scrollX || scrollY) scrollUnderPointer(scrollX, scrollY);
  }

  if (dirY < 0 && posY <= 0) pushAtTop(frames * FRAME_MS, TOP_PUSH_MS);
  else if (dirY >= 0) topPush = 0;

  render();
  leaveTextField();
  rafId = requestAnimationFrame(tick);
}

/** Pushing the cursor against the top of a page that cannot scroll up calls this (opens the toolbar). */
var topEdgeHandler = null;
/** How long an arrow, or how far a touchpad, must push against the top before that (ms, px). */
var TOP_PUSH_MS = 350;
var TOP_PUSH_PX = 120;
var topPush = 0;

/**
 * @param {Function|null} handler
 */
export function setTopEdgeHandler(handler) {
  topEdgeHandler = handler;
}

/**
 * Is there anything above to scroll to: in the page, or in a scrolling block under the cursor?
 */
function canScrollUp() {
  if ((window.pageYOffset || document.documentElement.scrollTop || 0) > 0) return true;
  var element = document.elementFromPoint(posX, posY);
  while (element && element !== document.body && element !== document.documentElement) {
    if (canScroll(element, 0, -1)) return true;
    element = element.parentElement;
  }
  return false;
}

/**
 * The cursor is pushed against the top edge: count it, and open the toolbar when it has been enough
 * @param {number} amount - milliseconds of a held arrow, or pixels of a touchpad
 * @param {number} needed
 */
function pushAtTop(amount, needed) {
  if (!topEdgeHandler || isPressed || canScrollUp()) {
    topPush = 0;
    return;
  }
  topPush += amount;
  if (topPush < needed) return;
  topPush = 0;
  stopMoving();
  topEdgeHandler();
}

/**
 * Can this element still scroll in the wanted direction?
 */
function canScroll(element, dx, dy) {
  var style;
  try {
    style = window.getComputedStyle(element);
  } catch (err) {
    return false;
  }
  if (dy && (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
      element.scrollHeight > element.clientHeight + 1) {
    if (dy > 0 ? element.scrollTop + element.clientHeight < element.scrollHeight - 1 : element.scrollTop > 0) {
      return true;
    }
  }
  if (dx && (style.overflowX === 'auto' || style.overflowX === 'scroll') &&
      element.scrollWidth > element.clientWidth + 1) {
    if (dx > 0 ? element.scrollLeft + element.clientWidth < element.scrollWidth - 1 : element.scrollLeft > 0) {
      return true;
    }
  }
  return false;
}

/**
 * Scroll whatever is under the cursor: an inner scrolling block, else the page
 * @param {number} dx
 * @param {number} dy
 */
function scrollUnderPointer(dx, dy) {
  var now = Date.now();
  if (now - scrollTargetTime > SCROLL_TARGET_TTL_MS) {
    scrollTargetTime = now;
    scrollTarget = null;
    var element = document.elementFromPoint(posX, posY);
    while (element && element !== document.body && element !== document.documentElement) {
      if (canScroll(element, dx, dy)) {
        scrollTarget = element;
        break;
      }
      element = element.parentElement;
    }
  }

  if (scrollTarget) {
    scrollTarget.scrollLeft += dx;
    scrollTarget.scrollTop += dy;
  } else {
    window.scrollBy(dx, dy);
  }
}

/** Cursor moves are passed on no more often than this: while dragging, and while just hovering (ms). */
var DRAG_SEND_MS = 40;
var HOVER_SEND_MS = 120;
var lastMoveSent = 0;

/**
 * Ask the service for a real mouse event at the cursor. A real event reaches inside frames and
 * embedded players and counts as the person's own click; one made up here by a script does neither.
 * @param {string} type - 'mousePressed', 'mouseReleased' or 'mouseMoved'
 */
function sendMouse(type) {
  try {
    console.log('__vikno__:' + JSON.stringify({ action: 'mouse', type: type, x: Math.round(posX), y: Math.round(posY), held: isPressed, at: Date.now() }));
  } catch (err) {
    // No service to hear it
  }
}

function sendMove() {
  var now = Date.now();
  if (now - lastMoveSent < (isPressed ? DRAG_SEND_MS : HOVER_SEND_MS)) return;
  lastMoveSent = now;
  sendMouse('mouseMoved');
}

/**
 * OK went down: press the page under the cursor
 */
function pressAtPointer() {
  if (!isShown()) {
    // A hidden cursor first comes back; this press does not click.
    isWakePress = true;
    return;
  }

  isPressed = true;
  noteInput();
  snapToPressable();
  render();
  // The page learns where the cursor is before the press, as with a real mouse
  lastMoveSent = 0;
  isPressed = false;
  sendMove();
  isPressed = true;
  sendMouse('mousePressed');
}

/**
 * OK went up: release, and click what is under the cursor
 * @param {boolean} click - false cancels the press without clicking
 */
function releaseAtPointer(click) {
  isPressed = false;
  noteInput();
  render();

  if (!click) {
    // Let go off the screen, so nothing is clicked
    var x = posX;
    posX = -1;
    sendMouse('mouseReleased');
    posX = x;
    return;
  }

  // A click anywhere else takes the text field out of use
  var element = document.elementFromPoint(posX, posY);
  if (element && !isTextField(element)) leaveTextField(true);
  // Press and release in one place: the browser itself makes the click
  sendMouse('mouseReleased');
}
