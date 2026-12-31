import { requestBookmark, sendToService } from './history.js';
import { openVideoPanel } from './videos.js';
import { resolveUrlOrSearch, SEARCH_ENGINES, getSearchEngine, getAppSetting } from '../core/utils.js';

/**
 * TizenPortal Address Bar
 * 
 * Full browser chrome with Home, Back, Forward, Reload, URL, Go.
 * Activated with Red button (short press).
 */

/**
 * Address bar element
 */
var addressBarElement = null;

/**
 * URL input element
 */
var urlInputElement = null;

/**
 * Cached DOM elements for address bar sub-components
 * Only populated after initAddressBar() is called
 */
var cachedElements = {
  container: null,
  display: null,
  input: null,
};

/**
 * Is address bar currently visible
 */
var isVisible = false;

/**
 * Previous focus element before opening address bar
 */
var previousFocus = null;

/**
 * Initialize the address bar
 */
export function initAddressBar() {
  // Create address bar if it doesn't exist
  if (!document.getElementById('tp-addressbar')) {
    createAddressBar();
  }
  
  addressBarElement = document.getElementById('tp-addressbar');
  urlInputElement = document.getElementById('tp-addressbar-url');
  
  // Pre-cache frequently accessed elements
  cachedElements.container = document.getElementById('tp-addressbar-url-container');
  cachedElements.display = document.getElementById('tp-addressbar-url-display');
  cachedElements.input = urlInputElement;
}

/**
 * Create the address bar DOM elements
 */
