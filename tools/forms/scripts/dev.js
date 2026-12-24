// The whole form → Notion flow on this machine, with no accounts.
//
//   POCKETBASE_BIN=/path/to/pocketbase npm run dev
//
// Starts the real forms server (http://localhost:8090) and a pretend
// Notion (http://localhost:8091) that shows the rows it is sent. Everything
// is thrown away when it stops, and no email is sent.
//
// To post from Brick House's own pages, run that site on port 5181 with
// VITE_FORMS_URL=http://localhost:8090.

"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const SECRET = "local-secret";
const COLUMNS = {
  Name: { type: "title" },
  Email: { type: "email" },
  Notes: { type: "rich_text" },
  Source: { type: "select" },
  "First contact": { type: "date" },
  Appointment: { type: "date" },
  Status: { type: "status" },
};
const rows = [];

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const plain = (list) => (list || []).map((t) => t.text.content).join("");
const cell = (v) => {
  if (!v) return "";
  return v.email || (v.select && v.select.name) || (v.date && v.date.start) || plain(v.title || v.rich_text);
};

function table() {
  const names = Object.keys(COLUMNS);
  const body = rows.map(
    (r) =>
      `<tr>${names.map((n) => `<td>${n === "Status" ? "Not started" : esc(cell(r.properties[n]))}</td>`).join("")}</tr>` +
      `<tr><td colspan="${names.length}"><details><summary>Inside the page</summary><pre>${esc(r.children.map((b) => plain(b.paragraph.rich_text)).join("\n\n"))}</pre></details></td></tr>`,
  );
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Pretend Notion</title><meta http-equiv="refresh" content="3">
<style>body{font:16px/1.5 system-ui;margin:2rem;color:#222}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ddd;padding:.5rem;text-align:left;vertical-align:top}pre{white-space:pre-wrap;font:inherit}</style>
<h1>Pretend Notion: Clients</h1><p>Not the real Notion. ${rows.length} row(s). Updates every three seconds.</p>
<table><tr>${names.map((n) => `<th>${n}</th>`).join("")}</tr>${body.join("")}</table>
<form method="post" action="/pretend-booking"><p><button>Pretend someone booked on Cal.com</button></p></form></html>`;
}

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", async () => {
    const json = (status, value) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (req.url === "/v1/data_sources/local") return json(200, { properties: COLUMNS });
    if (req.url === "/v1/pages") {
      rows.unshift(JSON.parse(body));
      return json(200, { url: "http://localhost:8091/" });
    }
    if (req.url === "/pretend-booking" && req.method === "POST") {
      const start = new Date(Date.now() + 14 * 86400000);
      start.setUTCHours(10, 0, 0, 0);
      const event = JSON.stringify({
        triggerEvent: "BOOKING_CREATED",
        payload: {
          eventTitle: "Studio visit",
          startTime: start.toISOString(),
          additionalNotes: "Bringing a gilt frame",
          uid: crypto.randomUUID(),
          attendees: [{ name: "Ben Hart", email: "ben@example.com" }],
        },
      });
      const signature = crypto.createHmac("sha256", SECRET).update(event).digest("hex");
      const answer = await fetch("http://127.0.0.1:8090/api/forms/brickhouse/booking", {
        method: "POST",
        headers: { "content-type": "application/json", "x-cal-signature-256": signature },
        body: event,
      });
      console.log("booking:", answer.status);
      return res.writeHead(303, { location: "/" }).end();
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(table());
  });
});

const data = fs.mkdtempSync(path.join(os.tmpdir(), "forms-dev-"));
server.listen(8091, "127.0.0.1", () => {
  const pb = spawn(
    process.env.POCKETBASE_BIN || "pocketbase",
    [
      "serve",
      "--http=127.0.0.1:8090",
      `--dir=${data}`,
      `--hooksDir=${ROOT}/pb_hooks`,
      `--migrationsDir=${ROOT}/pb_migrations`,
      "--automigrate=false",
    ],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        FORMS_DEMO: "1",
        FORMS_NOTIFY_BRICKHOUSE: "", // never send real email from here
        NOTION_API_URL: "http://127.0.0.1:8091",
        NOTION_TOKEN_BRICKHOUSE: "local",
        NOTION_DATA_SOURCE_BRICKHOUSE: "local",
        CAL_WEBHOOK_SECRET_BRICKHOUSE: SECRET,
        FORMS_RATE_LIMIT_MAX: "50",
      },
    },
  );
  const stop = () => {
    pb.kill();
    fs.rmSync(data, { recursive: true, force: true });
    process.exit();
  };
  pb.on("exit", stop);
  pb.on("error", (err) => {
    console.error(err.code === "ENOENT" ? "PocketBase not found. Set POCKETBASE_BIN to its path." : err.message);
    process.exit(1);
  });
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  console.log("Pretend Notion: http://localhost:8091   Forms: http://localhost:8090");
});
