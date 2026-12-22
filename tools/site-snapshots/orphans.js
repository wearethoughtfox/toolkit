#!/usr/bin/env node
// Find the pages sitemap.xml lists that nothing on the site links to.
//
//   node orphans.js [site ...]                        read the build on disk
//   node orphans.js root --url=http://localhost:5206  crawl a server that's running
//
// Google reaches a page by following a link to it. A page that sits in the
// sitemap with no link pointing at it is one submission away from invisible,
// and no visitor is carried to it either. This walks the links from '/' and
// reports every sitemap entry the walk never reaches.
//
// It reports and changes nothing, and exits 1 when it finds an orphan or can't
// check a site you named, so a check can fail on one. Links on the site's own
// /sitemap page don't count: it links to everything, so it would hide every
// orphan there is. Sites and folders come from sites.json. No browser: it reads the HTML as built, so it runs anywhere
// Node does.

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKIP_EXT = /\.(pdf|jpe?g|png|gif|webp|avif|svg|xml|txt|json|zip|mp4|webm|mp3|ics|css|js)$/i;

// The host the walk pretends it is on, so that root-relative and relative
// hrefs resolve with new URL. A site's own production host is added from the
// sitemap, so a link written out in full isn't mistaken for another site.
const LOCAL = 'site.invalid';

/**
 * One key per page, so that a sitemap's absolute production URL, Ashbright's
 * 'about.html' and WATF's 'about/index.html' all land on the same page.
 */
export function pageKey(pathname) {
	let p = String(pathname ?? '/').split(/[?#]/)[0];
	if (!p.startsWith('/')) p = `/${p}`;
	p = p.replace(/\/index\.html$/i, '/').replace(/\.html$/i, '');
	return p.length > 1 ? p.replace(/\/+$/, '') || '/' : '/';
}

const unescapeHtml = (text) =>
	text
		.replaceAll('&amp;', '&')
		.replaceAll('&#38;', '&')
		.replaceAll('&quot;', '"')
		.replaceAll('&#39;', "'");

/**
 * The pages an HTML page links to, as keys. Only <a href> counts: a canonical
 * <link> would otherwise make every page link to itself. Self-links, other
 * hosts, other schemes (mailto:, tel:) and files are left out.
 *
 * A relative href resolves as though the page's own URL ends in a slash, which
 * is how these sites are served; on a site with no trailing slashes a href
 * like '../x' would resolve one level too deep. The sites write their links
 * root-relative, so nothing turns on it today.
 */
export function linkedPaths(html, fromKey = '/', { origins = new Set() } = {}) {
	const base = `http://${LOCAL}${fromKey === '/' ? '/' : `${fromKey}/`}`;
	const keys = new Set();
	for (const match of String(html).matchAll(/<a\b[^>]*?\bhref\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi)) {
		let raw = match[1].trim();
		if (raw.startsWith('"') || raw.startsWith("'")) raw = raw.slice(1, -1);
		raw = unescapeHtml(raw.trim());
		if (!raw || raw.startsWith('#')) continue;
		let url;
		try {
			url = new URL(raw, base);
		} catch {
			continue;
		}
		if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
		if (url.host !== LOCAL && !origins.has(url.host)) continue;
		if (SKIP_EXT.test(url.pathname)) continue;
		const key = pageKey(url.pathname);
		if (key !== fromKey) keys.add(key);
	}
	return [...keys];
}

/** The pages a sitemap lists, as keys. */
export function sitemapKeys(xml) {
	const keys = new Set();
	for (const match of String(xml).matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)) {
		const text = unescapeHtml(match[1]);
		try {
			keys.add(pageKey(new URL(text).pathname));
		} catch {
			keys.add(pageKey(text));
		}
	}
	return [...keys];
}

/** The hosts a sitemap's URLs sit on: the site's own, written out in full. */
export function sitemapOrigins(xml) {
	const hosts = new Set();
	for (const match of String(xml).matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)) {
		try {
			hosts.add(new URL(unescapeHtml(match[1])).host);
		} catch {
			// a relative loc has no host
		}
	}
	return hosts;
}