function createAddressBar() {
  var bar = document.createElement('div');
  bar.id = 'tp-addressbar';
  bar.className = 'tp-addressbar';
  // Mark for horizontal-only navigation (buttons in a row)
  bar.setAttribute('data-tp-nav', 'horizontal');
  
  // SVG icons for better visual quality
  var homeIcon = '<svg viewBox="0 0 24 24" fill="currentColor" class="tp-btn-svg"><path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z"/></svg>';
  var portalIcon = '<svg viewBox="0 0 24 24" fill="currentColor" class="tp-btn-svg"><path d="M3 5v14h18V5H3zm4 2h4v4H7V7zm-2 10v-4h4v4H5zm12 0h-4v-4h4v4zm2-6h-4V7h4v4z"/></svg>';
  
  bar.innerHTML = '' +
    '<div class="tp-addressbar-content">' +
      // Keeping this page comes first: as a bookmark (the row at the bottom of the home
      // screen) or as a tile on the home screen
      '<button type="button" class="tp-addressbar-btn tp-addressbar-site" id="tp-addressbar-bookmark" tabindex="0">' +
        '<span class="tp-btn-icon tp-btn-text">★ У закладки</span>' +
      '</button>' +
      '<button type="button" class="tp-addressbar-btn tp-addressbar-site" id="tp-addressbar-tile" tabindex="0">' +
        '<span class="tp-btn-icon tp-btn-text">＋ На головний екран</span>' +
      '</button>' +
      // Portal button - return to grid
      '<button type="button" class="tp-addressbar-btn tp-addressbar-site" id="tp-addressbar-portal" tabindex="0" title="Назад до головного екрана">' +
        portalIcon +
      '</button>' +
      // Home button - go to site's home URL
      '<button type="button" class="tp-addressbar-btn tp-addressbar-site" id="tp-addressbar-home" tabindex="0" title="Головна сайту">' +
        homeIcon +
      '</button>' +
      // Back button
      '<button type="button" class="tp-addressbar-btn tp-addressbar-site" id="tp-addressbar-back" tabindex="0" title="Назад">' +
        '<span class="tp-btn-icon">←</span>' +
      '</button>' +
      // Forward button
      '<button type="button" class="tp-addressbar-btn tp-addressbar-site" id="tp-addressbar-forward" tabindex="0" title="Вперед">' +
        '<span class="tp-btn-icon">→</span>' +
      '</button>' +
      // Reload button
      '<button type="button" class="tp-addressbar-btn tp-addressbar-site" id="tp-addressbar-reload" tabindex="0" title="Оновити">' +
        '<span class="tp-btn-icon">↻</span>' +
      '</button>' +
      // URL container (focusable, press Enter to edit)
      '<div class="tp-addressbar-url-container" id="tp-addressbar-url-container" tabindex="0">' +
        '<span class="tp-addressbar-url-display" id="tp-addressbar-url-display"></span>' +
        '<input type="text" class="tp-addressbar-url" id="tp-addressbar-url" tabindex="-1" placeholder="Пошук або адреса">' +
      '</div>' +
      // Go button
      '<button type="button" class="tp-addressbar-btn tp-addressbar-go" id="tp-addressbar-go" tabindex="0" title="Перейти">' +
        '<span class="tp-btn-icon">→</span>' +
      '</button>' +
      // Search engine - press to switch to the next one
      '<button type="button" class="tp-addressbar-btn" id="tp-addressbar-engine" tabindex="0" title="Пошукова система">' +
        '<span class="tp-btn-icon tp-btn-text" id="tp-addressbar-engine-name"></span>' +
      '</button>' +
      // Zoom
      '<button type="button" class="tp-addressbar-btn tp-addressbar-site" id="tp-addressbar-zoom-out" tabindex="0" title="Зменшити">' +
        '<span class="tp-btn-icon">−</span>' +
      '</button>' +
      '<button type="button" class="tp-addressbar-btn tp-addressbar-site" id="tp-addressbar-zoom-in" tabindex="0" title="Збільшити">' +
        '<span class="tp-btn-icon">+</span>' +
      '</button>' +
      // How sites see the TV: as a TV, a computer or a phone
      '<button type="button" class="tp-addressbar-btn" id="tp-addressbar-view" tabindex="0" title="Вигляд сайтів">' +
        '<span class="tp-btn-icon tp-btn-text" id="tp-addressbar-view-name"></span>' +
      '</button>' +
      // Videos button - the list of videos found on this page
      '<button type="button" class="tp-addressbar-btn tp-addressbar-site" id="tp-addressbar-videos" tabindex="0" title="Знайдені відео">' +
        '<svg viewBox="0 0 24 24" fill="currentColor" class="tp-btn-svg"><path d="M4 6h12a2 2 0 0 1 2 2v2.5l4-3v9l-4-3V16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z"/></svg>' +
      '</button>' +
      // Ad blocking button - one switch for all sites
      '<button type="button" class="tp-addressbar-btn" id="tp-addressbar-adblock" tabindex="0" title="Блокування реклами">' +
        '<svg viewBox="0 0 24 24" fill="currentColor" class="tp-btn-svg"><path d="M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5l8-3zm-1 13.2l6-6-1.4-1.4-4.6 4.6-2.1-2.1-1.4 1.4 3.5 3.5z"/></svg>' +
      '</button>' +
      '</div>' +
      // Search suggestions appear here while typing
      '<div class="tp-addressbar-suggest" id="tp-addressbar-suggest"></div>';
  
  // Insert at beginning of shell
  var shell = document.getElementById('tp-shell');
  if (shell) {
    shell.insertBefore(bar, shell.firstChild);
  } else {
    document.body.appendChild(bar);
  }
  
  // Attach event handlers
  attachEventHandlers(bar);
}

/**
 * Attach event handlers to address bar elements
 * @param {HTMLElement} bar
 */
