// Try the Notion connection without running the forms server.
//
//   npm run notion:check
//
// Asks for the Notion token and the database's link, shows which columns
// will be filled, and (if you say yes) adds one test row through the same
// code the live server uses. The token is not shown, saved or sent
// anywhere except to Notion.

"use strict";

const readline = require("node:readline");
const lib = require("../pb_hooks/forms/lib.js");
const handler = require("../pb_hooks/forms/handler.js");
const makeConfig = require("../pb_hooks/forms/config.js");

// The database's ID is the 32 characters before any "?v=" in its link.
function databaseId(link) {
  const id = String(link).split("?")[0].replace(/-/g, "").match(/[0-9a-f]{32}(?![0-9a-f])/gi);
  return id ? id[id.length - 1] : "";
}

async function send(req, fetchFn) {
  const res = await fetchFn(req.url, { method: req.method, headers: req.headers, body: req.body || undefined });
  return { statusCode: res.status, json: await res.json().catch(() => ({})) };
}

const REASONS = {
  401: "Notion doesn't recognise that token. Copy it again.",
  404: "Notion can't find that database, or it isn't shared with the connection. Open it in Notion, ••• → Connections → add the connection.",
};

async function check({ siteId, token, link, confirm, print, fetchFn }) {
  const site = makeConfig(() => "").sites[siteId];
  if (!site || !site.notion) throw new Error(`"${siteId}" has no notion block in config.js`);
  const fail = (res) => new Error(REASONS[res.statusCode] || `Notion answered ${res.statusCode}: ${res.json.message || ""}`);

  const id = databaseId(link);
  if (!id) throw new Error("That doesn't look like a link to a Notion database.");
  const db = await send(lib.notionRequest("GET", "databases/" + id, token), fetchFn);
  if (db.statusCode !== 200) throw fail(db);
  const source = (db.json.data_sources || [])[0];
  if (!source) throw new Error("That database has no data source.");

  const columns = await send(lib.notionColumnsRequest(token, source.id), fetchFn);
  if (columns.statusCode !== 200) throw fail(columns);

  const sample = {
    email: "test@example.com",
    phone: "01234 567890",
    message: "This is a test from the website. Delete it.",
    source: "Website form",
    received: new Date().toISOString(),
    booking: new Date().toISOString(),
  };
  const built = lib.notionPage({ dataSourceId: source.id, schema: columns.json.properties, columns: site.notion.columns, title: "TEST enquiry", values: sample, body: [] });
  print(`\nDatabase: ${source.name || id}`);
  print(`Columns that will be filled: ${built.filled.join(", ")}`);
  if (built.skipped.length) print(`No matching column (still written inside the page where it matters): ${built.skipped.join(", ")}`);
  print(`\nFor Coolify:\n  ${site.notion.dataSourceEnv}=${source.id}\n  ${site.notion.tokenEnv}=the token you just used`);

  if (!(await confirm())) return { dataSourceId: source.id, added: false };
  // The same page the live form makes, including the message in its body.
  const page = lib.notionPage({ dataSourceId: source.id, schema: columns.json.properties, columns: site.notion.columns, title: "TEST enquiry", values: { ...sample, booking: "" }, body: [sample.message, `Sent from the contact form on the ${site.name} website.`] });
  const res = await send(lib.notionPageRequest(token, page.page), fetchFn);
  if (res.statusCode !== 200) throw fail(res);
  print(`\nAdded. Open it: ${res.json.url}`);
  return { dataSourceId: source.id, added: true };
}

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer.trim());
    });
    // Stop the token being echoed as it is typed or pasted.
    if (hidden) rl._writeToOutput = () => {};
  });
}

if (require.main === module) {
  (async () => {
    const siteId = process.argv[2] || "brickhouse";
    const token = await ask("Notion token (it won't show): ", { hidden: true });
    const link = await ask("Link to the database: ");
    await check({
      siteId,
      token,
      link,
      fetchFn: fetch,
      print: console.log,
      confirm: async () => /^y/i.test(await ask("\nAdd one test row now? (y/n) ")),
    });
  })().catch((err) => {
    console.error("\n" + err.message);
    process.exit(1);
  });
}

module.exports = { check, databaseId };
