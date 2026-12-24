// Tests for the Notion step, the Cal.com booking route and the
// notion:check script, with a fake Notion in place of the real one.
// Run: npm test

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const lib = require("../pb_hooks/forms/lib.js");
const handler = require("../pb_hooks/forms/handler.js");
const makeConfig = require("../pb_hooks/forms/config.js");
const { check, databaseId } = require("../scripts/notion-check.js");

const SECRET = "cal-secret";
const sign = (text, secret = SECRET) => crypto.createHmac("sha256", secret).update(text).digest("hex");

// Columns as April might have them: the title isn't called "Name", one
// column has a different case, and there are some we know nothing about.
const COLUMNS = {
  Client: { type: "title" },
  "email address": { type: "email" },
  Notes: { type: "rich_text" },
  Source: { type: "select" },
  "First contact": { type: "date" },
  Appointment: { type: "date" },
  Status: { type: "status" },
  Invoice: { type: "files" },
};

// A Notion that checks what the real one checks: 2000 characters a piece,
// 100 pieces, and only columns that exist, in the right shape.
function fakeNotion(columns = COLUMNS, opts = {}) {
  const calls = [];
  const pages = [];
  const bad = (message) => ({ statusCode: 400, json: { code: "validation_error", message } });
  const text = (list) => list.length <= 100 && list.every((t) => t.text.content.length <= 2000 && t.text.content.isWellFormed());
  const answer = (r) => {
    calls.push(r);
    if (opts.throws) throw new Error("timeout");
    if (opts.status) return { statusCode: opts.status, json: { code: opts.code } };
    assert.equal(r.headers.authorization, "Bearer ntn_test");
    assert.equal(r.headers["notion-version"], "2025-09-03");
    if (r.method === "GET" && r.url.endsWith("/v1/data_sources/ds-1")) return { statusCode: 200, json: { properties: columns } };
    if (r.method === "GET" && /\/v1\/databases\/[0-9a-f]{32}$/.test(r.url)) {
      return { statusCode: 200, json: { data_sources: [{ id: "ds-1", name: "Clients" }] } };
    }
    if (r.method === "POST" && r.url.endsWith("/v1/pages")) {
      const page = JSON.parse(r.body);
      for (const [name, value] of Object.entries(page.properties)) {
        if (!columns[name]) return bad(`${name} is not a property that exists`);
        if (Object.keys(value)[0] !== columns[name].type) return bad(`${name} has the wrong type`);
        const list = value.title || value.rich_text;
        if (list && !text(list)) return bad(`${name} is too long`);
      }
      if (!page.children.every((b) => text(b.paragraph.rich_text))) return bad("body is too long");
      pages.push(page);
      return { statusCode: 200, json: { url: "https://www.notion.so/row-" + pages.length } };
    }
    return { statusCode: 404, json: { code: "object_not_found" } };
  };
  return { answer, calls, pages };
}

function setup(notion, env = {}) {
  const all = {
    FORMS_NOTIFY_BRICKHOUSE: "studio@brickhouse.example",
    NOTION_TOKEN_BRICKHOUSE: "ntn_test",
    NOTION_DATA_SOURCE_BRICKHOUSE: "ds-1",
    CAL_WEBHOOK_SECRET_BRICKHOUSE: SECRET,
    ...env,
  };
  const calls = { saved: [], mail: [], logs: [] };
  const getenv = (name) => all[name] || "";
  const deps = {
    config: makeConfig(getenv), // the real config, so Brick House's own block is tested
    getenv,
    now: () => "2026-12-24T11:30:00.000Z",
    signatureMatches: (text, secret, signature) => sign(text, secret) === signature,
    saveSubmission: (s) => calls.saved.push(s) && "rec" + calls.saved.length,
    sendMail: (m) => calls.mail.push(m),
    httpSend: notion.answer,
    log: { info: (...a) => calls.logs.push(a), error: (...a) => calls.logs.push(a) },
  };
  return { deps, calls };
}

const enquiry = (body) => ({
  siteId: "brickhouse",
  formId: "contact",
  rawBody: { name: "Ann Lee", email: "ann@example.com", message: "Can you clean a portrait?", "bot-field": "", ...body },
  contentType: "application/x-www-form-urlencoded",
  accept: "text/html",
  origin: "https://brickhouse.wearethoughtfox.com",
});

const bodyText = (page) => page.children.map((b) => b.paragraph.rich_text.map((t) => t.text.content).join("")).join("\n");

