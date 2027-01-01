/**
 * TizenPortal Portal UI
 * 
 * Launcher grid with site cards.
 */

import { getCards, addCard, updateCard, deleteCard } from './cards.js';
import { showAddCardModal, showEditCardModal, setRefreshPortalFn } from './modal.js';
import { showAddSiteEditor, showEditSiteEditor } from './siteeditor.js';
import { getBundle } from '../bundles/registry.js';
import { applyPortalPreferences, showPreferences } from './preferences.js';
import { getSearchEngine } from '../core/utils.js';
import { initHistory } from './history.js';
import { openSearch } from './addressbar.js';

/**
 * Portal container element
 */
var portalElement = null;

/**
 * Grid container element
 */
var gridElement = null;

/**
 * Currently focused card index
 */
var focusedIndex = 0;

/**
 * Initialize the portal UI
 */
export function initPortal() {
  portalElement = document.getElementById('tp-portal');
  gridElement = document.getElementById('tp-grid');

  if (!portalElement || !gridElement) {
    console.error('TizenPortal: Portal elements not found');
    return;
  }

  // Set up modal refresh callback to avoid circular dependency
  setRefreshPortalFn(refreshPortal);

  // Apply portal preferences (theme, background)
  applyPortalPreferences();


  addStarterSites();
  removeStarterYoutube();
  renderCards();
  focusCard(0);

  // Recent pages, and bookmarks made while on a site
  initHistory(refreshPortal, showPreferences);
  // The search engine has its own tile now: the Google tile the home screen used to start with goes
  try {
    if (!localStorage.getItem('vikno-engine-tile')) {
      localStorage.setItem('vikno-engine-tile', '1');
      getCards().forEach(function(card) {
        if (card.url === 'https://www.google.com/') deleteCard(card.id);
      });
      renderCardsKeepingFocus();
    }
  } catch (err) {
    // Without storage the tile simply stays
  }
  // The tile is named after the engine: the choice can arrive after this page, and can change
  setTimeout(renderCardsKeepingFocus, 1500);
  document.addEventListener('vikno-engine', renderCardsKeepingFocus);
}

function setupHeaderLogoShortcut() {
  var logo = document.getElementById('tp-header-logo');
  if (!logo) return;

  logo.addEventListener('click', function() {
    showPreferences();
  });

  logo.addEventListener('keydown', function(e) {
    if (e.keyCode === 13 || e.keyCode === 32) {
      e.preventDefault();
      e.stopPropagation();
      showPreferences();
    }
  });
}

function renderCardsKeepingFocus() {
  var active = document.activeElement;
  if (!gridElement) return;
  // Redrawing must not leave the remote with nothing chosen: a tile keeps its place, and
  // with nothing chosen at all the first tile is taken
  var onTile = !!(active && gridElement.contains(active));
  var nowhere = !active || active === document.body;
  var index = onTile ? [].indexOf.call(gridElement.children, active) : 0;
  renderCards();
  if ((onTile || nowhere) && gridElement.children[index]) gridElement.children[index].focus();
}

/**
 * Render all cards in the grid
 */
function renderCards() {
  if (!gridElement) return;

  // Clear existing cards
  gridElement.innerHTML = '';

  // Get saved cards
  var cards = getCards();

  // Search tile always comes first
  gridElement.appendChild(createSearchCardElement(0));

  // Render each card (shifted by one because of the search tile)
  if (!cards.length) removingCards = false;
  for (var i = 0; i < cards.length; i++) {
    var card = cards[i];
    var cardEl = removingCards ? createRemoveCardElement(card, i + 1) : createCardElement(card, i + 1);
    gridElement.appendChild(cardEl);
  }

  if (removingCards) {
    gridElement.appendChild(createActionCardElement(cards.length + 1, '✓', 'Готово', function() {
      setRemovingCards(false);
    }));
    return;
  }

  // Add the "+" card
  var addCardEl = createAddCardElement(cards.length + 1);
  gridElement.appendChild(addCardEl);
  if (cards.length) {
    gridElement.appendChild(createActionCardElement(cards.length + 2, '✕', 'Прибрати плитку', function() {
      setRemovingCards(true);
    }));
  }
}

/**
 * "Remove" mode: every site tile becomes a delete button, as in the bookmarks row
 */
