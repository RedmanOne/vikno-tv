/**
 * Videos found on the page.
 *
 * The app's service watches what the page loads and tells this script which
 * addresses are real video (see shell/.../utils/video.js). This script shows
 * them: a small tab at the right edge and a panel with the list. Choosing one
 * opens the app's own player.
 */

var PLAYER_URL = (window.__viknoHost || 'http://127.0.0.1:8177') + '/portal/player.html';

var KEY_UP = 38;
var KEY_DOWN = 40;
var KEY_LEFT = 37;
var KEY_RIGHT = 39;
var KEY_ENTER = 13;
var KEY_BACK = 10009;
var KEY_ESCAPE = 27;

var videos = [];
var tabEl = null;
var panelEl = null;
var listEl = null;
var selected = 0;
var isOpen = false;

/** The panel opens by itself once per page, on the first video found. */
var openedOnce = false;

/** Swallow the key-up that belongs to the key-down which closed the panel. */
var swallowKeyUp = false;

var CSS = [
  '#vikno-videos-tab{position:fixed;right:0;top:50%;margin-top:-34px;height:68px;padding:0 22px 0 18px;',
  'background:rgb(69,96,230);color:#fff;font:600 24px/68px sans-serif;border-radius:34px 0 0 34px;',
  'z-index:2147483646;cursor:pointer;box-shadow:0 4px 18px rgba(0,0,0,.5);display:none}',
  '#vikno-videos-panel{position:fixed;right:0;top:0;bottom:0;width:44%;min-width:420px;max-width:840px;',
  'background:rgba(16,20,30,.97);color:#fff;font:400 24px/1.3 sans-serif;z-index:2147483646;',
  'box-shadow:-8px 0 30px rgba(0,0,0,.6);display:none;box-sizing:border-box;padding:48px 40px;overflow:hidden}',
  '#vikno-videos-panel h2{margin:0 0 28px;font:600 34px/1.2 sans-serif;color:#fff}',
  '.vikno-video{padding:26px 28px;margin:0 0 18px;border:4px solid transparent;border-radius:16px;',
  'background:rgba(255,255,255,.07);cursor:pointer}',
  '.vikno-video.selected{border-color:rgb(87,127,255);background:rgba(87,127,255,.22)}',
  '.vikno-video-title{font-size:30px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '.vikno-video-info{margin-top:10px;font-size:26px;color:rgba(255,255,255,.85)}',
  '.vikno-video-source{margin-top:6px;font-size:21px;color:rgba(255,255,255,.55);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '#vikno-videos-list{position:absolute;left:40px;right:40px;top:130px;bottom:30px;overflow-y:auto}'
].join('');

function formatTime(seconds) {
  var s = Math.floor(seconds % 60);
  var m = Math.floor(seconds / 60) % 60;
  var h = Math.floor(seconds / 3600);
  return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
}

function build() {
  if (tabEl) return;

  var style = document.createElement('style');
  style.textContent = CSS;
  (document.head || document.documentElement).appendChild(style);

  tabEl = document.createElement('div');
  tabEl.id = 'vikno-videos-tab';
  tabEl.addEventListener('click', function(event) {
    event.preventDefault();
    event.stopPropagation();
    openVideoPanel();
  });

  panelEl = document.createElement('div');
  panelEl.id = 'vikno-videos-panel';
  var heading = document.createElement('h2');
  heading.textContent = 'Знайдені відео';
  panelEl.appendChild(heading);
  listEl = document.createElement('div');
  listEl.id = 'vikno-videos-list';
  panelEl.appendChild(listEl);

  document.body.appendChild(tabEl);
  document.body.appendChild(panelEl);

  // Ahead of the page's and the cursor's own key handling
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
}

function render() {
  tabEl.textContent = '▶ Відео: ' + videos.length;
  tabEl.style.display = (videos.length && !isOpen) ? 'block' : 'none';

  listEl.innerHTML = '';
  if (selected >= videos.length) selected = 0;
  for (var i = 0; i < videos.length; i++) {
    listEl.appendChild(createRow(videos[i], i));
  }
  // A long list scrolls with the chosen row
  var chosen = listEl.children[selected];
  if (chosen && isOpen && chosen.scrollIntoView) chosen.scrollIntoView(false);
}

function createRow(video, index) {
  var row = document.createElement('div');
  row.className = 'vikno-video' + (index === selected ? ' selected' : '');

  var title = document.createElement('div');
  title.className = 'vikno-video-title';
  title.textContent = video.title || document.title || window.location.hostname;
  row.appendChild(title);

  var info = document.createElement('div');
  info.className = 'vikno-video-info';
  info.textContent = video.label + (video.seconds && !video.live ? ' · ' + formatTime(video.seconds) : '') +
    (video.megabytes ? ' · ' + video.megabytes + ' МБ' : '');
  row.appendChild(info);

  if (video.source) {
    var source = document.createElement('div');
    source.className = 'vikno-video-source';
    source.textContent = video.source;
    row.appendChild(source);
  }

  row.addEventListener('click', function(event) {
    event.preventDefault();
    event.stopPropagation();
    play(video);
  });
  return row;
}

function play(video) {
  // The page's own player must not keep sounding behind ours
  var own = document.querySelectorAll('video, audio');
  for (var i = 0; i < own.length; i++) {
    try {
      own[i].pause();
    } catch (err) {
      // Not playing
    }
  }
  window.location.href = PLAYER_URL + '?id=' + encodeURIComponent(video.id);
}

/**
 * Show the list of found videos
 * @returns {boolean} false when nothing was found on this page
 */
export function openVideoPanel() {
  if (!videos.length) return false;
  build();
  isOpen = true;
  panelEl.style.display = 'block';
  render();
  return true;
}

function closeVideoPanel() {
  isOpen = false;
  swallowKeyUp = true;
  if (panelEl) panelEl.style.display = 'none';
  render();
}

function consume(event) {
  event.preventDefault();
  event.stopImmediatePropagation();
}

function onKeyDown(event) {
  if (!isOpen) return;
  var code = event.keyCode;

  if (code === KEY_UP || code === KEY_DOWN) {
    selected = (selected + (code === KEY_DOWN ? 1 : videos.length - 1)) % videos.length;
    render();
  } else if (code === KEY_ENTER) {
    if (!event.repeat && videos[selected]) play(videos[selected]);
  } else if (code === KEY_BACK || code === KEY_ESCAPE || code === KEY_LEFT) {
    closeVideoPanel();
  } else if (code !== KEY_RIGHT) {
    return;
  }
  consume(event);
}

function onKeyUp(event) {
  if (isOpen || swallowKeyUp) {
    swallowKeyUp = false;
    consume(event);
  }
}

/**
 * How many videos were found on this page
 * @returns {number}
 */
export function getVideoCount() {
  return videos.length;
}

/**
 * Start listening for the service's finds
 */
export function initVideos() {
  window.__viknoVideos = function(list) {
    if (!Array.isArray(list) || !document.body) return;
    videos = list;
    build();
    if (videos.length && !openedOnce) {
      openedOnce = true;
      openVideoPanel();
    } else {
      render();
    }
  };
}