test("an enquiry becomes a row, matched to the columns that exist", () => {
  const notion = fakeNotion();
  const { deps, calls } = setup(notion);
  const res = handler.handleForm(enquiry(), deps);
  assert.equal(res.status, 303);
  assert.equal(notion.pages.length, 1);
  const { parent, properties } = notion.pages[0];
  assert.deepEqual(parent, { type: "data_source_id", data_source_id: "ds-1" });
  assert.equal(properties.Client.title[0].text.content, "Ann Lee");
  assert.deepEqual(properties["email address"], { email: "ann@example.com" });
  assert.deepEqual(properties.Source, { select: { name: "Website form" } });
  assert.deepEqual(properties["First contact"], { date: { start: "2026-12-24T11:30:00.000Z" } });
  assert.equal(properties.Appointment, undefined);
  assert.equal(properties.Status, undefined, "Notion sets the default status itself");
  assert.match(bodyText(notion.pages[0]), /Can you clean a portrait\?/);
  assert.match(calls.mail[0].text, /Added to Notion: https:\/\/www\.notion\.so\/row-1/);
});

test("every column but the title renamed: the message still arrives", () => {
  const notion = fakeNotion({ Whoever: { type: "title" }, Zzz: { type: "email" } });
  const { deps } = setup(notion);
  assert.equal(handler.handleForm(enquiry(), deps).status, 303);
  assert.deepEqual(Object.keys(notion.pages[0].properties), ["Whoever"]);
  assert.match(bodyText(notion.pages[0]), /Can you clean a portrait\?/);
});

test("a known name with a type we can't fill is left alone", () => {
  const notion = fakeNotion({ Name: { type: "title" }, Email: { type: "relation" } });
  const { deps } = setup(notion);
  handler.handleForm(enquiry(), deps);
  assert.deepEqual(Object.keys(notion.pages[0].properties), ["Name"]);
});

test("a 5000-character message, with emoji on the cut, arrives whole", () => {
  const notion = fakeNotion();
  const { deps } = setup(notion);
  const message = ("x".repeat(1999) + "🎨").repeat(2) + "y".repeat(998);
  assert.equal(message.length, 5000);
  handler.handleForm(enquiry({ message }), deps);
  assert.equal(notion.pages.length, 1);
  assert.ok(bodyText(notion.pages[0]).startsWith(message));
  assert.equal(notion.pages[0].properties.Notes.rich_text.map((t) => t.text.content).join(""), message);
});

for (const [name, opts, says] of [
  ["down", { throws: true }, /timeout/],
  ["refusing the token", { status: 401, code: "unauthorized" }, /401 unauthorized/],
  ["not shared", { status: 404, code: "object_not_found" }, /404 object_not_found/],
]) {
  test(`Notion ${name}: the visitor is thanked, the message kept, the email says so`, () => {
    const { deps, calls } = setup(fakeNotion(COLUMNS, opts));
    const res = handler.handleForm(enquiry(), deps);
    assert.equal(res.status, 303);
    assert.equal(calls.saved.length, 1);
    assert.match(calls.mail[0].text, /NOT added to Notion/);
    assert.match(calls.mail[0].text, says);
    assert.ok(!JSON.stringify([calls.logs, calls.mail]).includes("ntn_test"), "the token is never logged or emailed");
  });
}

test("spam and refused posts never reach Notion", () => {
  const notion = fakeNotion();
  const { deps } = setup(notion);
  handler.handleForm(enquiry({ "bot-field": "x" }), deps);
  handler.handleForm(enquiry({ email: "nope" }), deps);
  handler.handleForm({ ...enquiry(), origin: "https://evil.example" }, deps);
  assert.equal(notion.calls.length, 0);
});

test("without the env vars nothing is sent and the email doesn't mention Notion", () => {
  const notion = fakeNotion();
  const { deps, calls } = setup(notion, { NOTION_TOKEN_BRICKHOUSE: "" });
  assert.equal(handler.handleForm(enquiry(), deps).status, 303);
  assert.equal(notion.calls.length, 0);
  assert.doesNotMatch(calls.mail[0].text, /Notion/);
});

// ── Cal.com ──

const EVENT = {
  triggerEvent: "BOOKING_CREATED",
  payload: {
    title: "Studio visit between April and Ben Hart",
    eventTitle: "Studio visit",
    startTime: "2027-06-01T09:00:00Z",
    additionalNotes: "Bringing a gilt frame",
    uid: "abc123",
    attendees: [{ name: "Ben Hart", email: "ben@example.com", timeZone: "Europe/London" }],
  },
};
const booking = (event, signature) => {
  const rawText = typeof event === "string" ? event : JSON.stringify(event);
  return { siteId: "brickhouse", rawText, signature: signature ?? sign(rawText) };
};

