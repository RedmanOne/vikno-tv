/**
 * Google now and then answers the TV's browser with "403. Your client does not have
 * permission" for an ordinary search, and answers the very same address properly when
 * asked again (seen on a 2018 Samsung TV: about every second search). So such an answer
 * is asked for again, a few times at most.
 */

var MAX_RETRIES = 3;
// The service asks again by itself, and sooner (see debugger.js); this is the fallback when it did not.
var RETRY_PAUSE_MS = 2500;
var COUNT_KEY = 'vikno-search-retry';

function isRefusedSearch() {
  return /(^|\.)google\.[a-z.]+$/.test(window.location.hostname) &&
    window.location.pathname === '/search' &&
    /^Error 403/.test(document.title);
}

function check() {
  var count = 0;
  try {
    var saved = JSON.parse(sessionStorage.getItem(COUNT_KEY) || 'null');
    if (saved && saved.url === window.location.href) count = saved.count;
  } catch (err) {
    return; // no way to count the tries: better not to start
  }

  if (!isRefusedSearch()) {
    sessionStorage.removeItem(COUNT_KEY);
    return;
  }
  if (count >= MAX_RETRIES) return;
  sessionStorage.setItem(COUNT_KEY, JSON.stringify({ url: window.location.href, count: count + 1 }));
  setTimeout(function() {
    window.location.reload();
  }, RETRY_PAUSE_MS);
}

/**
 * Look at the page once its title is known
 */
export function initSearchRetry() {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', check);
  else check();
}