function attachEventHandlers(bar) {
  // Portal button - back to grid
  var portalBtn = bar.querySelector('#tp-addressbar-portal');
  if (portalBtn) {
    portalBtn.addEventListener('click', handlePortal);
    portalBtn.addEventListener('keydown', function(e) {
      if (e.keyCode === 13) handlePortal();
    });
  }
  
  // Home button - site's home URL
  var homeBtn = bar.querySelector('#tp-addressbar-home');
  if (homeBtn) {
    homeBtn.addEventListener('click', handleHome);
    homeBtn.addEventListener('keydown', function(e) {
      if (e.keyCode === 13) handleHome();
    });
  }
  
  // Back button
  var backBtn = bar.querySelector('#tp-addressbar-back');
  if (backBtn) {
    backBtn.addEventListener('click', handleBack);
    backBtn.addEventListener('keydown', function(e) {
      if (e.keyCode === 13) handleBack();
    });
  }
  
  // Forward button
  var forwardBtn = bar.querySelector('#tp-addressbar-forward');
  if (forwardBtn) {
    forwardBtn.addEventListener('click', handleForward);
    forwardBtn.addEventListener('keydown', function(e) {
      if (e.keyCode === 13) handleForward();
    });
  }
  
  // Reload button
  var reloadBtn = bar.querySelector('#tp-addressbar-reload');
  if (reloadBtn) {
    reloadBtn.addEventListener('click', handleReload);
    reloadBtn.addEventListener('keydown', function(e) {
      if (e.keyCode === 13) handleReload();
    });
  }
  
  // Go button
  var goBtn = bar.querySelector('#tp-addressbar-go');
  if (goBtn) {
    goBtn.addEventListener('click', handleGo);
    goBtn.addEventListener('keydown', function(e) {
      if (e.keyCode === 13) handleGo();
    });
  }
  
  // Buttons that act on a site have nothing to do on the home screen
  if (document.getElementById('tp-shell')) {
    [].forEach.call(bar.querySelectorAll('.tp-addressbar-site'), function(button) {
      button.style.display = 'none';
    });
  }

  var videosBtn = bar.querySelector('#tp-addressbar-videos');
  if (videosBtn) {
    videosBtn.addEventListener('click', handleVideos);
    videosBtn.addEventListener('keydown', function(e) {
      if (e.keyCode === 13) handleVideos();
    });
  }

  bindButton(bar, 'tile', handleTile);
  bindButton(bar, 'engine', handleEngine);
  bindButton(bar, 'zoom-out', function() { handleZoom(-1); });
  bindButton(bar, 'zoom-in', function() { handleZoom(1); });
  bindButton(bar, 'view', handleView);
  updateChoiceLabels();
  // The phone remote's zoom buttons
  window.__viknoZoom = handleZoom;

  var adblockBtn = bar.querySelector('#tp-addressbar-adblock');
  if (adblockBtn) {
    adblockBtn.addEventListener('click', handleAdblock);
    adblockBtn.addEventListener('keydown', function(e) {
      if (e.keyCode === 13) handleAdblock();
    });
  }

  var bookmarkBtn = bar.querySelector('#tp-addressbar-bookmark');
  if (bookmarkBtn) {
    bookmarkBtn.addEventListener('click', handleBookmark);
    bookmarkBtn.addEventListener('keydown', function(e) {
      if (e.keyCode === 13) handleBookmark();
    });
  }
  
  
  // URL container - Enter key focuses the input
  var urlContainer = bar.querySelector('#tp-addressbar-url-container');
  if (urlContainer) {
    urlContainer.addEventListener('click', handleUrlContainerActivate);
    urlContainer.addEventListener('keydown', function(e) {
      if (e.keyCode === 13) { // Enter
        e.preventDefault();
        handleUrlContainerActivate();
      }
    });
  }
  
  // URL input - handles typing and escape
  var urlInput = bar.querySelector('#tp-addressbar-url');
  if (urlInput) {
    urlInput.addEventListener('keydown', function(e) {
      if (e.keyCode === 13) { // Enter - submit
        e.preventDefault();
        handleGo();
        deactivateUrlInput();
      } else if (e.keyCode === 27 || e.keyCode === 10009) { // Escape or Back - cancel edit
        e.preventDefault();
        deactivateUrlInput();
      }
    });
    
    urlInput.addEventListener('input', askSuggestions);

    urlInput.addEventListener('blur', function() {
      // When input loses focus, deactivate it
      deactivateUrlInput();
    });
  }
}

