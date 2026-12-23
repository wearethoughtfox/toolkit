#!/usr/bin/env node
// Compare each page of a site with the fields Sveltia CMS offers for it.
//
//   node cms-check.js root                             build, then check
//   node cms-check.js root --no-build                  check the build on disk
//   node cms-check.js root --url=https://example.com   check a running site
//
// It reports four things and changes nothing:
//   1. stored content the config doesn't declare, which Sveltia drops on save
//   2. fields in a different order from the page
//   3. fields whose text shows on no page
//   4. text on a page that no field holds
//
// No browser and no server: pages rendered at request time are rendered here,
// from the site's own build. Sites, page addresses and ignored text come from
// sites.json.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import yaml from 'js-yaml';
import { buildReader, pageKey, serverReader, sitemapKeys } from './orphans.js';

// ---------------------------------------------------------------- text

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

const decode = (text) =>
	text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
		if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? ' ';
		const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
		return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
	});

/** Words only, so that quotes, dashes and case never decide a match. */
export const words = (text) =>
	decode(String(text))
		.normalize('NFKC')
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();

const INLINE = new Set(
	'a abbr b bdi br cite code data del dfn em i ins kbd mark q s small span strong sub sup time u var wbr'.split(' ')
);
const TAG = /<!--[\s\S]*?-->|<!doctype[^>]*>|<(\/?)([a-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;

/**
 * An HTML page as runs of text, in order. Inline tags stay inside a run and
 * every other tag ends one. Svelte's comments vanish without a trace, because
 * they can sit in the middle of a word. Scripts go too: SvelteKit puts the
 * page's data in one, which would make every field look shown.
 */
export function pageText(html) {
	const source = String(html).replace(/<(script|style|template|svg|noscript)\b[\s\S]*?<\/\1\s*>/gi, '');
	const runs = [];
	const head = [];
	let where = 'outside';
	let hasMain = false;
	let buffer = '';
	let last = 0;
	let afterLink = false;
	let afterInline = false;
	const add = (raw, kind) => {
		const text = decode(raw).replace(/\s+/g, ' ').trim();
		if (words(text)) runs.push({ text, words: words(text), kind, where });
	};
	const flush = () => {
		if (where === 'head') head.push(words(buffer));
		else add(buffer, 'text');
		buffer = '';
	};
	for (const match of source.matchAll(TAG)) {
		const between = source.slice(last, match.index);
		buffer += between;
		last = match.index + match[0].length;
		if (between.trim()) afterLink = false;
		if (!match[2]) continue;
		const tag = match[2].toLowerCase();
		const closing = match[1] === '/';
		// Two links with nothing between them are two buttons, not one phrase.
		if (tag === 'a' && !closing && afterLink) flush();
		afterLink = tag === 'a' && closing;
		if (!INLINE.has(tag)) flush();
		// Two labels side by side are separate words, however tightly they are written.
		else if (tag === 'br' || (!closing && !between && afterInline)) buffer += ' ';
		else if (closing && /\p{Ll}$/u.test(buffer) && /^\p{Lu}/u.test(source.slice(last, last + 2))) buffer += ' ';
		afterInline = closing && INLINE.has(tag);
		const attribute = (name) =>
			match[3].match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'))?.slice(1).find((v) => v != null);
		if (tag === 'head') where = closing ? 'outside' : 'head';
		if (tag === 'main') {
			where = closing ? 'outside' : 'main';
			hasMain = true;
		}
		if (closing) continue;
		if (tag === 'meta') head.push(words(attribute('content') ?? ''));
		for (const name of ['alt', 'aria-label', 'placeholder', 'title']) {
			const value = attribute(name);
			if (value) add(value, 'attribute');
		}
	}
	buffer += source.slice(last);
	flush();
	// A page with no <main> is all content.
	if (!hasMain) for (const run of runs) run.where = 'main';
	return { runs, head };
}

/** Markdown (or plain text) as the runs it will become on the page. */
export function markdownRuns(source) {
	return String(source)
		// Tags inside code are text.
		.replace(/(`{3,})[\s\S]*?\1|`[^`\n]+`/g, (code) => code.replaceAll('<', '&lt;').replaceAll('>', '&gt;'))
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
		.replace(/!\[([^\]]*)\]\([^)]*\)(\{[^}]*\})?/g, '\n\n$1\n\n')
		.replace(/\[([^\]]*)\]\([^)]*\)(\{[^}]*\})?/g, '$1')
		.replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
		.replace(/<\/?([a-z][\w-]*)\b[^>]*>/gi, (_, tag) => (INLINE.has(tag.toLowerCase()) ? '' : '\n\n'))
		.replace(/^[ \t]*(#{1,6}|>|[-*+]|\d+[.)])[ \t]+/gm, '\n\n')
		.replace(/\\\n| {2,}\n/g, '\n')
		.replace(/(\*\*|__|~~|`)/g, '')
		.replace(/(^|\W)[*_](?=\S)|(\S)[*_](?=\W|$)/gm, '$1$2')
		.split(/\n\s*\n/)
		.map(words)
		.filter(Boolean);
}

const contains = (haystack, needle) => ` ${haystack} `.includes(` ${needle} `);

const DATED = /\b(19|20)\d\d\b/;
const DATE_WORDS =
	/\b(\d+(st|nd|rd|th)?|mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?|sun|(mon|tues|wednes|thurs|fri|satur|sun)day|jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?|am|pm|gmt|bst)\b/g;

// ---------------------------------------------------------------- fields

const PROSE = new Set(['string', 'text', 'markdown', 'richtext']);
const CHOICE = new Set(['select', 'relation']);
const TECHNICAL = /^(href|url|link|slug|permalink|variant|id|icon|shape|class|colou?r|layout)$|_(href|url|link|slug|id)$/i;
const ADDRESS = /^(\/|#|https?:|mailto:|tel:)\S*$/i;

const IMAGE = /^\S+\.(jpe?g|png|gif|webp|avif|svg)$/i;

const isObject = (value) => value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);
const widgetOf = (field) => field.widget ?? 'string';

/** What one list item is made of, for each of the three ways Sveltia writes a list. */
function itemFields(field, item) {
	if (field.types) {
		const type = field.types.find((t) => t.name === item?.[field.typeKey ?? 'type']);
		return [{ name: field.typeKey ?? 'type', widget: 'hidden' }, ...(type?.fields ?? [])];
	}
	return field.fields;
}

/**
 * Every value under a list of fields: `path` names the field ('steps[].heading'),
 * `runs` is its text as the page would show it.
 */
export function leaves(fields, data, prefix = '') {
	const out = [];
	const visit = (field, value, at) => {
		if (value == null || value === '') return;
		const widget = widgetOf(field);
		if (widget === 'hidden') return;
		if (Array.isArray(value)) {
			for (const item of value) {
				const inner = itemFields(field, item);
				if (inner && isObject(item)) out.push(...leaves(inner, item, `${at}[].`));
				else if (field.field) visit(field.field, item, `${at}[]`);
				else if (typeof item === 'string')
					out.push({ path: at, kind: CHOICE.has(widget) ? 'choice' : 'prose', runs: markdownRuns(item) });
			}
		} else if (isObject(value)) {
			const inner = itemFields(field, value);
			if (inner) out.push(...leaves(inner, value, `${at}.`));
		} else if (CHOICE.has(widget) || typeof value === 'number') {
			out.push({ path: at, kind: 'choice', runs: [words(value)].filter(Boolean) });
		} else if (PROSE.has(widget) && typeof value === 'string') {
			if (TECHNICAL.test(field.name) || ADDRESS.test(value) || IMAGE.test(value)) return;
			if (!words(value).replace(DATE_WORDS, '').trim() && DATED.test(value)) return;
			out.push({ path: at, kind: 'prose', runs: markdownRuns(value) });
		}
	};
	for (const field of fields ?? []) visit(field, data?.[field.name], prefix + field.name);
	return out;
}

/** Stored keys the config doesn't declare. Sveltia drops these when the entry is saved. */
export function undeclared(fields, data, prefix = '') {
	const out = [];
	if (!isObject(data)) return out;
	const byName = new Map((fields ?? []).map((f) => [f.name, f]));
	for (const [key, value] of Object.entries(data)) {
		const field = byName.get(key);
		if (!field) {
			if (typeof value !== 'string' || value.trim()) out.push(prefix + key);
			continue;
		}
		if (widgetOf(field) === 'hidden') continue;
		for (const item of Array.isArray(value) ? value : [value]) {
			const inner = itemFields(field, item);
			if (inner) out.push(...undeclared(inner, item, `${prefix}${key}${Array.isArray(value) ? '[]' : ''}.`));
		}
	}
	return [...new Set(out)];
}

// ---------------------------------------------------------------- order

/** Where some text sits in the runs, or -1 when it is missing or there twice. */
function placeOf(text, runs) {
	const at = (test) => runs.flatMap((run, i) => (test(run.words) ? [i] : []));
	const exact = at((w) => w === text);
	const found = exact.length ? exact : at((w) => contains(w, text));
	return found.length === 1 ? found[0] : -1;
}

/** Indexes of the longest run of non-decreasing numbers: the fields already in order. */
function inOrder(numbers) {
	const best = numbers.map(() => 1);
	const from = numbers.map(() => -1);
	let end = 0;
	numbers.forEach((n, i) => {
		for (let j = 0; j < i; j++)
			if (numbers[j] <= n && best[j] + 1 > best[i]) {
				best[i] = best[j] + 1;
				from[i] = j;
			}
		if (best[i] > best[end]) end = i;
	});
	const keep = new Set();
	for (let i = end; i >= 0 && numbers.length; i = from[i]) keep.add(i);
	return keep;
}

/**
 * The fewest fields that would have to move for the form to follow the page,
 * at every level: sections on the page, and fields inside a section. A field
 * whose text is missing from the page, or there more than once, isn't judged.
 * Nor is one that feeds the search result (`head`), which sits at the top of a
 * form by custom, or an image description, which nobody sees on the page.
 * Returns every field it could judge, with `moved` on the ones out of place.
 */
export function placements(fields, data, { runs, head = [] }, prefix = '') {
	const out = [];
	if (!isObject(data)) return out;
	const placed = [];
	for (const field of fields ?? []) {
		const spots = leaves([field], data)
			.filter((leaf) => leaf.kind === 'prose')
			.flatMap((leaf) => leaf.runs)
			.filter((text) => !head.some((h) => contains(h, text)))
			.map((text) => placeOf(text, runs))
			.filter((i) => i >= 0);
		if (spots.length) placed.push({ name: field.name, at: Math.min(...spots) });
	}
	const keep = inOrder(placed.map((p) => p.at));
	const onPage = [...placed].sort((a, b) => a.at - b.at);
	placed.forEach((p, i) => {
		const spot = onPage.indexOf(p);
		const where = spot ? `after ${onPage[spot - 1].name}` : `before ${onPage[1]?.name}`;
		out.push({ path: prefix + p.name, moved: !keep.has(i), where });
	});
	for (const field of fields ?? []) {
		const value = data[field.name];
		if (widgetOf(field) === 'hidden') continue;
		for (const item of Array.isArray(value) ? value : [value]) {
			const inner = itemFields(field, item);
			if (inner) out.push(...placements(inner, item, { runs, head }, `${prefix}${field.name}${Array.isArray(value) ? '[]' : ''}.`));
		}
	}
	return out;
}

// ---------------------------------------------------------------- text nobody can edit

/**
 * The words in a run of text that no field accounts for, or '' when the fields
 * cover all of it. `part` is true when a field supplies at least half.
 */
export function unowned(run, pool) {
	const none = { left: '', part: false };
	if (!run.replace(DATE_WORDS, '').trim() || pool.some((text) => contains(text, run))) return none;
	let rest = ` ${run} `;
	for (const text of pool) if (text && rest.includes(` ${text} `)) rest = rest.replaceAll(` ${text} `, ' | ');
	const covered = rest.includes('|');
	const left = rest.replaceAll('|', ' ').replace(DATE_WORDS, '').replace(/\s+/g, ' ').trim();
	// A lone letter beside a field is a marker, such as v for vegetarian.
	if (!left || (covered && left.split(' ').every((w) => w.length === 1))) return none;
	return { left, part: covered && left.length * 2 <= run.length };
}

// ---------------------------------------------------------------- a site's content

function parseEntry(file, format) {
	const source = readFileSync(file, 'utf8');
	const kind = format ?? '';
	if (kind === 'json' || (!kind && file.endsWith('.json'))) return JSON.parse(source);
	if (kind === 'yaml' || kind === 'yml' || (!kind && /\.ya?ml$/.test(file))) return yaml.load(source) ?? {};
	if (kind.startsWith('toml') || kind.startsWith('json-')) throw new Error(`${file}: ${kind} is not supported`);
	const match = source.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/);
	return match ? { ...(yaml.load(match[1]) ?? {}), body: match[2] ?? '' } : { body: source };
}

const slugify = (text) =>
	String(text).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9_/]+/g, '-').replace(/^-|-$/g, '');

/** An entry's address. A post's {{slug}} is its slug field, or its file name without the date. */
function entryPage(pattern, name, data) {
	if (!pattern) return undefined;
	const filename = name.replace(/\.[^.]+$/, '');
	const slug = slugify(data.slug || filename.replace(/^\d{4}-\d{2}-\d{2}-/, ''));
	return pageKey(pattern.replaceAll('{{filename}}', filename).replaceAll('{{slug}}', slug));
}

/** Every form in the config, with the entries stored for it and their addresses. */
export function readContent(root, { pages = {} } = {}) {
	const config = yaml.load(readFileSync(path.join(root, 'static/admin/config.yml'), 'utf8'));
	const inSite = (file) => path.join(root, file.replace(/^\//, ''));
	const forms = [];
	for (const collection of config.collections ?? []) {
		for (const file of collection.files ?? []) {
			const pattern = pages[file.name] ?? file.preview_path;
			const entries = [];
			if (existsSync(inSite(file.file)))
				entries.push({
					name: file.file,
					data: parseEntry(inSite(file.file), file.format ?? collection.format),
					page: pattern && pageKey(pattern)
				});
			forms.push({ name: file.label ?? file.name, fields: file.fields, entries, unseen: [] });
		}
		if (!collection.folder) continue;
		const extension = `.${collection.extension ?? 'md'}`;
		const dir = inSite(collection.folder);
		const names = existsSync(dir) ? readdirSync(dir) : [];
		const pattern = pages[collection.name] ?? collection.preview_path;
		forms.push({
			name: collection.label ?? collection.name,
			fields: collection.fields,
			entries: names
				.filter((name) => name.endsWith(extension))
				.map((name) => {
					const data = parseEntry(path.join(dir, name), collection.format);
					return { name, data, page: entryPage(pattern, name, data) };
				}),
			unseen: names.filter((name) => /\.(md|markdown|mdx|svx)$/.test(name) && !name.endsWith(extension))
		});
	}
	return forms;
}

// ---------------------------------------------------------------- the check

/**
 * Checks a site's forms against its pages. getPage(key) returns HTML or null.
 * `listed` is every page to look for uneditable text on.
 */
export async function checkCms({ forms, listed = [], getPage, ignore = [] }) {
	const keys = [...new Set([...listed, ...forms.flatMap((f) => f.entries.map((e) => e.page)).filter(Boolean)])];
	const pages = new Map();
	const missing = [];
	for (const key of keys) {
		const html = await getPage(key);
		if (html == null) missing.push(key);
		else pages.set(key, pageText(html));
	}

	const all = forms.flatMap((form) => form.entries.flatMap((entry) => leaves(form.fields, entry.data)));
	const pool = [...new Set(all.flatMap((leaf) => leaf.runs))].sort((a, b) => b.length - a.length);
	const shownText = [...pages.values()].flatMap((p) => [...p.runs.map((r) => r.words), ...p.head]).join(' | ');

	const formReports = forms.map((form) => {
		const lost = [...new Set(form.entries.flatMap((entry) => undeclared(form.fields, entry.data)))];

		const moves = new Map();
		let compared = 0;
		for (const entry of form.entries) {
			const page = pages.get(entry.page);
			if (!page) continue;
			compared++;
			const runs = page.runs.filter((run) => run.where === 'main' && run.kind === 'text');
			for (const { path: at, moved, where } of placements(form.fields, entry.data, { runs, head: page.head })) {
				const known = moves.get(at) ?? { path: at, where, moved: 0, judged: 0 };
				if (moved && !known.moved) known.where = where;
				known.judged++;
				if (moved) known.moved++;
				moves.set(at, known);
			}
		}

		// A field counts as shown if any entry's text for it is on any page.
		const shown = new Map();
		for (const entry of form.entries)
			for (const leaf of leaves(form.fields, entry.data)) {
				// A bare number or time is usually reworded: 09:00 becomes 9.
				if (leaf.kind !== 'prose' || !leaf.runs.some((text) => /\p{L}/u.test(text))) continue;
				shown.set(leaf.path, shown.get(leaf.path) || leaf.runs.some((text) => contains(shownText, text)));
			}
		return {
			name: form.name,
			entries: form.entries.length,
			compared,
			lost,
			// A form serves every entry, so one odd page out of many isn't its fault.
			moves: [...moves.values()].filter((m) => m.moved && m.moved * 2 >= m.judged),
			unshown: [...shown].filter(([, yes]) => !yes).map(([at]) => at),
			unseen: form.unseen ?? []
		};
	});

	const skip = new Set(ignore.map(words));
	const found = new Map();
	const totals = new Map();
	for (const [key, page] of pages)
		for (const run of page.runs) {
			if (run.kind !== 'text' || skip.has(run.words)) continue;
			const { left, part } = unowned(run.words, pool);
			if (run.where === 'main') {
				const total = totals.get(key) ?? { all: 0, fixed: 0 };
				total.all++;
				if (left && !part) total.fixed++;
				totals.set(key, total);
			}
			if (!left) continue;
			// Grouped by what is left over, so 'Published: 14 May' and
			// 'Published: 2 June' are one finding.
			const group = part || DATED.test(run.words) ? left : run.words;
			const known = found.get(group) ?? { text: run.text, part, main: new Set(), outside: new Set() };
			known[run.where === 'main' ? 'main' : 'outside'].add(key);
			found.set(group, known);
		}

	const uneditable = { shared: [], pages: new Map() };
	for (const item of found.values()) {
		if (item.outside.size || item.main.size > 1) {
			uneditable.shared.push({ text: item.text, part: item.part, count: new Set([...item.main, ...item.outside]).size });
		} else {
			const [key] = item.main;
			if (!uneditable.pages.has(key)) uneditable.pages.set(key, []);
			uneditable.pages.get(key).push(item);
		}
	}
	return { forms: formReports, uneditable, totals, checked: [...pages.keys()], missing };
}

// ---------------------------------------------------------------- reading a build

/**
 * Reads pages from a SvelteKit build: the prerendered file where there is one,
 * otherwise by asking the built server for the page in this process.
 */
export async function siteReader(root) {
	const onDisk = buildReader(path.join(root, 'build'));
	const output = path.join(root, '.svelte-kit/output/server');
	let server;
	if (existsSync(path.join(output, 'index.js'))) {
		const load = (name) => import(pathToFileURL(path.join(output, name)).href);
		const { Server } = await load('index.js');
		const { manifest } = await load('manifest.js');
		server = new Server(manifest);
		await server.init({ env: process.env });
	}
	const ask = async (pathname) => {
		let url = new URL(pathname, 'http://localhost');
		for (let hop = 0; hop < 3; hop++) {
			const res = await server.respond(new Request(url), { getClientAddress: () => '127.0.0.1' });
			const next = res.headers.get('location');
			if (res.status >= 300 && res.status < 400 && next) {
				url = new URL(next, url);
				if (url.host !== 'localhost') return null;
				continue;
			}
			return res.ok ? res : null;
		}
		return null;
	};
	return {
		async page(key) {
			const html = await onDisk(key);
			if (html != null || !server) return html;
			const res = await ask(key);
			return res && (res.headers.get('content-type') ?? '').includes('html') ? res.text() : null;
		},
		async sitemap() {
			for (const file of ['build/sitemap.xml', 'build/prerendered/sitemap.xml'])
				if (existsSync(path.join(root, file))) return readFileSync(path.join(root, file), 'utf8');
			const res = server && (await ask('/sitemap.xml'));
			return res ? res.text() : null;
		}
	};
}

// ---------------------------------------------------------------- the report

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clip = (text, max = 90) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** The result as lines to print, and how many problems it holds. */
export function report(result, { all = false } = {}) {
	const lines = [];
	let problems = 0;
	const cap = all ? Infinity : 8;
	const list = (items, line) => {
		for (const item of items.slice(0, cap)) lines.push(`    ${line(item)}`);
		if (items.length > cap) lines.push(`    … and ${items.length - cap} more (--all shows them)`);
	};
	const section = (title, blocks) => {
		if (!blocks.length) return;
		lines.push('', title);
		for (const [name, items, line] of blocks) {
			problems += items.length;
			lines.push(`  ${name}`);
			list(items, line);
		}
	};
	const byForm = (key, line) => result.forms.filter((f) => f[key].length).map((f) => [f.name, f[key], (x) => line(x, f)]);

	section('LOST ON SAVE: stored, but not in the Sveltia config', byForm('lost', (at) => at));
	section('FILES SVELTIA CAN’T SEE: wrong file extension', byForm('unseen', (name) => name));
	section(
		'WRONG ORDER: Sveltia and the page disagree',
		byForm('moves', (move, form) => {
			return `${move.path}: on the page it comes ${move.where}${form.entries > 1 ? ` (${move.moved} of ${move.judged} times)` : ''}`;
		})
	);
	section('NOT SHOWN: a field whose text is on no page', byForm('unshown', (at) => at));

	const mark = (item) => `${item.part ? '(part) ' : ''}${clip(item.text)}`;
	const blocks = [];
	if (result.uneditable.shared.length)
		blocks.push([
			'Header, footer and text on several pages',
			result.uneditable.shared.sort((a, b) => b.count - a.count),
			(item) => `${mark(item)}  [${plural(item.count, 'page')}]`
		]);
	for (const [key, items] of result.uneditable.pages) {
		const { all: total, fixed } = result.totals.get(key);
		blocks.push([`${key}  (${fixed} of ${total} pieces of text have no field)`, items, mark]);
	}
	section('NOT EDITABLE: text on the page that no field holds', blocks);

	if (result.missing.length) {
		lines.push('', `NOT CHECKED: ${plural(result.missing.length, 'address', 'addresses')} returned no page`);
		list(result.missing, (key) => key);
	}
	return { lines, problems };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const here = path.dirname(fileURLToPath(import.meta.url));
	const { sites } = JSON.parse(readFileSync(path.join(here, 'sites.json'), 'utf8'));
	const args = process.argv.slice(2);
	const [name, ...extra] = args.filter((a) => !a.startsWith('--'));
	const url = args.find((a) => a.startsWith('--url='))?.slice(6).replace(/\/+$/, '');
	const site = sites.find((s) => s.name === name);
	if (!site || extra.length) {
		console.error('Usage: node cms-check.js <site> [--no-build] [--url=https://example.com] [--all]');
		console.error(`Sites: ${sites.map((s) => s.name).join(', ')}`);
		process.exit(1);
	}
	const root = path.resolve(here, site.dir);
	if (!existsSync(path.join(root, 'static/admin/config.yml'))) {
		console.error(`${name}: not checked, there is no static/admin/config.yml in ${root}`);
		process.exit(1);
	}
	if (!url && !args.includes('--no-build')) {
		console.log(`Building ${name}…`);
		const build = spawnSync('npm', ['run', 'build'], { cwd: root, encoding: 'utf8' });
		if (build.status !== 0) {
			console.error(`${build.stdout}\n${build.stderr}\n${name}: not checked, the build failed`);
			process.exit(1);
		}
	}
	let reader;
	if (url) {
		reader = {
			page: serverReader(url),
			sitemap: async () => {
				const res = await fetch(`${url}/sitemap.xml`);
				return res.ok ? res.text() : null;
			}
		};
	} else {
		// The built server resolves its files from the site's own folder.
		process.chdir(root);
		reader = await siteReader(root);
	}
	const forms = readContent(root, site.cms);
	const listed = sitemapKeys((await reader.sitemap()) ?? '');
	const result = await checkCms({ forms, listed: ['/', ...listed], getPage: reader.page, ignore: site.cms?.ignore });
	if (!result.checked.length) {
		console.error(`${name}: not checked, no page could be read. Build the site first.`);
		process.exit(1);
	}
	const { lines, problems } = report(result, { all: args.includes('--all') });
	console.log(`\n${name}: ${plural(result.checked.length, 'page')} checked against ${plural(forms.length, 'Sveltia form')}`);
	console.log(lines.join('\n'));
	console.log(`\n${problems ? `${plural(problems, 'thing')} to look at.` : 'Nothing to fix.'}`);
	process.exit(problems ? 1 : 0);
}