/**
 * Walks the links breadth-first from `start` and compares what it reaches
 * against the sitemap. Reachability, not an inbound-link count: two pages that
 * link only to each other are still orphans.
 *
 * getPage(key) returns the page's HTML, or null when it can't be read. A page
 * that can't be read is still reached — a link to it is a link — but the links
 * on it are unknown, so `unreadable` says how complete the walk was. With the
 * start page itself unreadable the walk never began: `walked` is false and no
 * page is called an orphan, because every one of them would look like one.
 *
 * The readable sitemap page is reached like any other, but the links on it are
 * kept out of the walk. An orphan it does list is also in `sitemapOnly`.
 */
export async function findOrphans({ xml, getPage, start = '/', sitemapPage = '/sitemap' }) {
	const listed = sitemapKeys(xml);
	const origins = sitemapOrigins(xml);
	const startKey = pageKey(start);
	const reached = new Set([startKey]);
	const queue = [startKey];
	const unreadable = [];
	const sitemapKey = pageKey(sitemapPage);
	let onSitemapPage = new Set();
	while (queue.length) {
		const key = queue.shift();
		const html = await getPage(key);
		if (html == null) {
			unreadable.push(key);
			continue;
		}
		if (key === sitemapKey) {
			onSitemapPage = new Set(linkedPaths(html, key, { origins }));
			continue;
		}
		for (const next of linkedPaths(html, key, { origins })) {
			if (!reached.has(next)) {
				reached.add(next);
				queue.push(next);
			}
		}
	}
	const walked = !unreadable.includes(startKey);
	const orphans = walked ? listed.filter((key) => !reached.has(key)) : [];
	return {
		listed,
		walked,
		reached: [...reached],
		orphans,
		sitemapOnly: orphans.filter((key) => onSitemapPage.has(key)),
		unreadable
	};
}

/** Reads pages from a build folder: `about.html`, `about/index.html`, and a node build's `prerendered/`. */
export function buildReader(root) {
	const roots = [root, path.join(root, 'prerendered')].filter((dir) => existsSync(dir));
	return async (key) => {
		const rel = key === '/' ? '' : key.slice(1);
		const names = rel ? [`${rel}/index.html`, `${rel}.html`] : ['index.html'];
		for (const base of roots) {
			for (const name of names) {
				const file = path.resolve(base, name);
				if (!file.startsWith(path.resolve(base) + path.sep)) continue;
				if (existsSync(file)) return readFile(file, 'utf8');
			}
		}
		return null;
	};
}

/** Reads pages from a running server, trying both slash spellings. */
export function serverReader(origin) {
	return async (key) => {
		for (const url of key === '/' ? [`${origin}/`] : [origin + key, `${origin + key}/`]) {
			try {
				const res = await fetch(url, { redirect: 'follow' });
				if (!res.ok) continue;
				if (!(res.headers.get('content-type') ?? '').includes('html')) continue;
				return await res.text();
			} catch {
				// try the other spelling
			}
		}
		return null;
	};
}

async function readSitemap({ dir, origin }) {
	if (origin) {
		const res = await fetch(`${origin}/sitemap.xml`);
		if (!res.ok) throw new Error(`${origin}/sitemap.xml returned ${res.status}`);
		return res.text();
	}
	if (!existsSync(dir)) throw new Error(`no build folder at ${dir}`);
	for (const file of [path.join(dir, 'sitemap.xml'), path.join(dir, 'prerendered', 'sitemap.xml')]) {
		if (existsSync(file)) return readFile(file, 'utf8');
	}
	throw new Error(`no sitemap.xml in ${dir} — build the site first`);
}