/**
 * Make a toolbar button act on click and on OK
 * @param {HTMLElement} bar
 * @param {string} name - the part of the id after "tp-addressbar-"
 * @param {Function} action
 */
function bindButton(bar, name, action) {
  var button = bar.querySelector('#tp-addressbar-' + name);
  if (!button) return;
  button.addEventListener('click', action);
  button.addEventListener('keydown', function(e) {
    if (e.keyCode === 13) action();
  });
}

function toast(text) {
  if (window.TizenPortal && window.TizenPortal.showToast) {
    window.TizenPortal.showToast(text);
  }
}

/** How sites can see the TV, in the order the button cycles through. */
var SITE_VIEWS = [
  { id: 'tv', name: 'ТБ' },
  { id: 'desktop', name: 'ПК' },
  { id: 'mobile', name: 'Телефон' }
];

var ZOOM_STEP = 0.2;
var ZOOM_MIN = 0.2;
var ZOOM_MAX = 5;
var pageZoom = 1;

/** Typing pauses this long before suggestions are asked for. */
var SUGGEST_DELAY_MS = 350;
var suggestTimer = null;

function currentView() {
  var id = getAppSetting('ua', 'tv');
  for (var i = 0; i < SITE_VIEWS.length; i++) {
    if (SITE_VIEWS[i].id === id) return i;
  }
  return 0;
}

function updateChoiceLabels() {
  var engine = document.getElementById('tp-addressbar-engine-name');
  if (engine) engine.textContent = getSearchEngine().name;
  var view = document.getElementById('tp-addressbar-view-name');
  if (view) view.textContent = SITE_VIEWS[currentView()].name;
}

/**
 * Remember a choice for all sites. The service keeps it; this page is updated at once.
 */
function setAppSetting(name, value) {
  if (!window.__viknoSettings) window.__viknoSettings = {};
  window.__viknoSettings[name] = value;
  sendToService('setting', { name: name, value: value });
}

function handleEngine() {
  var index = SEARCH_ENGINES.indexOf(getSearchEngine());
  var next = SEARCH_ENGINES[(index + 1) % SEARCH_ENGINES.length];
  setAppSetting('engine', next.id);
  updateChoiceLabels();
  // The home screen's first tile is the search engine
  try { document.dispatchEvent(new Event('vikno-engine')); } catch (err) { /* the tile keeps its name */ }
  toast('Пошук: ' + next.name);
}

function handleView() {
  var next = SITE_VIEWS[(currentView() + 1) % SITE_VIEWS.length];
  setAppSetting('ua', next.id);
  updateChoiceLabels();
  toast('Сайти відкриваються як на: ' + next.name);
}

function handleZoom(direction) {
  if (document.getElementById('tp-shell')) return; // the home screen has a fixed size
  pageZoom = Math.round(Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, pageZoom + direction * ZOOM_STEP)) * 10) / 10;
  document.body.style.zoom = pageZoom;
  toast('Масштаб: ' + Math.round(pageZoom * 100) + '%');
}

function clearSuggestions() {
  var box = document.getElementById('tp-addressbar-suggest');
  if (box) box.innerHTML = '';
}

function askSuggestions() {
  clearTimeout(suggestTimer);
  suggestTimer = setTimeout(function() {
    var text = urlInputElement ? urlInputElement.value.trim() : '';
    if (text.length < 2 || text.indexOf('://') !== -1) {
      clearSuggestions();
      return;
    }
    sendToService('suggest', { query: text });
  }, SUGGEST_DELAY_MS);
}

/**
 * The service answers a 'suggest' request by calling this
 */
window.__viknoSuggest = function(query, list) {
  var box = document.getElementById('tp-addressbar-suggest');
  if (!box || !urlInputElement || !isVisible) return;
  if (urlInputElement.value.trim() !== query) return; // the text has changed since
  box.innerHTML = '';
  for (var i = 0; i < list.length; i++) {
    box.appendChild(createSuggestion(String(list[i])));
  }
};

