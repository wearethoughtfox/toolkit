import { segue } from './segue.js';

/**
 * Quiet page transitions: the picture you clicked travels to the next page,
 * the new heading rises into place, and everything else crossfades. Going back
 * carries the picture to the card it came from.
 *
 * Usage (root +layout.svelte, with motion/carry.css imported in app.css):
 *   import { onNavigate } from '$app/navigation';
 *   import { carryTransitions } from '@thoughtfox/toolkit/motion/carry.js';
 *   onNavigate(carryTransitions());
 *
 * Mark up both ends with the address of the page the picture belongs to:
 *   list page:    <img data-carry="/work/a-project" …>
 *   project page: <img data-carry="/work/a-project" …>
 * When the picture is inside rendered Markdown, mark the container and say
 * which element to use: <div data-carry="/work/a-project" data-carry-select="img">
 * Add data-rise to a heading that should rise in, or pass a selector:
 *   carryTransitions({ rise: '[data-rise], main h1' })
 *
 * All of it is optional. A page with neither attribute just crossfades.
 *
 * Only a picture that is on screen at both ends is carried, so nothing flies in
 * from outside the window, or out of it. With reduced motion nothing is carried or raised and
 * the CSS plays a short crossfade. Browsers without view transitions navigate.
 *
 * It also sets data-nav="forward" or "back" on <html> at each navigation, before
 * the new page is drawn. Entrances should run only while it is absent (see
 * motion/utilities/entrance.css), and scroll reveals should be off for "back":
 * the page someone returns to has already arrived.
 */
export function carryTransitions({ rise = '[data-rise]', decodeTimeout = 250 } = {}) {
  let latest = 0;
  // Which navigation named an element, so an interrupted one doesn't clear a
  // name that the next one has just given the same element.
  const owners = new WeakMap();

  return (navigation) => {
    const { from, to } = navigation;
    if (!from?.url || !to?.url) return;
    if (from.url.pathname === to.url.pathname && from.url.search === to.url.search) return;

    const root = document.documentElement;
    const back = (navigation.delta ?? 0) < 0;
    root.dataset.nav = back ? 'back' : 'forward';

    // With `scroll-behavior: smooth` the new page would still be scrolling when
    // its picture is taken, and the carried element would land in the wrong place.
    const restoreScroll = holdScroll(root);
    navigation.complete.then(restoreScroll, restoreScroll);

    if (!document.startViewTransition) return;

    const id = ++latest;
    const named = [];
    const name = (element, value) => {
      element.style.viewTransitionName = value;
      owners.set(element, id);
      named.push(element);
    };
    const clear = () => {
      for (const element of named.splice(0)) {
        if (owners.get(element) === id) element.style.viewTransitionName = '';
      }
    };

    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const keys = (back ? [from, to] : [to]).map(({ url }) => pageKey(url.pathname));
    const source = still ? null : findCarried(keys);
    if (source) name(source.element, 'carry');

    return new Promise((resolve) => {
      const transition = segue(
        async () => {
          resolve();
          try {
            await navigation.complete;
          } catch {
            return; // the navigation was cancelled: the page hasn't changed
          }
          // SvelteKit can keep the same element for the next page
          clear();
          if (still) return;

          if (!back) {
            const heading = document.querySelector(rise);
            if (heading) name(heading, 'carry-heading');
          }
          if (source) {
            const found = findCarried([source.key], { onScreen: false });
            const above = found ? picturesAbove(found) : [];
            await decoded(found?.element, above, decodeTimeout);
            const target = findCarried([source.key]);
            if (target && above.every((image) => image.complete)) name(target.element, 'carry');
          }
        },
        { back }
      );
      // Skipped transitions (a second click, a hidden tab) reject `ready`
      transition?.ready?.catch(() => {});
      transition?.finished?.then(clear, clear);
    });
  };
}

/** '/work/a/' and '/work/a' are the same page. */
export function pageKey(path) {
  return path.replace(/\/+$/, '') || '/';
}

/** The first element marked for one of the keys, trying the keys in order. */
export function findCarried(keys, { onScreen = true } = {}) {
  const marked = [...document.querySelectorAll('[data-carry]')];
  for (const key of keys) {
    for (const mark of marked) {
      if (!mark.dataset.carry || pageKey(mark.dataset.carry) !== key) continue;
      const element = mark.dataset.carrySelect ? mark.querySelector(mark.dataset.carrySelect) : mark;
      if (element && (!onScreen || isOnScreen(element))) return { element, key, mark };
    }
  }
  return null;
}

function isOnScreen(element) {
  const box = element.getBoundingClientRect();
  return (
    box.width > 0 &&
    box.height > 0 &&
    box.bottom > 0 &&
    box.right > 0 &&
    box.top < window.innerHeight &&
    box.left < window.innerWidth
  );
}

/**
 * Pictures before this one in the same container (data-carry-select). Until they
 * load they may have no height, and then the picture looks higher up the page
 * than it is about to be: it would be carried out of sight.
 */
function picturesAbove({ element, mark }) {
  if (element === mark) return [];
  const images = [...mark.querySelectorAll('img')];
  return images.slice(0, Math.max(0, images.indexOf(element)));
}

/** Wait for the picture and those above it, but never hold the page up for long. */
function decoded(element, above, timeout) {
  const image = element?.matches('img') ? element : element?.querySelector('img');
  const images = image ? [...above, image] : above;
  if (!images.length) return;
  // A lazy picture waits for the page to be drawn, which waits for this
  for (const each of images) each.loading = 'eager';
  return Promise.race([
    Promise.all(images.map((each) => each.decode().catch(() => {}))),
    new Promise((resolve) => setTimeout(resolve, timeout))
  ]);
}

let holds = 0;
let scrollBefore = '';

function holdScroll(root) {
  if (holds++ === 0) {
    scrollBefore = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
  }
  return () => {
    if (--holds === 0) root.style.scrollBehavior = scrollBefore;
  };
}
