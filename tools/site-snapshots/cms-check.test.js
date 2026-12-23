import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkCms, markdownRuns, pageText, placements, readContent, report, undeclared, unowned, words } from './cms-check.js';

const string = (name) => ({ name, widget: 'string' });
const object = (name, ...fields) => ({ name, widget: 'object', fields });
const main = (body, head = '') => `<html><head>${head}</head><body><main>${body}</main></body></html>`;
const texts = (html) => pageText(html).runs.map((run) => run.text);

const check = (fields, data, html, options = {}) =>
	checkCms({
		forms: [{ name: 'Home', fields, entries: [{ name: 'home.json', data, page: '/' }] }],
		getPage: async (key) => (key === '/' ? html : null),
		...options
	});

test('page data in a script does not count as text on the page', () => {
	assert.deepEqual(texts(main('<p>Shown</p><script>{"title":"Hidden away"}</script>')), ['Shown']);
});

test('Svelte comments and inline tags do not split a sentence', () => {
	assert.deepEqual(texts(main('<p>Move <strong>we<!---->ll</strong>, eat <a href="/">well</a>.</p>')), ['Move well, eat well.']);
});

test('two buttons side by side are two pieces of text', () => {
	assert.deepEqual(texts(main('<div><a href="/a">Book</a><!----> <a href="/b">Ask</a></div>')), ['Book', 'Ask']);
});

test('two labels side by side keep a gap between them', () => {
	assert.deepEqual(texts(main('<p><span>Previous</span><span>Winchester</span></p><p><span>Next</span>Tudor House</p>')), ['Previous Winchester', 'Next Tudor House']);
});

test('markdown matches the text it renders to', () => {
	const runs = markdownRuns('## A *fine* day\n\nSee [the **menu**](/menu) & stay.\n\n- one\n- two\n\nUse `<g>` tags');
	assert.deepEqual(runs, ['a fine day', 'see the menu stay', 'one', 'two', 'use g tags']);
});

test('only the section that moved is reported, not everything after it', () => {
	const names = ['hero', 'halves', 'featured', 'proof', 'outcomes', 'steps', 'story'];
	const fields = names.map(string);
	const data = Object.fromEntries(names.map((n) => [n, `Text for ${n}`]));
	const page = pageText(main(['hero', 'proof', 'halves', 'outcomes', 'steps', 'featured', 'story'].map((n) => `<p>Text for ${n}</p>`).join('')));
	const moved = placements(fields, data, page).filter((p) => p.moved);
	assert.deepEqual(
		moved.map((p) => [p.path, p.where]),
		[
			['featured', 'after steps'],
			['proof', 'after hero']
		]
	);
});

test('fields inside a section are checked against each other', () => {
	const page = pageText(main('<h2>The heading</h2><p>The body text</p><a>The button</a>'));
	const fields = [object('card', string('heading'), string('button'), string('body'))];
	const data = { card: { heading: 'The heading', button: 'The button', body: 'The body text' } };
	assert.equal(placements(fields, data, page).filter((p) => p.moved).length, 1);
});

test('text that is on the page twice does not decide the order', () => {
	const page = pageText(main('<p>Book now</p><p>Welcome in</p><p>Book now</p>'));
	const judged = placements([string('welcome'), string('cta')], { welcome: 'Welcome in', cta: 'Book now' }, page);
	assert.deepEqual(judged.map((p) => p.path), ['welcome']);
});

test('a stored field the config lacks is lost on save, at any depth', () => {
	const fields = [{ name: 'steps', widget: 'list', fields: [string('heading')] }, { name: 'old', widget: 'hidden' }];
	const data = { steps: [{ heading: 'One', cta: { label: 'Go' } }], old: { any: 1 }, extra: 'x', body: '\n' };
	assert.deepEqual(undeclared(fields, data), ['steps[].cta', 'extra']);
});

test('a field on no page is not shown, one used only in the head is', async () => {
	const fields = [string('title'), string('description'), string('intro')];
	const data = { title: 'Welcome in', description: 'For search', intro: 'Never printed' };
	const html = main('<h1>Welcome in</h1>', '<meta name="description" content="For search">');
	assert.deepEqual((await check(fields, data, html)).forms[0].unshown, ['intro']);
});