function createSuggestion(text) {
  var item = document.createElement('div');
  item.className = 'tp-addressbar-suggestion';
  item.setAttribute('tabindex', '0');
  item.textContent = text;
  var pick = function() {
    urlInputElement.value = text;
    handleGo();
  };
  item.addEventListener('click', pick);
  item.addEventListener('keydown', function(e) {
    if (e.keyCode === 13) {
      e.preventDefault();
      pick();
    }
  });
  return item;
}

var ARROW = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40 };

/**
 * An arrow key while the bar is open: move along its buttons.
 * Left and Right walk the row, Down goes to the suggestions or closes the bar.
 * The address field is one stop of the row; only OK on it opens the keyboard.
 * @param {number} keyCode
 * @returns {boolean} true when the key was used
 */
export function moveToolbarFocus(keyCode) {
  if (!isVisible || !addressBarElement) return false;
  var active = document.activeElement;
  var suggestions = [].slice.call(addressBarElement.querySelectorAll('.tp-addressbar-suggestion'));
  var chosen = suggestions.indexOf(active);

  if (chosen !== -1) {
    if (keyCode === ARROW.DOWN && chosen < suggestions.length - 1) suggestions[chosen + 1].focus();
    if (keyCode === ARROW.UP) (chosen > 0 ? suggestions[chosen - 1] : cachedElements.container).focus();
    return true;
  }
  if (isUrlInputActive) {
    // Typing: Left and Right move within the text
    if (keyCode !== ARROW.DOWN || !suggestions.length) return false;
    deactivateUrlInput();
    suggestions[0].focus();
    return true;
  }

  var stops = [].filter.call(addressBarElement.querySelectorAll('.tp-addressbar-btn, #tp-addressbar-url-container'), function(el) {
    return el.offsetParent !== null;
  });
  var index = stops.indexOf(active);
  if (index === -1) index = stops.indexOf(cachedElements.container);
  if (keyCode === ARROW.LEFT) index = Math.max(0, index - 1);
  if (keyCode === ARROW.RIGHT) index = Math.min(stops.length - 1, index + 1);
  if (keyCode === ARROW.DOWN) {
    if (suggestions.length) suggestions[0].focus();
    else hideAddressBar();
    return true;
  }
  if (stops[index]) stops[index].focus();
  return true;
}

/**
 * Show the bar the way the Back key does: with the "Back" button ready,
 * so Back then OK goes to the previous page.
 */
export function showToolbar() {
  showAddressBar();
  var back = document.getElementById('tp-addressbar-back');
  // The home screen has no page to go back from: there the address field stays chosen
  if (back && !document.getElementById('tp-shell')) {
    try {
      back.focus();
    } catch (err) {
      // Stays on the address field
    }
  }
}

/**
 * Track if URL input is currently active (editable)
 */
var isUrlInputActive = false;

/**
 * Activate URL input for editing
 */
function handleUrlContainerActivate() {
  var container = cachedElements.container;
  var display = cachedElements.display;
  var input = cachedElements.input;
  
  if (!container || !input) return;
  
  // Show input, hide display
  container.classList.add('editing');
  if (display) display.style.display = 'none';
  input.style.display = 'block';
  input.tabIndex = 0;
  
  // Focus and select input
  try {
    input.focus();
    input.select();
  } catch (err) {
    console.warn('TizenPortal: URL input focus error:', err.message);
  }
  
  isUrlInputActive = true;
  console.log('TizenPortal: URL input activated');
}

/**
 * Deactivate URL input (return to display mode)
 */
