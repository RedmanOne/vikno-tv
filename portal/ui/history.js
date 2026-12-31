/**
 * History row on the home screen, and bookmarks added while on a site.
 *
 * Both live in the app's background service (see shell/.../utils/store.js),
 * because a site and the home screen cannot share browser storage.
 */

import { getCards, addCard } from './cards.js';
import { showFullHistory } from './fullhistory.js';

/** How many recent pages the home screen shows. */
var MAX_SHOWN = 10;

/** Line a site prints to the page console to reach the service. */
var SIGNAL = '__vikno__:';

/**
 * Ask the service for JSON; done(null) when it does not answer
 * @param {string} path
 * @param {Function} done
 */
function getJson(path, done) {
  try {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', '/api/' + path, true);
    xhr.onreadystatechange = function() {
      if (xhr.readyState !== 4) return;
      var data = null;
      if (xhr.status === 200) {
        try {
          data = JSON.parse(xhr.responseText);
        } catch (err) {
          data = null;
        }
      }
      done(data && typeof data === 'object' ? data : null);
    };
    xhr.send();
  } catch (err) {
    done(null);
  }
}

/**
 * Host name of an address, for showing under a title
 * @param {string} url
 * @returns {string}
 */
export function hostOf(url) {
  var match = /^[a-z]+:\/\/([^\/?#]+)/i.exec(url || '');
  return match ? match[1].replace(/^www\./, '') : (url || '');
}

function sameAddress(a, b) {
  return String(a).replace(/\/+$/, '') === String(b).replace(/\/+$/, '');
}

/**
 * Tell the service to keep the page that is open now as a bookmark.
 * Called on a site; the home screen picks the bookmark up next time it opens.
 * @param {string} url
 * @param {string} title
 */
export function requestBookmark(url, title) {
  sendToService('bookmark', { url: url, title: title || '' });
}

/**
 * Ask the service to do something. Works on any page, whatever its security rules.
 * @param {string} action
 * @param {Object} [data]
 */
export function sendToService(action, data) {
  var message = { action: action, at: Date.now() };
  for (var key in data || {}) {
    message[key] = data[key];
  }
  console.log(SIGNAL + JSON.stringify(message));
}

/**
 * Turn pages bookmarked on sites into tiles
 * @param {Function} onAdded - called when at least one tile was added
 */
function importNewBookmarks(onAdded) {
  getJson('bookmarks/new', function(items) {
    if (!Array.isArray(items) || !items.length) return;

    var cards = getCards();
    var added = 0;
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (!item || !item.url) continue;

      var known = false;
      for (var j = 0; j < cards.length; j++) {
        if (sameAddress(cards[j].url, item.url)) known = true;
      }
      if (known) continue;

      addCard({ name: item.title || hostOf(item.url), url: item.url, featureBundle: 'default' });
      cards = getCards();
      added++;
    }
    if (added && onAdded) onAdded();
  });
}

function openPage(url) {
  if (window.TizenPortal && window.TizenPortal.navigateUrl) {
    window.TizenPortal.navigateUrl(url);
  }
}

function onActivate(element, action) {
  element.addEventListener('click', action);
  element.addEventListener('keydown', function(event) {
    if (event.keyCode === 13 && !event.repeat) {
      event.preventDefault();
      event.stopPropagation();
      action();
    }
  });
}

function createItem(item) {
  var el = document.createElement('div');
  el.className = 'tp-history-item';
  el.setAttribute('tabindex', '0');
  el.setAttribute('data-tp-card', 'single');

  var titleEl = document.createElement('div');
  titleEl.className = 'tp-history-title';
  titleEl.textContent = item.title || hostOf(item.url);
  el.appendChild(titleEl);

  var hostEl = document.createElement('div');
  hostEl.className = 'tp-history-host';
  hostEl.textContent = hostOf(item.url);
  el.appendChild(hostEl);

  onActivate(el, function() {
    openPage(item.url);
  });
  return el;
}

function createActionItem(text, action) {
  var el = document.createElement('div');
  el.className = 'tp-history-item tp-history-clear';
  el.setAttribute('tabindex', '0');
  el.setAttribute('data-tp-card', 'single');
  el.textContent = text;
  onActivate(el, action);
  return el;
}

function createClearItem(section) {
  var el = document.createElement('div');
  el.className = 'tp-history-item tp-history-clear';
  el.setAttribute('tabindex', '0');
  el.setAttribute('data-tp-card', 'single');
  el.textContent = 'Очистити історію';

  onActivate(el, function() {
    getJson('history/clear', function() {
      section.style.display = 'none';
      var first = document.querySelector('#tp-grid .tp-card');
      if (first) first.focus();
    });
  });
  return el;
}

function renderHistory() {
  var section = document.getElementById('tp-history');
  var row = document.getElementById('tp-history-row');
  if (!section || !row) return;

  getJson('history', function(items) {
    row.innerHTML = '';
    if (!Array.isArray(items) || !items.length) {
      section.style.display = 'none';
      return;
    }
    for (var i = 0; i < items.length && i < MAX_SHOWN; i++) {
      if (items[i] && items[i].url) row.appendChild(createItem(items[i]));
    }
    row.appendChild(createActionItem('Уся історія', function() {
      showFullHistory({ getJson: getJson, hostOf: hostOf, open: openPage, onClose: renderHistory });
    }));
    row.appendChild(createClearItem(section));
    section.style.display = 'block';
  });
}

/**
 * Fill the home screen's history row and add newly bookmarked pages
 * @param {Function} onBookmarksAdded - redraws the tiles
 */
export function initHistory(onBookmarksAdded) {
  importNewBookmarks(onBookmarksAdded);
  renderHistory();
  renderAdblockCount();
  setupNoHistorySwitch();
}

function noHistoryOn() {
  return !!(window.__viknoSettings && window.__viknoSettings.ninja);
}

/**
 * The "no history" switch in the header: while on, opened pages are not remembered
 */
function setupNoHistorySwitch() {
  var button = document.getElementById('tp-nohistory');
  if (!button || button.getAttribute('data-ready')) return;
  button.setAttribute('data-ready', '1');

  var show = function() {
    button.textContent = noHistoryOn() ? 'Історія не записується' : 'Історія записується';
    button.className = noHistoryOn() ? 'on' : '';
  };
  var toggle = function() {
    if (!window.__viknoSettings) window.__viknoSettings = {};
    window.__viknoSettings.ninja = !noHistoryOn();
    sendToService('setting', { name: 'ninja', value: window.__viknoSettings.ninja });
    show();
  };
  onActivate(button, toggle);
  show();
  // The service's choices can arrive a moment after this page's own script
  setTimeout(show, 1500);
}

function renderAdblockCount() {
  var el = document.getElementById('tp-adblock-count');
  if (!el) return;
  getJson('adblock', function(state) {
    if (!state) return;
    el.textContent = state.on ? 'Заблоковано реклами: ' + (state.total || 0) : 'Блокування реклами вимкнено';
    // The version, so it is easy to see that an update has arrived
    getJson('version', function(app) {
      if (!app || !app.build) return;
      el.textContent += ' · Версія ' + app.build + (app.ready ? ' · оновлення встановиться після перезапуску' : '');
    });
  });
}
