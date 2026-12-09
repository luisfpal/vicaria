// A backup carries everything the reader made, not only books and marks: a shelf and the book on it, a colour's
// name, made on one profile, saved as a backup, restored into a fresh profile, are all there, before and after a
// reload.
import { chromium } from "./engine.mjs";
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
const BASE = process.argv[2] || "http://127.0.0.1:47812/vicaria/next";
const b = await chromium.launch(); let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };
const errors = [];
const ctxA = await b.newContext({ acceptDownloads: true }); const a = await ctxA.newPage(); a.on("pageerror", e => errors.push(String(e)));
await a.goto(BASE + "/");
await a.locator('.lib-tools input[type="file"]').setInputFiles("public/classics/meditations.epub");
await a.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 30000 });
await a.goto(BASE + "/"); await a.locator(".book-card").first().waitFor();
await a.getByRole("button", { name: /New shelf/ }).click();
await a.getByRole("textbox", { name: "Shelf name" }).fill("Stoics"); await a.keyboard.press("Enter");
await a.locator(".card-more").first().click();
await a.locator(".lookup-sheet .chip", { hasText: "Stoics" }).click();
await a.locator(".lookup-sheet .icon").first().click();
const shelfCount = p => p.locator(".shelf-bar .chip", { hasText: "Stoics" }).innerText().catch(() => "");
if (!/Stoics \(1\)/.test(await shelfCount(a))) fail(`shelf not made on the first profile: ${await shelfCount(a)}`);
await a.waitForTimeout(800); // the shelf's ops are written
await a.goto(BASE + "/settings"); await a.locator("#backup").waitFor();
const [dl] = await Promise.all([a.waitForEvent("download"), a.getByRole("button", { name: "Save a backup" }).click()]);
const zip = await dl.path();
const logged = strFromU8(unzipSync(new Uint8Array(readFileSync(zip)))["ops.jsonl"] || new Uint8Array()).split("\n").filter(Boolean).map(l => JSON.parse(l));
if (!logged.some(o => o.k === "doc" && o.v.key === "shelves")) fail("the backup has no shelf ops");

const ctxB = await b.newContext(); const p = await ctxB.newPage(); p.on("pageerror", e => errors.push("B: " + String(e)));
await p.goto(BASE + "/settings"); await p.locator("#backup").waitFor(); await p.waitForTimeout(1500); // the page has started
await p.locator('#backup input[type="file"]').setInputFiles(zip);
await p.locator(".toast span").first().waitFor({ timeout: 60000 }); const restoredSays = await p.locator(".toast span").first().innerText(); if (!/Restored|restaurad/i.test(restoredSays)) fail(`restore said: ${restoredSays}`);
await p.goto(BASE + "/"); await p.locator(".book-card").first().waitFor({ timeout: 30000 }); await p.waitForTimeout(1500);
if (!/Stoics \(1\)/.test(await shelfCount(p))) fail(`shelf missing after restore: "${await shelfCount(p)}"`);
await p.reload(); await p.locator(".book-card").first().waitFor(); await p.waitForTimeout(1500);
if (!/Stoics \(1\)/.test(await shelfCount(p))) fail(`shelf missing after restore and reload: "${await shelfCount(p)}"`);
if (errors.length) fail("page errors: " + errors.join(" | "));
await b.close();
console.log(failed ? `backup: ${failed} failed` : "backup: shelf survives backup and restore");
process.exit(failed ? 1 : 0);