test('a time the page rewords is not called missing', async () => {
	const result = await check([string('opens')], { opens: '09:00' }, main('<p>Open from 9</p>'));
	assert.deepEqual(result.forms[0].unshown, []);
});

test('text typed into the page is not editable, and ignored text is left out', async () => {
	const html = main('<h1>Welcome in</h1><p>Typed into the code</p><p>Skip me</p>');
	const result = await check([string('title')], { title: 'Welcome in' }, html, { ignore: ['Skip me'] });
	assert.deepEqual(result.uneditable.pages.get('/').map((i) => i.text), ['Typed into the code']);
});

test('text from a hidden field is not editable', async () => {
	const result = await check([{ name: 'eyebrow', widget: 'hidden' }], { eyebrow: 'Cafe Root' }, main('<p>Cafe Root</p>'));
	assert.equal(result.uneditable.pages.get('/').length, 1);
});

test('dates, and fields joined together, count as editable', () => {
	assert.equal(unowned(words('16 January 2027'), []).left, '');
	assert.equal(unowned(words('Croissant v £4.50'), ['croissant']).left, '');
	assert.deepEqual(unowned(words('Get What You’re Given: find out'), [words('Get What You’re Given')]), { left: 'find out', part: true });
});

test('one odd page out of many does not make the form wrong', async () => {
	const fields = [string('intro'), string('note')];
	const entries = ['a', 'b', 'c'].map((n) => ({ name: n, page: `/${n}`, data: { intro: `Intro ${n} here`, note: `Note ${n} here` } }));
	const getPage = async (key) => {
		const n = key.slice(1);
		const order = n === 'a' ? ['Note', 'Intro'] : ['Intro', 'Note'];
		return main(order.map((w) => `<p>${w} ${n} here</p>`).join(''));
	};
	const result = await checkCms({ forms: [{ name: 'News', fields, entries }], getPage });
	assert.deepEqual(result.forms[0].moves, []);
});

test('a clean page has no problems, and an unread page is said so', async () => {
	const clean = await check([string('title')], { title: 'Welcome in' }, main('<h1>Welcome in</h1>'));
	assert.equal(report(clean).problems, 0);
	const unread = await check([string('title')], { title: 'Welcome in' }, null);
	assert.deepEqual(unread.missing, ['/']);
});

test('content is read as JSON or front matter, with an address for each entry', () => {
	const root = mkdtempSync(path.join(tmpdir(), 'cms-check-'));
	const write = (file, text) => {
		mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
		writeFileSync(path.join(root, file), text);
	};
	write(
		'static/admin/config.yml',
		`collections:
  - name: pages
    files:
      - { name: home, file: /content/home.json, preview_path: /, fields: [{ name: title }] }
      - { name: calls, file: content/calls.md, format: yaml-frontmatter, fields: [{ name: title }] }
  - name: blog
    folder: content/blog
    preview_path: /blog/{{slug}}/
    fields: [{ name: title }, { name: body, widget: markdown }]
`
	);
	write('content/home.json', '{"title":"Home"}');
	write('content/calls.md', '---\ntitle: Calls\n---\nHello');
	write('content/blog/2024-01-02-first-post.md', '---\ntitle: First\n---\nBody');
	write('content/blog/second.md', '---\ntitle: Second\nslug: The other one\n---\n');
	write('content/blog/old.markdown', 'x');
	const [home, calls, blog] = readContent(root, { pages: { calls: '/calls/' } });
	assert.deepEqual([home.entries[0].page, home.entries[0].data.title], ['/', 'Home']);
	assert.deepEqual([calls.entries[0].page, calls.entries[0].data.body], ['/calls', 'Hello']);
	assert.deepEqual(blog.entries.map((e) => e.page), ['/blog/first-post', '/blog/the-other-one']);
	assert.deepEqual(blog.unseen, ['old.markdown']);
});