var removingCards = false;

function setRemovingCards(on) {
  removingCards = on;
  renderCards();
  // The first site tile when removing, else the tile that started it
  var target = gridElement.children[on ? 1 : gridElement.children.length - 1];
  if (target) target.focus();
}

/**
 * A tile that does one thing when pressed
 */
function createActionCardElement(index, icon, name, action) {
  var el = document.createElement('div');
  el.className = 'tp-card tp-card-add';
  el.setAttribute('tabindex', '0');
  el.setAttribute('data-index', index);
  el.setAttribute('data-tp-card', 'single');

  var iconEl = document.createElement('div');
  iconEl.className = 'tp-card-icon';
  iconEl.textContent = icon;
  el.appendChild(iconEl);

  var nameEl = document.createElement('div');
  nameEl.className = 'tp-card-name';
  nameEl.textContent = name;
  el.appendChild(nameEl);

  el.addEventListener('click', action);
  el.addEventListener('keydown', function(event) {
    if (event.keyCode === 13 && !event.repeat) {
      event.preventDefault();
      action();
    }
  });
  el.addEventListener('focus', function() {
    focusedIndex = index;
  });
  return el;
}

/**
 * A site tile in "remove" mode: pressing it deletes the tile
 */
function createRemoveCardElement(card, index) {
  var el = createActionCardElement(index, '✕', card.name || card.url, function() {
    deleteCard(card.id);
    renderCards();
    var next = gridElement.children[Math.min(index, gridElement.children.length - 1)];
    if (next) next.focus();
  });
  el.className = 'tp-card tp-card-add tp-card-remove';
  el.firstChild.style.color = '#ff6b6b';
  return el;
}

/**
 * Long press threshold in milliseconds
 */
var LONG_PRESS_MS = 500;

/**
 * Create a card element
 * @param {Object} card - Card data
 * @param {number} index - Card index
 * @returns {HTMLElement}
 */
function createCardElement(card, index) {
  var el = document.createElement('div');
  el.className = 'tp-card';
  el.setAttribute('tabindex', '0');
  el.setAttribute('data-card-id', card.id);
  el.setAttribute('data-index', index);
  // Note: Portal cards don't use data-tp-card because they have their own long-press handling

  // Icon
  var iconEl = document.createElement('div');
  iconEl.className = 'tp-card-icon';
  // A site without its own icon shows the first letter of its name
  var fallbackIcon = '';
  var iconSrc = card.icon || fallbackIcon;
  if (iconSrc) {
    var img = document.createElement('img');
    img.src = iconSrc;
    img.alt = card.name;
    img.style.width = '100%';
    img.style.height = '100%';
    img.style.objectFit = 'cover';
    img.style.borderRadius = '8px';
    img.onerror = function() {
      this.style.display = 'none';
      iconEl.textContent = getInitial(card.name);
    };
    iconEl.appendChild(img);
  } else {
    iconEl.textContent = getInitial(card.name);
  }
  el.appendChild(iconEl);

  // Name
  var nameEl = document.createElement('div');
  nameEl.className = 'tp-card-name';
  nameEl.textContent = card.name || 'Без назви';
  el.appendChild(nameEl);

  // Bundle subtitle (optional)
  if (card.featureBundle && card.featureBundle !== 'default') {
    var bundle = getBundle(card.featureBundle);
    var manifest = bundle && bundle.manifest;
    var bundleName = (manifest && manifest.displayName) ? manifest.displayName : card.featureBundle;
    var bundleEl = document.createElement('div');
    bundleEl.className = 'tp-card-subtitle';
    bundleEl.textContent = bundleName;
    el.appendChild(bundleEl);
  }

  // Long press detection for edit
  var pressStartTime = 0;
  var pressTimer = null;

  // Click handler (short press)
  el.addEventListener('click', function() {
    launchCard(card);
  });

  // Keyboard handler with long press detection
  el.addEventListener('keydown', function(event) {
    if (event.keyCode === 13 && !event.repeat) { // Enter - first press only
      event.preventDefault();
      pressStartTime = Date.now();
      pressTimer = setTimeout(function() {
        // Long press - show edit dialog
        console.log('TizenPortal: Long press - edit card');
        showEditSiteEditor(card, refreshPortal);
        pressTimer = null;
      }, LONG_PRESS_MS);
    }
  });

  el.addEventListener('keyup', function(event) {
    if (event.keyCode === 13) { // Enter released
      var pressDuration = Date.now() - pressStartTime;
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
        // Short press - launch
        if (pressDuration < LONG_PRESS_MS) {
          launchCard(card);
        }
      }
    }
  });

  // Focus tracking
  el.addEventListener('focus', function() {
    focusedIndex = index;
  });

  return el;
}

