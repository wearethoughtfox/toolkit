import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSite, findOrphans, linkedPaths, pageKey, sitemapKeys } from './orphans.js';

const sitemap = (...paths) =>
	`<?xml version="1.0" encoding="UTF-8"?><urlset>${paths
		.map((p) => `<loc>https://www.example.com${p}</loc>`)
		.join('')}</urlset>`;

/** A site as a map of page key to HTML. */
const reader = (pages) => async (key) => (key in pages ? pages[key] : null);

const links = (...paths) => paths.map((p) => `<a href="${p}">x</a>`).join('');

test('a page in the sitemap that nothing links to is an orphan', async () => {
	const result = await findOrphans({
		xml: sitemap('/', '/studio/', '/studio/slaithwaite/'),
		getPage: reader({
			'/': links('/studio/'),
			'/studio': links('/'),
			'/studio/slaithwaite': links('/')
		})
	});
	assert.deepEqual(result.orphans, ['/studio/slaithwaite']);
	assert.deepEqual(result.unreadable, []);
});

test('a link from the sitemap page does not rescue an orphan, and says so', async () => {
	const result = await findOrphans({
		xml: sitemap('/', '/studio/', '/studio/slaithwaite/', '/lost/', '/sitemap/'),
		getPage: reader({
			'/': links('/studio/', '/sitemap/'),
			'/studio': links('/'),
			'/sitemap': links('/', '/studio/', '/studio/slaithwaite/')
		})
	});
	assert.deepEqual(result.orphans, ['/studio/slaithwaite', '/lost']);
	assert.deepEqual(result.sitemapOnly, ['/studio/slaithwaite']);
	assert.deepEqual(result.unreadable, []);
});

test('two pages that link only to each other are both orphans', async () => {
	const result = await findOrphans({
		xml: sitemap('/', '/a/', '/b/'),
		getPage: reader({ '/': links('/'), '/a': links('/b/'), '/b': links('/a/') })
	});
	assert.deepEqual(result.orphans, ['/a', '/b']);
});

test('a canonical link does not rescue a page, and nor does a self-link', async () => {
	const result = await findOrphans({
		xml: sitemap('/', '/hidden/'),
		getPage: reader({
			'/': '<link rel="canonical" href="https://www.example.com/hidden/">',
			'/hidden': '<a href="/hidden/">this page</a>'
		})
	});
	assert.deepEqual(result.orphans, ['/hidden']);
});

test('slash and .html spellings are the same page', async () => {
	const result = await findOrphans({
		xml: sitemap('/', '/about/'),
		getPage: reader({ '/': links('about.html'), '/about': '' })
	});
	assert.deepEqual(result.orphans, []);
});

test('a page reached only through a deeper page still counts', async () => {
	const result = await findOrphans({
		xml: sitemap('/', '/a/', '/a/b/', '/a/b/c/'),
		getPage: reader({ '/': links('/a/'), '/a': links('/a/b/'), '/a/b': links('/a/b/c/'), '/a/b/c': '' })
	});
	assert.deepEqual(result.orphans, []);
});

test('a page that cannot be read is still reached, and the gap is reported', async () => {
	const result = await findOrphans({
		xml: sitemap('/', '/timetable/'),
		getPage: reader({ '/': links('/timetable/') })
	});
	assert.deepEqual(result.orphans, []);
	assert.deepEqual(result.unreadable, ['/timetable']);
});

test('relative hrefs resolve against the page they sit on', () => {
	assert.deepEqual(linkedPaths('<a href="reformer">x</a>', '/studio'), ['/studio/reformer']);
	assert.deepEqual(linkedPaths('<a href="../eat">x</a>', '/studio/reformer'), ['/studio/eat']);
});

test('other hosts, other schemes, fragments and files are not links to pages', () => {
	const html = [
		'<a href="https://instagram.com/x">x</a>',
		'<a href="mailto:hello@example.com">x</a>',
		'<a href="tel:+441484000000">x</a>',
		'<a href="#main">x</a>',
		'<a href="/menu.pdf">x</a>',
		'<a href="/sitemap.xml">x</a>'
	].join('');
	assert.deepEqual(linkedPaths(html, '/'), []);
});

test('hrefs are read whatever the quoting, attribute order or case', () => {
	const html = `<a class="dim" HREF='/a/' data-x="1">x</a><a href=/b/ >x</a><a\n  href="/c/"\n  rel="next">x</a>`;
	assert.deepEqual(linkedPaths(html, '/').sort(), ['/a', '/b', '/c']);
});

test('query strings and hashes do not make a second page', () => {
	assert.deepEqual(linkedPaths('<a href="/news/?page=2">x</a><a href="/news/#top">x</a>', '/'), ['/news']);
});

test('page keys and sitemap locs meet on one spelling', () => {
	assert.equal(pageKey('/'), '/');
	assert.equal(pageKey('index.html'), '/');
	assert.equal(pageKey('/about/index.html'), '/about');
	assert.equal(pageKey('/about.html'), '/about');
	assert.equal(pageKey('/about/'), '/about');
	assert.deepEqual(sitemapKeys(sitemap('/', '/a/', '/a')), ['/', '/a']);
	assert.deepEqual(sitemapKeys('<loc>/relative/</loc>'), ['/relative']);
});

test('an unreadable home page is reported as an unchecked site, not as 100% orphans', async () => {
	const result = await findOrphans({ xml: sitemap('/', '/a/', '/b/'), getPage: reader({ '/a': '' }) });
	assert.equal(result.walked, false);
	assert.deepEqual(result.orphans, []);
	assert.deepEqual(result.unreadable, ['/']);
});

test('a link written out in full to the site\'s own domain is not another site', async () => {
	const result = await findOrphans({
		xml: sitemap('/', '/about/'),
		getPage: reader({ '/': '<a href="https://www.example.com/about/">x</a>', '/about': '' })
	});
	assert.deepEqual(result.orphans, []);
});

// --url mode, with fetch stubbed: the real thing needs a server running.
test('crawling a running site fetches the sitemap, tries both slash spellings and ignores non-HTML', async () => {
	const pages = {
		'/sitemap.xml': { type: 'application/xml', body: sitemap('/', '/about/', '/feed/', '/hidden/') },
		'/': { type: 'text/html; charset=utf-8', body: '<a href="/about/">x</a><a href="/feed/">x</a>' },
		'/about/': { type: 'text/html', body: '' },
		// Served, but not a page: it must not be read as one, and it is still reached.
		'/feed/': { type: 'application/rss+xml', body: '<a href="/hidden/">x</a>' }
	};
	const asked = [];
	const realFetch = globalThis.fetch;
	globalThis.fetch = async (url) => {
		const { pathname } = new URL(url);
		asked.push(pathname);
		const page = pages[pathname];
		if (!page) return { ok: false, status: 404, headers: new Headers(), text: async () => '' };
		return { ok: true, status: 200, headers: new Headers({ 'content-type': page.type }), text: async () => page.body };
	};
	try {
		const result = await checkSite({ origin: 'http://localhost:5206' });
		assert.equal(result.walked, true);
		assert.deepEqual(result.orphans, ['/hidden']);
		assert.deepEqual(result.unreadable, ['/feed']);
		// '/about' with no slash is tried first, then '/about/'
		assert.ok(asked.includes('/about') && asked.includes('/about/'), asked.join(' '));
	} finally {
		globalThis.fetch = realFetch;
	}
});

test('a sitemap a running site will not serve stops the check with a clear error', async () => {
	const realFetch = globalThis.fetch;
	globalThis.fetch = async () => ({ ok: false, status: 502, headers: new Headers(), text: async () => '' });
	try {
		await assert.rejects(() => checkSite({ origin: 'http://localhost:5206' }), /sitemap\.xml returned 502/);
	} finally {
		globalThis.fetch = realFetch;
	}
});
