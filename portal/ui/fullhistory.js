/**
 * The whole history, by day, over the home screen.
 * Up/Down choose a page, OK opens it, Right then OK removes it, Back closes.
 */

var KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13, BACK: 10009, ESC: 27 };

/** Rows drawn above and below the chosen one; the rest wait until scrolled to. */
var ROWS_AROUND = 12;
var DAY_MS = 24 * 60 * 60 * 1000;

var overlay = null;
var listEl = null;
var items = [];
var selected = 0;
var onDelete = false;   // the "remove" mark of the chosen row is active
var isOpen = false;
var closedAt = 0;
var api = null;         // { getJson, hostOf, open, onClose }

function dayName(time) {
  var start = new Date();
  start.setHours(0, 0, 0, 0);
  if (time >= start.getTime()) return 'Сьогодні';
  if (time >= start.getTime() - DAY_MS) return 'Учора';
  var d = new Date(time);
  return (d.getDate() < 10 ? '0' : '') + d.getDate() + '.' + (d.getMonth() < 9 ? '0' : '') + (d.getMonth() + 1) + '.' + d.getFullYear();
}

function build() {
  if (overlay) return;
  overlay = document.createElement('div');
  overlay.id = 'tp-fullhistory';

  var title = document.createElement('h2');
  title.textContent = 'Історія';
  overlay.appendChild(title);

  listEl = document.createElement('div');
  listEl.id = 'tp-fullhistory-list';
  overlay.appendChild(listEl);

  var hint = document.createElement('div');
  hint.id = 'tp-fullhistory-hint';
  hint.textContent = 'OK — відкрити · Вправо, потім OK — прибрати з історії · Назад — закрити';
  overlay.appendChild(hint);

  document.getElementById('tp-shell').appendChild(overlay);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
}

function render() {
  listEl.innerHTML = '';
  if (!items.length) {
    var empty = document.createElement('div');
    empty.className = 'tp-fullhistory-day';
    empty.textContent = 'Історія порожня';
    listEl.appendChild(empty);
    return;
  }

  var from = Math.max(0, selected - ROWS_AROUND);
  var to = Math.min(items.length, selected + ROWS_AROUND + 1);
  var lastDay = '';
  for (var i = from; i < to; i++) {
    var day = dayName(items[i].time || 0);
    if (day !== lastDay) {
      lastDay = day;
      var dayEl = document.createElement('div');
      dayEl.className = 'tp-fullhistory-day';
      dayEl.textContent = day;
      listEl.appendChild(dayEl);
    }
    listEl.appendChild(createRow(items[i], i === selected));
  }

  var chosen = listEl.querySelector('.selected');
  if (chosen) listEl.scrollTop = Math.max(0, chosen.offsetTop - listEl.clientHeight / 2);
}

function createRow(item, isSelected) {
  var row = document.createElement('div');
  row.className = 'tp-fullhistory-row' + (isSelected ? ' selected' : '');

  var text = document.createElement('div');
  text.className = 'tp-fullhistory-text';
  var name = document.createElement('div');
  name.className = 'tp-history-title';
  name.textContent = item.title || api.hostOf(item.url);
  var host = document.createElement('div');
  host.className = 'tp-history-host';
  host.textContent = item.url;
  text.appendChild(name);
  text.appendChild(host);
  row.appendChild(text);

  var remove = document.createElement('div');
  remove.className = 'tp-fullhistory-remove' + (isSelected && onDelete ? ' active' : '');
  remove.textContent = 'Прибрати';
  row.appendChild(remove);
  return row;
}

function close() {
  isOpen = false;
  closedAt = Date.now();
  overlay.style.display = 'none';
  if (api.onClose) api.onClose();
}

function activate() {
  var item = items[selected];
  if (!item) return;
  if (!onDelete) {
    close();
    api.open(item.url);
    return;
  }
  api.getJson('history/remove?url=' + encodeURIComponent(item.url), function(left) {
    items = Array.isArray(left) ? left : [];
    if (selected >= items.length) selected = Math.max(0, items.length - 1);
    onDelete = false;
    render();
  });
}

function onKeyDown(event) {
  if (!isOpen) return;
  var code = event.keyCode;
  if (code === KEY.UP || code === KEY.DOWN) {
    selected = Math.max(0, Math.min(items.length - 1, selected + (code === KEY.DOWN ? 1 : -1)));
    onDelete = false;
    render();
  } else if (code === KEY.RIGHT || code === KEY.LEFT) {
    onDelete = code === KEY.RIGHT && items.length > 0;
    render();
  } else if (code === KEY.OK) {
    if (!event.repeat) activate();
  } else if (code === KEY.BACK || code === KEY.ESC) {
    close();
  } else {
    return;
  }
  event.preventDefault();
  event.stopImmediatePropagation();
}

function onKeyUp(event) {
  // Also the key-up of the key that closed the list
  if (isOpen || Date.now() - closedAt < 300) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}

/**
 * Was the list open a moment ago? The Back that closed it must not also ask to exit.
 * @returns {boolean}
 */
export function isFullHistoryOpen() {
  return isOpen || Date.now() - closedAt < 300;
}

/**
 * Show the whole history
 * @param {Object} helpers - getJson, hostOf, open(url), onClose()
 */
export function showFullHistory(helpers) {
  api = helpers;
  build();
  isOpen = true;
  selected = 0;
  onDelete = false;
  items = [];
  overlay.style.display = 'block';
  render();
  api.getJson('history', function(list) {
    items = Array.isArray(list) ? list : [];
    render();
  });
}
