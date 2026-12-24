import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { carryTransitions, findCarried, pageKey } from '@thoughtfox/toolkit/motion/carry.js';

// Just enough of a browser: elements with a box, one document, and a view
// transition that runs its update and then waits to be finished by the test.
const element = ({ carry, select, top = 100, height = 200, inner } = {}) => ({
  dataset: { ...(carry && { carry }), ...(select && { carrySelect: select }) },
  style: { viewTransitionName: '' },
  getBoundingClientRect: () => ({ top, bottom: top + height, left: 0, right: 300, width: 300, height }),
  matches: () => false,
  querySelector: () => inner ?? null,
  querySelectorAll: () => []
});

// A photo in an article: how far down it sits depends on the photos above it.
const photo = ({ top = 100, loads = true } = {}) => {
  const image = element();
  image.matches = () => true;
  image.complete = false;
  image.getBoundingClientRect = () => {
    const y = typeof top === 'function' ? top() : top;
    return { top: y, bottom: y + 200, left: 0, right: 300, width: 300, height: 200 };
  };
  image.decode = () => (loads ? Promise.resolve().then(() => void (image.complete = true)) : new Promise(() => {}));
  return image;
};
const article = (images, picked) => {
  const mark = element({ carry: '/work/a', select: 'img', inner: picked });
  mark.querySelectorAll = () => images;
  return mark;
};

let page;
let transitions;
let reduced;
let root;

const originals = {};
const stub = (name, value) => {
  originals[name] = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
};

beforeEach(() => {
  page = { carried: [], heading: null };
  transitions = [];
  reduced = false;
  root = { dataset: {}, style: { scrollBehavior: '' } };
  stub('window', { innerHeight: 800, innerWidth: 1200 });
  stub('matchMedia', () => ({ matches: reduced }));
  stub('document', {
    documentElement: root,
    querySelectorAll: () => page.carried,
    querySelector: () => page.heading,
    startViewTransition: ({ update, types }) => {
      let finish;
      const transition = {
        types,
        ready: Promise.resolve(),
        finished: new Promise((resolve) => (finish = resolve)),
        updated: Promise.resolve().then(update)
      };
      transitions.push({ ...transition, finish });
      return transition;
    }
  });
});

afterEach(() => {
  for (const [name, descriptor] of Object.entries(originals)) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
});

const go = (from, to, { delta, complete = Promise.resolve() } = {}) => ({
  from: { url: new URL(from, 'https://example.com') },
  to: { url: new URL(to, 'https://example.com') },
  delta,
  complete
});

test('a trailing slash makes no difference to which page a picture belongs to', () => {
  assert.equal(pageKey('/work/a/'), '/work/a');
  assert.equal(pageKey('/work/a'), '/work/a');
  assert.equal(pageKey('/'), '/');
});

test('only the picture for that page is picked, and only when it is on screen', () => {
  const a = element({ carry: '/work/a/' });
  const b = element({ carry: '/work/b/' });
  page.carried = [a, b];
  assert.equal(findCarried(['/work/b']).element, b);
  assert.equal(findCarried(['/work/c']), null);

  page.carried = [element({ carry: '/work/a', top: 900 })];
  assert.equal(findCarried(['/work/a']), null);
  assert.ok(findCarried(['/work/a'], { onScreen: false }));
});

test('data-carry-select picks an element inside, and a page without one carries nothing', () => {
  const picture = element();
  page.carried = [element({ carry: '/work/a', select: 'img', inner: picture })];
  assert.equal(findCarried(['/work/a']).element, picture);
  page.carried = [element({ carry: '/work/a', select: 'img' })];
  assert.equal(findCarried(['/work/a']), null);
});

test('forward: names the clicked card, then the new picture and heading, then tidies up', async () => {
  const card = element({ carry: '/work/a' });
  const other = element({ carry: '/work/b' });
  const hero = element({ carry: '/work/a' });
  page.carried = [other, card];
  const navigate = carryTransitions();

  let arrive;
  const complete = new Promise((resolve) => (arrive = resolve));
  const ready = navigate(go('/work', '/work/a', { complete }));
  assert.equal(card.style.viewTransitionName, 'carry');
  assert.equal(other.style.viewTransitionName, '');
  assert.equal(root.dataset.nav, 'forward');
  await ready;

  const heading = element();
  page = { carried: [hero], heading };
  arrive();
  await transitions[0].updated;
  assert.equal(card.style.viewTransitionName, '');
  assert.equal(hero.style.viewTransitionName, 'carry');
  assert.equal(heading.style.viewTransitionName, 'carry-heading');

  transitions[0].finish();
  await transitions[0].finished;
  await null;
  assert.equal(hero.style.viewTransitionName, '');
  assert.equal(heading.style.viewTransitionName, '');
});