/** Checks one site, either a build folder or a running server. */
export async function checkSite({ dir, origin }) {
	const xml = await readSitemap({ dir, origin });
	const getPage = origin ? serverReader(origin) : buildReader(dir);
	return { ...(await findOrphans({ xml, getPage })), origin };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
	const here = path.dirname(fileURLToPath(import.meta.url));
	const config = JSON.parse(await readFile(path.join(here, 'sites.json'), 'utf8'));
	const args = process.argv.slice(2);
	const flags = Object.fromEntries(
		args
			.filter((a) => a.startsWith('--'))
			.map((a) => {
				const [k, v] = a.slice(2).split('=');
				return [k, v ?? true];
			})
	);
	const names = args.filter((a) => !a.startsWith('--'));

	if (flags.help) {
		console.log('Usage: node orphans.js [site ...] [--url=http://localhost:5206]');
		console.log('Sites:', config.sites.map((s) => s.name).join(', '));
		process.exit(0);
	}
	const unknown = names.filter((n) => !config.sites.some((s) => s.name === n));
	if (unknown.length) {
		console.error(`Unknown site: ${unknown.join(', ')}`);
		process.exit(1);
	}
	const sites = names.length ? config.sites.filter((s) => names.includes(s.name)) : config.sites;
	const origin = flags.url ? String(flags.url).replace(/\/+$/, '') : undefined;
	if (origin && sites.length !== 1) {
		console.error('--url needs exactly one site name');
		process.exit(1);
	}

	let found = 0;
	const checked = [];
	const skipped = [];
	for (const site of sites) {
		const dir = path.resolve(here, site.dir, 'build');
		let result;
		try {
			result = await checkSite({ dir, origin });
		} catch (error) {
			skipped.push(site.name);
			console.log(`\n${site.name}: not checked — ${error.message}`);
			continue;
		}
		const { listed, orphans, sitemapOnly, unreadable, walked } = result;
		if (!walked) {
			skipped.push(site.name);
			console.log(
				origin
					? `\n${site.name}: ${listed.length} pages in the sitemap, not checked — ${origin}/ didn't return HTML, so the walk had nowhere to start.`
					: `\n${site.name}: ${listed.length} pages in the sitemap, not checked — the home page isn't in the build, so the walk had nowhere to start.`
			);
			if (!origin) {
				console.log(`  Rendered at request time? Build it, start it, and crawl that instead:`);
				console.log(`    (cd ${site.dir} && npm run build && PORT=${site.port} node build/index.js)`);
				console.log(`    node orphans.js ${site.name} --url=http://localhost:${site.port}`);
			}
			continue;
		}
		checked.push(site.name);
		console.log(`\n${site.name}: ${listed.length} pages in the sitemap, ${orphans.length} nothing links to`);
		for (const key of orphans) {
			console.log(`  orphan   ${key}${sitemapOnly.includes(key) ? '  (only the sitemap page links to it)' : ''}`);
		}
		if (unreadable.length) {
			console.log(`  ${unreadable.length} linked page(s) could not be read, so the walk stopped there:`);
			for (const key of unreadable.slice(0, 10)) console.log(`    unread ${key}`);
			if (unreadable.length > 10) console.log(`    … and ${unreadable.length - 10} more`);
			if (!origin) console.log('  Rendered at request time? Crawl the running site with --url.');
		}
		found += orphans.length;
	}

	const tally = [
		found ? `${found} orphaned page(s) in ${checked.length} site(s)` : `no orphans in ${checked.length} site(s)`,
		skipped.length ? `${skipped.length} not checked: ${skipped.join(', ')}` : null
	]
		.filter(Boolean)
		.join('; ');
	console.log(`\n${tally[0].toUpperCase()}${tally.slice(1)}.`);
	if (found) console.log('Link each orphan from a page it belongs on, or drop it from the sitemap.');
	// A site you named and couldn't check is a failure too: the gate shouldn't
	// pass just because there was nothing to look at.
	process.exit(found || (names.length && skipped.length) ? 1 : 0);
}