function deactivateUrlInput() {
  if (!isUrlInputActive) return;
  
  var container = cachedElements.container;
  var display = cachedElements.display;
  var input = cachedElements.input;
  
  if (!container) return;
  
  // Update display with current input value
  if (display && input) {
    var url = input.value.trim();
    display.textContent = url || 'Пошук або адреса';
    display.style.display = 'block';
  }
  
  // Hide input, show display
  container.classList.remove('editing');
  if (input) {
    input.style.display = 'none';
    input.tabIndex = -1;
  }
  
  // Return focus to container
  container.focus();
  
  isUrlInputActive = false;
  console.log('TizenPortal: URL input deactivated');
}

/**
 * Show the address bar
 */
export function showAddressBar() {
  if (isVisible) return;
  
  // Store previous focus
  previousFocus = document.activeElement;
  
  // Update URL from current location
  updateUrlFromCurrentLocation();
  
  // Show bar
  if (addressBarElement) {
    addressBarElement.classList.add('visible');
    isVisible = true;
    
    // Focus the URL container (not the input itself)
    var urlContainer = cachedElements.container;
    if (urlContainer) {
      try {
        urlContainer.focus();
      } catch (err) {
        console.warn('TizenPortal: Address bar focus error:', err.message);
      }
    }
  }
  
  console.log('TizenPortal: Address bar shown');
}

/**
 * Open the address bar with an empty field ready for typing
 * (used by the Search tile on the portal).
 */
export function openSearch() {
  showAddressBar();
  var input = cachedElements.input;
  var display = cachedElements.display;
  if (input) input.value = '';
  if (display) display.textContent = 'Пошук або адреса';
  handleUrlContainerActivate();
}

/**
 * Hide the address bar
 */
export function hideAddressBar() {
  if (!isVisible) return;
  
  // Deactivate URL input if active
  deactivateUrlInput();
  clearSuggestions();
  
  if (addressBarElement) {
    addressBarElement.classList.remove('visible');
    isVisible = false;
  }
  
  // Restore previous focus (if still valid)
  var restored = false;
  if (previousFocus) {
    try {
      // Check if element is still in DOM and visible
      if (previousFocus.offsetParent !== null || previousFocus === document.body) {
        previousFocus.focus();
        restored = true;
      }
    } catch (err) {
      // Ignore
    }
    previousFocus = null;
  }
  
  // If couldn't restore, try to find something sensible to focus
  if (!restored) {
    restoreFocusAfterOverlay();
  }
  
  console.log('TizenPortal: Address bar hidden');
}

/**
 * Restore focus after closing an overlay when previousFocus is invalid
 */
function restoreFocusAfterOverlay() {
  // On portal page, focus cards
  var targets = [
    '.tp-card:focus',
    '.tp-card',
    '.tp-add-card',
    '#tp-portal-grid',
  ];
  
  for (var i = 0; i < targets.length; i++) {
    var el = document.querySelector(targets[i]);
    if (el && el.offsetParent !== null) {
      try {
        el.focus();
        console.log('TizenPortal: Focus restored to:', targets[i]);
        return;
      } catch (err) {
        // Try next
      }
    }
  }
}

/**
 * Toggle address bar visibility
 */
export function toggleAddressBar() {
  if (isVisible) {
    hideAddressBar();
  } else {
    showAddressBar();
  }
}

/**
 * Check if address bar is visible
 * @returns {boolean}
 */
export function isAddressBarVisible() {
  return isVisible;
}

/**
 * Update URL display and input from current location
 */
