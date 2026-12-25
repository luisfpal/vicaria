import { describe, expect, it } from "vitest";
import { extractArticle } from "../src/core/article";
import { parseEpub } from "../src/core/epub";
import { mendLost } from "../src/core/lost-letters";
import { makeEpub } from "./fixtures";

// paulgraham.com does not say its alphabet: every dash and curly apostrophe of an essay was kept as a box
describe("letters lost in an old reading of a page", () => {
  it("come back where they can only be one thing, one for one, and nowhere else", () => {
    const was = "mindedness \uFFFD at the time, I don\uFFFDt know; caf\uFFFD, na\uFFFDve, \uFFFDquoted\uFFFD, <i>it</i> \uFFFD <b>so</b>";
    expect(mendLost(was)).toBe("mindedness \u2014 at the time, I don\u2019t know; caf\uFFFD, na\uFFFDve, \uFFFDquoted\uFFFD, <i>it</i> \u2014 <b>so</b>");
    expect(mendLost(was)).toHaveLength(was.length);
  });
  it("in an essay saved long ago, and in one saved now through a reader that lost them", async () => {
    const { doc } = await parseEpub(makeEpub({ "a.xhtml": "<p>To look at independent-mindedness \uFFFD at the muscles we don\uFFFDt exercise.</p>" }));
    expect(JSON.stringify(doc.sections)).toContain("independent-mindedness \u2014 at the muscles we don\u2019t exercise");
    const art = extractArticle(`<html><title>What You Can\uFFFDt Say</title><body><p>${"One line of a long essay \uFFFD and more. ".repeat(12)}</p></body></html>`, "https://paulgraham.com/say.html");
    expect(art.title).toBe("What You Can\u2019t Say");
  });
});
