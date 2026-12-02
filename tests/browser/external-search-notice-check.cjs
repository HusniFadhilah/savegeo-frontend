/* Run with the Vite server running: node tests/browser/external-search-notice-check.cjs
 * Real Chromium. Verifies that the notice that a place name is sent to Nominatim is on screen
 * BEFORE the name is sent, on every surface that can send it (finding R-6). The geocoder is
 * replaced by a recording stub; nothing leaves the machine.
 */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const base = process.env.EXTERNAL_SEARCH_TEST_URL || "http://127.0.0.1:5501";
const output = path.resolve("test-results/external-search");
fs.mkdirSync(output, { recursive: true });

(async () => {
  const browser = await chromium.launch({ headless: true });
  const results = [];
  try {
    for (const language of ["id", "en"]) {
      const context = await browser.newContext({ viewport: { width: 900, height: 900 } });
      await context.addInitScript((lang) => {
        try { localStorage.setItem("savegeo_language", lang); } catch { /* ignore */ }
      }, language);
      const page = await context.newPage();
      const sent = [];
      await context.route("**/utils/geocode/search*", async (route) => {
        // At the instant the request leaves the page, record what the user can see.
        const visible = await page.locator(".sg-ssel-disclosure").isVisible().catch(() => false);
        const text = visible ? await page.locator(".sg-ssel-disclosure").innerText() : "";
        sent.push({ url: route.request().url(), noticeVisible: visible, notice: text });
        await route.fulfill({ json: { results: [] }, headers: { "Access-Control-Allow-Origin": "*" } });
      });
      await page.goto(`${base}/tests/browser/external-search.html`, { waitUntil: "load", timeout: 120000 });

      // 1. Chat composer: notice is visible with nothing typed and no request sent.
      const chatNote = page.locator("#sgc-external-search-note");
      await chatNote.waitFor({ state: "visible" });
      const chatText = await chatNote.innerText();
      assert.match(chatText, /Nominatim \(OpenStreetMap\)/, "chat composer notice must name the provider");
      assert.match(chatText, language === "id" ? /Nama tempat yang Anda sebut/ : /A place name you give the assistant/);
      assert.equal(sent.length, 0, "no lookup may happen before the user acts");

      // 2. Assistant action card that looks a name up carries the notice; a quiet action does not.
      assert.match(await page.locator("#action-lookup [data-testid=external-search-note]").innerText(), /Nominatim/);
      assert.equal(await page.locator("#action-quiet [data-testid=external-search-note]").count(), 0);

      await page.screenshot({ path: path.join(output, `external-search-notice-${language}-sebelum-kirim.png`) });

      // 3. Search box: notice appears as soon as the box opens, and is still on screen when the request is sent.
      const input = page.locator("#search-box input").first();
      await input.click();
      await page.locator(".sg-ssel-disclosure").waitFor({ state: "visible" });
      assert.equal(sent.length, 0, "opening the box must not send anything");
      await input.fill("Semarang");
      await page.locator("#search-box button.btn").click();
      await page.waitForFunction(() => document.querySelector(".sg-ssel-disclosure") !== null);
      await page.waitForTimeout(400);
      assert.equal(sent.length, 1, "exactly one lookup for one submitted search");
      assert.equal(sent[0].noticeVisible, true, "the notice must be visible when the name leaves the page");
      assert.match(sent[0].notice, /Nominatim \(OpenStreetMap\)/);
      assert.match(new URL(sent[0].url).searchParams.get("q") || "", /^Semarang$/);

      await page.screenshot({ path: path.join(output, `external-search-notice-${language}.png`) });
      results.push({ language, chat: chatText.slice(0, 60), noticeVisibleAtSend: sent[0].noticeVisible });
      await context.close();
    }
    console.log("PASS external search notice before send:", JSON.stringify(results));
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