function updateUrlFromCurrentLocation() {
  var display = cachedElements.display;
  var input = cachedElements.input;
  
  // The site's address without the browser's own payload. On the home screen the field starts
  // empty: its own address means nothing to the person, and opening it loaded the home screen as a site.
  var onPortal = !!(window.TizenPortal && window.TizenPortal.isPortalPage);
  var url = onPortal ? '' : window.location.href.replace(/[#&?]tp=[^&#]*/, '');
  
  // Update both display and input
  if (display) {
    display.textContent = url || 'Пошук або адреса';
  }
  if (input) {
    input.value = url;
  }
}

/**
 * Handle Portal button - return to portal grid
 */
function handlePortal() {
  console.log('TizenPortal: Address bar - Portal');
  hideAddressBar();
  
  if (window.TizenPortal && window.TizenPortal.closeSite) {
    window.TizenPortal.closeSite();
  }
}

/**
 * Handle Home button - go to site's original URL
 */
function handleHome() {
  console.log('TizenPortal: Address bar - Site Home');
  
  // Get the current card's original URL
  var homeUrl = null;
  try {
    var state = window.TizenPortal ? window.TizenPortal.getState() : null;
    if (state && state.currentCard) {
      homeUrl = state.currentCard.url;
    }
  } catch (err) {
    console.warn('TizenPortal: Cannot get current card');
  }
  
  if (!homeUrl) {
    if (window.TizenPortal) {
      window.TizenPortal.showToast('Немає домашньої адреси');
    }
    return;
  }
  
  // Navigate to home URL
  window.location.href = homeUrl;
  
  if (window.TizenPortal) {
    window.TizenPortal.showToast('Перехід на головну сайту');
  }
  
  hideAddressBar();
}


/**
 * Handle Back button - go back in history
 */
function handleBack() {
  console.log('TizenPortal: Address bar - Back');
  
  // Use window history
  window.history.back();
  
  if (window.TizenPortal) {
    window.TizenPortal.showToast('Назад');
  }
}

/**
 * Handle Forward button - go forward in history
 */
function handleForward() {
  console.log('TizenPortal: Address bar - Forward');
  
  // Use window history
  window.history.forward();
  
  if (window.TizenPortal) {
    window.TizenPortal.showToast('Вперед');
  }
}

/**
 * Handle Reload button - reload page
 */
function handleReload() {
  console.log('TizenPortal: Address bar - Reload');
  
  if (window.TizenPortal) {
    window.TizenPortal.showToast('Оновлення...');
  }
  
  // Reload current window
  window.location.reload();
}

/**
 * Handle Go button - navigate to URL
 */
function handleGo() {
  if (!urlInputElement) return;
  
  var url = urlInputElement.value.trim();
  if (!url) return;
  
  // Validate and normalise URL
  url = resolveUrlOrSearch(url);
  if (!url) {
    if (window.TizenPortal) {
      window.TizenPortal.showToast('Невірна адреса — дозволено лише http/https');
    }
    return;
  }
  
  console.log('TizenPortal: Address bar - Go to:', url);
  
  if (window.TizenPortal) {
    window.TizenPortal.showToast('Завантаження...');
  }

  hideAddressBar();

  // Use navigateUrl to inject tp= payload on portal and crossnav relay on sites
  if (window.TizenPortal && window.TizenPortal.navigateUrl) {
    window.TizenPortal.navigateUrl(url);
  } else {
    window.location.href = url;
  }
}

/**
 * Handle Videos button - show what was found on this page
 */
function handleVideos() {
  hideAddressBar();
  if (!openVideoPanel() && window.TizenPortal && window.TizenPortal.showToast) {
    window.TizenPortal.showToast('На цій сторінці відео не знайдено');
  }
}

/**
 * Handle Ad blocking button - the service switches it and says so on screen
 */
function handleAdblock() {
  hideAddressBar();
  sendToService('adblock-toggle');
}

/**
 * Handle Bookmark button - the page that is open becomes a tile on the home screen
 */
function pageAddress() {
  return window.location.href.replace(/[#&?]tp=[^&#]*/, '');
}

/**
 * The star: the service adds the page to the bookmarks row, or takes it out when it is
 * there already, and says which in a toast.
 */
function handleBookmark() {
  requestBookmark(pageAddress(), document.title);
  hideAddressBar();
}

/**
 * Keep this page as a tile on the home screen
 */
function handleTile() {
  sendToService('tile', { url: pageAddress(), title: document.title });
  hideAddressBar();
  toast('Додано на головний екран');
}