test('back: carries the picture to the card it came from and leaves the heading still', async () => {
  const hero = element({ carry: '/work/a' });
  const card = element({ carry: '/work/a' });
  const heading = element();
  page.carried = [hero];
  await carryTransitions()(go('/work/a', '/work', { delta: -1 }));
  page = { carried: [element({ carry: '/work/b' }), card], heading };
  await transitions[0].updated;
  assert.deepEqual(transitions[0].types, ['backwards']);
  assert.equal(root.dataset.nav, 'back');
  assert.equal(card.style.viewTransitionName, 'carry');
  assert.equal(heading.style.viewTransitionName, '');
});

test('back to a card that has scrolled off the screen carries nothing', async () => {
  const card = element({ carry: '/work/a', top: 2000 });
  page.carried = [element({ carry: '/work/a' })];
  await carryTransitions()(go('/work/a', '/work', { delta: -1 }));
  page = { carried: [card], heading: null };
  await transitions[0].updated;
  assert.equal(card.style.viewTransitionName, '');
});

test('a photo that the ones above push off the screen is not carried', async () => {
  const first = photo();
  // Near the top until the first photo has loaded, then well below the window
  const picked = photo({ top: () => (first.complete ? 1400 : 300) });
  page.carried = [element({ carry: '/work/a' })];
  await carryTransitions()(go('/work', '/work/a'));
  page = { carried: [article([first, picked], picked)], heading: null };
  await transitions[0].updated;
  assert.equal(first.loading, 'eager');
  assert.equal(picked.style.viewTransitionName, '');
});

test('a photo is carried once the ones above it have loaded, and not if they are slow', async () => {
  for (const loads of [true, false]) {
    const first = photo({ loads });
    const picked = photo({ top: 300 });
    transitions = [];
    page = { carried: [element({ carry: '/work/a' })], heading: null };
    await carryTransitions({ decodeTimeout: 5 })(go('/work', '/work/a'));
    page = { carried: [article([first, picked], picked)], heading: null };
    await transitions[0].updated;
    assert.equal(picked.style.viewTransitionName, loads ? 'carry' : '');
  }
});

test('reduced motion: no picture and no heading is named', async () => {
  reduced = true;
  const card = element({ carry: '/work/a' });
  const hero = element({ carry: '/work/a' });
  const heading = element();
  page.carried = [card];
  await carryTransitions()(go('/work', '/work/a'));
  assert.equal(card.style.viewTransitionName, '');
  page = { carried: [hero], heading };
  await transitions[0].updated;
  assert.equal(hero.style.viewTransitionName, '');
  assert.equal(heading.style.viewTransitionName, '');
});

test('smooth scrolling is off until the new page has landed, even if it never does', async () => {
  root.style.scrollBehavior = 'smooth';
  let fail;
  const complete = new Promise((_, reject) => (fail = reject));
  const card = element({ carry: '/work/a' });
  page.carried = [card];
  await carryTransitions()(go('/work', '/work/a', { complete }));
  assert.equal(root.style.scrollBehavior, 'auto');
  fail(new Error('navigation aborted'));
  await transitions[0].updated;
  assert.equal(root.style.scrollBehavior, 'smooth');
});

test('an interrupted transition does not clear the name the next one is using', async () => {
  const hero = element({ carry: '/work/a' });
  page.carried = [element({ carry: '/work/a' })];
  const navigate = carryTransitions();
  await navigate(go('/work', '/work/a'));
  page.carried = [hero];
  await transitions[0].updated;
  assert.equal(hero.style.viewTransitionName, 'carry');

  // Back straight away: the browser finishes the first one early
  navigate(go('/work/a', '/work', { delta: -1, complete: new Promise(() => {}) }));
  transitions[0].finish();
  await transitions[0].finished;
  await null;
  assert.equal(hero.style.viewTransitionName, 'carry');
});

test('a link to a place on the same page is left alone', () => {
  assert.equal(carryTransitions()(go('/#about', '/#contact')), undefined);
  assert.equal(root.dataset.nav, undefined);
});

test('without view transitions it navigates, with the direction still recorded', () => {
  delete document.startViewTransition;
  assert.equal(carryTransitions()(go('/work', '/work/a')), undefined);
  assert.equal(root.dataset.nav, 'forward');
});
