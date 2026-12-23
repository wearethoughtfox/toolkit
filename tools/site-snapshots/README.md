# Site snapshots

Screenshots every page of each site at 375, 768 and 1280px, so a change (a toolkit bump, a CSS refactor, a palette swap) can be checked by looking at what moved, not by clicking around.

Each run builds the site, serves the build, crawls from `/` (plus `sitemap.xml` and any `paths` in `sites.json`), freezes animations and lazy images, and takes full-page screenshots.

## Use

Take a baseline before you change anything:

```bash
npm run baseline -- brickhouse
```

Make the change, then compare:

```bash
npm run compare -- brickhouse
```

Open `output/report.html`. It shows before, after and a difference image (changed pixels in red) for every screenshot that moved, plus pages that appeared or disappeared. When the changes are what you meant, take a new baseline.

Leave out the site name to run every site. Other options:

- `--no-build` serves the existing build instead of rebuilding
- `--url=http://localhost:5173` uses a server that's already running (one site only)
- `node snap.js diff brickhouse` re-runs only the comparison and report

## Sites

Listed in `sites.json` with their folder and a port. The folders are relative to this one and assume the toolkit sits beside the sites in `CSS-course-picalli/`. The starter entry is the toolkit's own `playground/`. Add `paths` for pages nothing links to.

Root builds content from PocketBase when `PB_URL` is set. Take the baseline and the comparison with the same setting, or content changes will show up as design changes.

## Orphan pages

`orphans.js` answers a different question: does anything on the site link to each page the sitemap lists?

```bash
npm run orphans
npm run orphans -- ashbright
```

Google reaches a page by following a link to it. A page that sits in `sitemap.xml` with nothing pointing at it leans entirely on the sitemap, and no visitor is carried to it either. The check walks the `<a href>` links breadth-first from `/` and reports every sitemap entry the walk never reaches. Reachability, not an inbound-link count: two pages that link only to each other are both orphans, and a `<link rel="canonical">` doesn't count as a link.

Links on the site's own `/sitemap` page don't count either. That page links to everything, so it would hide every orphan. A page only it links to is still reported, marked "only the sitemap page links to it": link it from the page it belongs on.

It reads the HTML in each site's `build/`, so there's no browser and no server, and it runs in Claude's sandbox. It reports only, and exits 1 when it finds an orphan, so a check can fail on one. `/about`, `/about/` and `/about.html` are one page, whichever way the adapter spells it, and a link written out in full to the site's own domain counts as an internal link. A relative href resolves as though the page's URL ends in a slash, which is how these sites are served.

Pages rendered at request time aren't in the build. Where the home page itself isn't there — Root, which renders most of its pages at request time — the walk has nowhere to start, the site is reported as not checked, and no page is called an orphan, because every one of them would look like one. Start the site and crawl that instead:

```bash
(cd ../../../root-pilates-cafe && npm run build && PORT=5206 node build/index.js)
```

```bash
node orphans.js root --url=http://localhost:5206
```

A site you name on the command line and the check can't read is a failure too: it exits 1 rather than passing because there was nothing to look at.

A page can be unlinked on purpose — a print sheet, a page handed out by its URL. Decide case by case whether to link it from a page it belongs on or drop it from the sitemap; the check keeps no list of exceptions.

`npm test` runs its tests (`orphans.test.js`): a true orphan, a page only the sitemap page links to, an island of two pages, a page linked only by its canonical, the slash and `.html` spellings, an unreadable home page, and `--url` against a stubbed server.

## Sveltia check

`cms-check.js` compares each page with the fields Sveltia offers for it.

```bash
npm run cms -- root
```

It builds the site, reads every page and reports:

- **Lost on save:** content stored in a file but missing from `static/admin/config.yml`. Sveltia drops it the next time someone saves.
- **Files Sveltia can't see:** a post with the wrong file extension.
- **Wrong order:** the fewest fields that would have to move for the form to follow the page. It looks at the sections on a page and at the fields inside a section.
- **Not shown:** a field whose text is on no page.
- **Not editable:** text on a page that no field holds. "(part)" means a field supplies some of it and the rest is in the code.

It changes nothing, and exits 1 when it finds something. It needs no browser and no server: a page rendered at request time is rendered from the build, so it runs in Claude's sandbox.

- `--no-build` checks the build on disk
- `--all` prints every finding, not the first eight in each group
- `--url=https://example.com` checks a running site against the config and content on this machine

In `sites.json`, `cms.pages` gives the address of each form by its name in the config, such as `"blog": "/blog/{{slug}}/"`. Use `{{filename}}` where the site's address is the file name. A `preview_path` in the config does the same job, so Root needs no entry. `cms.ignore` is a list of texts to leave out, for words you mean to keep in the code.

What it can't judge:

- A field whose text is missing from the page, or there twice, has no place, so its order isn't checked. Nor are image descriptions, or fields that also feed the search result.
- "Not shown" can be right for now: a field for an offer you have hidden, or one that only appears on some dates.
- A few lines with code or unusual Markdown are reported as not editable when they are.

## Notes

- It uses the Microsoft Edge installed on the Mac, not a browser downloaded by Playwright. For Playwright's own Chromium, run `npx playwright install chromium` and set `SNAP_BROWSER=chromium`. Take a baseline and its comparison with the same browser, or font rendering will show up as changes.
- Run it from your own terminal. Claude's sandbox can't start servers or Chromium, so it can't take the screenshots itself; it can run `diff` and read the report.
- If `npm install` complains about root-owned files in `~/.npm`, either run `sudo chown -R 501:20 ~/.npm` once, or add `--cache "$TMPDIR/npm-cache"`.
- `output/` is git-ignored. Baselines are local to this machine.