/**
 * Create the add card element
 * @param {number} index - Index for this element
 * @returns {HTMLElement}
 */
function createAddCardElement(index) {
  var el = document.createElement('div');
  el.className = 'tp-card tp-card-add';
  el.setAttribute('tabindex', '0');
  el.setAttribute('data-index', index);
  el.setAttribute('data-tp-card', 'single'); // Add card is single-action

  // Icon
  var iconEl = document.createElement('div');
  iconEl.className = 'tp-card-icon';
  iconEl.textContent = '+';
  el.appendChild(iconEl);

  // Name
  var nameEl = document.createElement('div');
  nameEl.className = 'tp-card-name';
  nameEl.textContent = 'Додати сайт';
  el.appendChild(nameEl);

  // Click handler
  el.addEventListener('click', function() {
    showAddCardDialog();
  });

  // Keyboard handler
  el.addEventListener('keydown', function(event) {
    if (event.keyCode === 13) { // Enter
      event.preventDefault();
      showAddCardDialog();
    }
  });

  // Focus tracking
  el.addEventListener('focus', function() {
    focusedIndex = index;
  });

  return el;
}

/**
 * Create the search tile: the chosen search engine, first on the home screen
 * @param {number} index - Index for this element
 * @returns {HTMLElement}
 */
function createSearchCardElement(index) {
  var el = document.createElement('div');
  el.className = 'tp-card tp-card-search';
  el.setAttribute('tabindex', '0');
  el.setAttribute('data-index', index);
  el.setAttribute('data-tp-card', 'single');

  var iconEl = document.createElement('div');
  iconEl.className = 'tp-card-icon';
  iconEl.innerHTML = '<svg viewBox="0 0 24 24" width="60%" height="60%" fill="currentColor"><path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>';
  el.appendChild(iconEl);

  var nameEl = document.createElement('div');
  nameEl.className = 'tp-card-name';
  var engine = getSearchEngine();
  nameEl.textContent = engine.name;
  el.appendChild(nameEl);

  // Opens the search field right on the home screen; what is typed opens as search results
  var open = function() {
    openSearch();
  };
  el.addEventListener('click', open);

  el.addEventListener('keydown', function(event) {
    if (event.keyCode === 13 && !event.repeat) { // Enter
      event.preventDefault();
      open();
    }
  });

  el.addEventListener('focus', function() {
    focusedIndex = index;
  });

  return el;
}

/**
 * Create the TV tile: opens the IPTV screen
 * @returns {HTMLElement}
 */
function createTvCardElement() {
  var el = document.createElement('div');
  el.className = 'tp-card tp-card-search';
  el.setAttribute('tabindex', '0');
  el.setAttribute('data-tp-card', 'single');

  var iconEl = document.createElement('div');
  iconEl.className = 'tp-card-icon';
  iconEl.innerHTML = '<svg viewBox="0 0 24 24" width="60%" height="60%" fill="currentColor"><path d="M21 3H3a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5v2h8v-2h5a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm0 14H3V5h18v12z"/></svg>';
  el.appendChild(iconEl);

  var nameEl = document.createElement('div');
  nameEl.className = 'tp-card-name';
  nameEl.textContent = 'Телебачення';
  el.appendChild(nameEl);

  var open = function() {
    window.location.href = 'iptv.html';
  };
  el.addEventListener('click', open);
  el.addEventListener('keydown', function(event) {
    if (event.keyCode === 13) {
      event.preventDefault();
      open();
    }
  });
  return el;
}

/**
 * Sites the home screen starts with, until the person adds their own
 */
var STARTER_SITES = [
  { name: 'Вікіпедія', url: 'https://uk.wikipedia.org/' }
];
var STARTER_DONE_KEY = 'vikno-starter-sites';

