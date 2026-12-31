/**
 * Text input from a phone.
 * The service gives a QR code; the phone opens the page behind it and sends
 * text. The text goes into the field that has focus, or opens as a search or
 * an address when no field has it.
 */

import { resolveUrlOrSearch } from '../core/utils.js';
import { sendToService } from './history.js';
import { movePointerBy, tapAtPointer, scrollAtPointer } from '../input/pointer.js';

/** Side of the drawn code on a 1920-wide screen, in pixels. */
var CODE_SIZE = 520;
/** Light border the code needs to be readable, in squares. */
var QUIET_SQUARES = 4;

var overlay = null;
var isOpen = false;
var sawKeyDown = false;   // a key went down while the code was showing

/** A phone touchpad is small: the cursor travels this many times further than the finger. */
var MOVE_SCALE = 3.2;
var SCROLL_SCALE = 4;
var KEY_ENTER = 13;

function toast(text) {
  if (window.TizenPortal && window.TizenPortal.showToast) window.TizenPortal.showToast(text);
}

function drawCode(canvas, rows) {
  var squares = rows.length + QUIET_SQUARES * 2;
  var step = Math.floor(CODE_SIZE / squares);
  canvas.width = canvas.height = step * squares;
  var ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  for (var row = 0; row < rows.length; row++) {
    for (var col = 0; col < rows[row].length; col++) {
      if (rows[row].charAt(col) === '1') {
        ctx.fillRect((col + QUIET_SQUARES) * step, (row + QUIET_SQUARES) * step, step, step);
      }
    }
  }
}

function build() {
  if (overlay) return;
  overlay = document.createElement('div');
  overlay.id = 'tp-phone';
  overlay.style.cssText = 'display:none;position:fixed;left:0;top:0;right:0;bottom:0;z-index:2147483646;' +
    'background:rgba(10,13,20,0.94);color:#fff;text-align:center;font-family:sans-serif;';

  var title = document.createElement('div');
  title.style.cssText = 'margin-top:70px;font-size:44px;';
  title.textContent = 'Наведіть камеру телефона на код';
  overlay.appendChild(title);

  var canvas = document.createElement('canvas');
  canvas.id = 'tp-phone-code';
  canvas.style.cssText = 'display:block;margin:40px auto 30px;border-radius:12px;';
  overlay.appendChild(canvas);

  var address = document.createElement('div');
  address.id = 'tp-phone-address';
  address.style.cssText = 'font-size:28px;color:rgba(255,255,255,0.75);';
  overlay.appendChild(address);

  var hint = document.createElement('div');
  hint.style.cssText = 'margin-top:26px;font-size:26px;color:rgba(255,255,255,0.6);';
  hint.textContent = 'Телефон і телевізор мають бути в одній мережі Wi-Fi. Будь-яка кнопка пульта закриває це вікно.';
  overlay.appendChild(hint);

  document.body.appendChild(overlay);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
}

function close() {
  isOpen = false;
  if (overlay) overlay.style.display = 'none';
}

function onKey(event) {
  if (!isOpen) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  // The OK that opened the code is still held when it appears: its release must not close it.
  // A key pressed after that closes on its release, so the press does nothing else on the page.
  if (event.type === 'keydown') sawKeyDown = true;
  else if (sawKeyDown) close();
}

/**
 * The service answers a 'phone' request by calling this
 */
window.__viknoPhone = function(info) {
  if (!info || !info.rows) {
    toast((info && info.error) || 'Не вдалося показати код');
    return;
  }
  build();
  drawCode(document.getElementById('tp-phone-code'), info.rows);
  document.getElementById('tp-phone-address').textContent = info.url;
  overlay.style.display = 'block';
  sawKeyDown = false;
  isOpen = true;
};

function isTextField(el) {
  if (!el || el.readOnly || el.disabled) return false;
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName !== 'INPUT') return false;
  var type = (el.getAttribute('type') || 'text').toLowerCase();
  return ['text', 'search', 'url', 'email', 'tel', 'password', 'number'].indexOf(type) !== -1;
}

/**
 * Put text into a field the way typing would, so the site's own scripts notice it
 */
function typeInto(el, text) {
  var proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  var setter = Object.getOwnPropertyDescriptor(proto, 'value');
  if (setter && setter.set) setter.set.call(el, text);
  else el.value = text;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function pressEnter(el) {
  var names = ['keydown', 'keypress', 'keyup'];
  var prevented = false;
  for (var i = 0; i < names.length; i++) {
    var event = new KeyboardEvent(names[i], { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'keyCode', { get: function() { return KEY_ENTER; } });
    Object.defineProperty(event, 'which', { get: function() { return KEY_ENTER; } });
    el.dispatchEvent(event);
    prevented = prevented || event.defaultPrevented;
  }
  // A made-up key press does not send a form by itself
  if (prevented || !el.form) return;
  var button = el.form.querySelector('[type=submit], button:not([type])');
  if (button) button.click();
  else el.form.submit();
}

/**
 * The service calls this with the text the phone sent
 * @param {string} text
 * @param {string} mode - 'type': only mirror the text into the field that has focus;
 *                        'send': the text is final - the field gets Enter, or the text opens as a search or an address
 * @returns {string} 'field', 'search', or 'none' when nothing was done
 */
window.__viknoPhoneText = function(text, mode) {
  close();
  var el = document.activeElement;

  // The browser's own address field counts as no field: its text opens straight away
  if (el && el.id !== 'tp-addressbar-url') {
    if (isTextField(el)) {
      typeInto(el, text);
      if (mode === 'send') pressEnter(el);
      return 'field';
    }
    if (el.isContentEditable) {
      el.focus();
      document.execCommand('selectAll', false, null);
      document.execCommand('insertText', false, text);
      if (mode === 'send') pressEnter(el);
      return 'field';
    }
  }
  if (mode !== 'send') return 'none';

  var url = resolveUrlOrSearch(text);
  if (!url) return 'none';
  toast('Завантаження...');
  // Straight to the page: nothing of the home screen's card relay is needed here
  if (window.TizenPortal && window.TizenPortal.isPortalPage && window.TizenPortal.navigateUrl) window.TizenPortal.navigateUrl(url);
  else window.location.href = url;
  return 'search';
};

/**
 * The service calls this for the phone's touchpad
 * @param {string} command - 'move', 'tap' or 'scroll'
 * @param {number} a
 * @param {number} b
 */
window.__viknoRemote = function(command, a, b) {
  if (isOpen) close();
  if (command === 'move') movePointerBy(a * MOVE_SCALE, b * MOVE_SCALE);
  else if (command === 'tap') tapAtPointer();
  else if (command === 'scroll') scrollAtPointer(b * SCROLL_SCALE);
};

/**
 * Ask the service for the code; it is shown when the answer comes
 */
export function showPhoneCode() {
  sendToService('phone', {});
}