test("a booking becomes a row, in UK time", () => {
  const notion = fakeNotion();
  const { deps, calls } = setup(notion);
  const res = handler.handleBooking(booking(EVENT), deps);
  assert.equal(res.status, 200);
  const { properties } = notion.pages[0];
  assert.equal(properties.Client.title[0].text.content, "Ben Hart");
  assert.deepEqual(properties.Appointment, { date: { start: "2027-06-01T09:00:00Z" } });
  assert.deepEqual(properties.Source, { select: { name: "Website booking" } });
  assert.match(bodyText(notion.pages[0]), /Studio visit, Tuesday 1 June 2027, 10:00 \(UK time\)/);
  assert.equal(calls.saved[0].form, "booking");
  assert.equal(calls.mail.length, 0, "Cal.com has already emailed the studio");
});

test("a booking Notion refuses is kept and emailed", () => {
  const { deps, calls } = setup(fakeNotion(COLUMNS, { throws: true }));
  assert.equal(handler.handleBooking(booking(EVENT), deps).status, 200);
  assert.equal(calls.saved.length, 1);
  assert.match(calls.mail[0].text, /NOT added to Notion/);
  assert.match(calls.mail[0].text, /Ben Hart/);
});

test("forged, unsigned and unsecured bookings are refused", () => {
  const { deps, calls } = setup(fakeNotion());
  assert.equal(handler.handleBooking(booking(EVENT, "0".repeat(64)), deps).status, 401);
  assert.equal(handler.handleBooking(booking(EVENT, ""), deps).status, 401);
  assert.equal(handler.handleBooking(booking(EVENT, "no-secret-provided"), deps).status, 401);
  assert.equal(handler.handleBooking({ ...booking(EVENT), siteId: "robertocarroll" }, deps).status, 404);
  assert.equal(handler.handleBooking({ ...booking(EVENT), siteId: "constructor" }, deps).status, 404);
  const off = setup(fakeNotion(), { CAL_WEBHOOK_SECRET_BRICKHOUSE: "" });
  assert.equal(handler.handleBooking(booking(EVENT, sign(JSON.stringify(EVENT), "")), off.deps).status, 503);
  assert.equal(calls.saved.length + off.calls.saved.length, 0);
});

test("other Cal.com messages are accepted and ignored; broken ones refused", () => {
  const { deps, calls } = setup(fakeNotion());
  assert.deepEqual(handler.handleBooking(booking({ triggerEvent: "PING" }), deps).json, { ok: true, ignored: true });
  assert.equal(handler.handleBooking(booking({ ...EVENT, triggerEvent: "BOOKING_CANCELLED" }), deps).json.ignored, true);
  assert.equal(handler.handleBooking(booking("not json"), deps).status, 400);
  assert.equal(handler.handleBooking(booking({ triggerEvent: "BOOKING_CREATED" }), deps).status, 400);
  assert.equal(calls.saved.length, 0);
});

test("ukTime agrees with the real time zone rules, including the clock changes", () => {
  const real = (iso) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
    return `${p.weekday} ${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute} (UK time)`;
  };
  for (let t = Date.UTC(2026, 11, 1); t < Date.UTC(2031, 0, 1); t += 3600000) {
    const iso = new Date(t).toISOString();
    assert.equal(lib.ukTime(iso), real(iso));
  }
});

// ── npm run notion:check ──

test("notion:check finds the database from its link and adds one row", async () => {
  const link = "https://www.notion.so/brickhouse/Clients-0123456789abcdef0123456789abcdef?v=ffffffffffffffffffffffffffffffff";
  assert.equal(databaseId(link), "0123456789abcdef0123456789abcdef");
  const notion = fakeNotion();
  const lines = [];
  const fetchFn = async (url, o) => {
    const r = notion.answer({ url, ...o });
    return { status: r.statusCode, json: async () => r.json };
  };
  const base = { siteId: "brickhouse", token: "ntn_test", link, print: (l) => lines.push(l), fetchFn };
  assert.equal((await check({ ...base, confirm: async () => false })).added, false);
  assert.equal(notion.pages.length, 0);
  const out = await check({ ...base, confirm: async () => true });
  assert.deepEqual(out, { dataSourceId: "ds-1", added: true });
  assert.equal(notion.pages.length, 1);
  assert.match(lines.join("\n"), /Client, email address, Notes, Source, First contact, Appointment/);
  assert.ok(!lines.join("\n").includes("ntn_test"), "the token is never printed");
});