// YouTube is no longer a starter tile: the one that was added by itself goes (once)
function removeStarterYoutube() {
  try {
    if (localStorage.getItem('vikno-no-youtube-tile')) return;
    localStorage.setItem('vikno-no-youtube-tile', '1');
  } catch (err) {
    return;
  }
  getCards().forEach(function(card) {
    if (card.url === 'https://www.youtube.com/tv') deleteCard(card.id);
  });
}

function addStarterSites() {
  try {
    if (localStorage.getItem(STARTER_DONE_KEY)) return;
    localStorage.setItem(STARTER_DONE_KEY, '1');
  } catch (err) {
    return;
  }
  if (getCards().length) return;
  for (var i = 0; i < STARTER_SITES.length; i++) {
    addCard({ name: STARTER_SITES[i].name, url: STARTER_SITES[i].url, featureBundle: 'default' });
  }
}

/**
 * Back on the home screen asks before closing the app
 */
export function confirmExit() {
  if (!window.confirm('Вийти з Vikno?')) return;
  try {
    window.tizen.application.getCurrentApplication().exit();
  } catch (err) {
    window.close();
  }
}

/**
 * Get first letter of name for icon fallback
 * @param {string} name
 * @returns {string}
 */
function getInitial(name) {
  if (!name) return '?';
  return name.charAt(0).toUpperCase();
}

/**
 * Launch a card (load site)
 * @param {Object} card
 */
function launchCard(card) {
  console.log('TizenPortal: Launching card:', card.name, card.url);

  if (window.TizenPortal && window.TizenPortal.loadSite) {
    window.TizenPortal.loadSite(card);
  }
}

/**
 * Show add card dialog
 */
function showAddCardDialog() {
  console.log('TizenPortal: Add card dialog');
  showAddSiteEditor(refreshPortal);
}

/**
 * Focus a card by index
 * @param {number} index
 */
function focusCard(index) {
  var cards = gridElement.querySelectorAll('.tp-card');
  if (index >= 0 && index < cards.length) {
    cards[index].focus();
    focusedIndex = index;
  }
}

/**
 * Refresh the portal UI
 */
export function refreshPortal() {
  renderCards();
  focusCard(Math.min(focusedIndex, getCards().length + 2)); // Focus add button if last card deleted
}

/**
 * Show the portal
 */
export function showPortal() {
  if (portalElement) {
    portalElement.style.display = 'flex';
    focusCard(focusedIndex);
  }
}

/**
 * Hide the portal
 */
export function hidePortal() {
  if (portalElement) {
    portalElement.style.display = 'none';
  }
}

/**
 * Get the currently focused card data
 * Returns null if the Add Site button is focused
 * @returns {Object|null}
 */
export function getFocusedCard() {
  var cards = getCards();
  if (!cards || !cards.length) return null;

  function findCardById(cardId) {
    if (!cardId) return null;
    for (var i = 0; i < cards.length; i++) {
      if (cards[i].id === cardId) {
        return cards[i];
      }
    }
    return null;
  }

  // Primary: active element (or nearest card ancestor)
  var activeElement = document.activeElement;
  if (activeElement) {
    var activeCard = activeElement;
    if (!activeCard.classList || !activeCard.classList.contains('tp-card')) {
      activeCard = activeElement.closest ? activeElement.closest('.tp-card') : null;
    }
    if (activeCard && activeCard.classList && !activeCard.classList.contains('tp-card-add')) {
      var activeCardId = activeCard.getAttribute('data-card-id');
      var activeCardData = findCardById(activeCardId);
      if (activeCardData) return activeCardData;
    }
  }

  // Secondary: explicitly focused card element in the portal
  if (gridElement) {
    var domFocusedCard = gridElement.querySelector('.tp-card[data-card-id]:focus');
    if (domFocusedCard) {
      var domFocusedCardData = findCardById(domFocusedCard.getAttribute('data-card-id'));
      if (domFocusedCardData) return domFocusedCardData;
    }
  }

  // Fallback: tracked focus index (survives mouse clicks on hint labels)
  if (focusedIndex >= 0 && focusedIndex < cards.length) {
    return cards[focusedIndex];
  }

  return null;
}
