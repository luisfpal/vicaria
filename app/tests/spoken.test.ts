import { describe, it, expect } from "vitest";
import { dropAdReads, wordsToCues } from "../src/core/spoken";
import { cuesToHtml } from "../src/core/podcast-source";

const w = (s: string, from = 0, step = 0.4): [number, string][] => s.split(" ").map((x, i) => [from + i * step, x]);

describe("wordsToCues", () => {
  it("makes sentences with the time of their first word, and a paragraph after a pause", () => {
    const words = [...w("So what did you learn? A lot.", 0), ...w("Tell me the first thing.", 10)];
    const cues = wordsToCues(words);
    expect(cues.map(c => c.text)).toEqual(["So what did you learn?", "A lot.", "Tell me the first thing."]);
    expect(cues.map(c => c.at)).toEqual([0, 2, 10]);
    expect(cues.map(c => !!c.para)).toEqual([true, false, true]);
    expect(cuesToHtml(cues).split("<p").length - 1).toBe(2);
  });
});

describe("dropAdReads", () => {
  const s = (at: number, text: string) => ({ at, text });
  it("leaves out a read from its opening to its call to action, and keeps the conversation around it", () => {
    const cues = [
      s(0, "We talked about the iron law of oligarchy."),
      s(30, "This episode is brought to you by Notion."),
      s(35, "It is the tool I use to plan every episode."),
      s(50, "Go to notion.com/lex to try it for free."),
      s(60, "So back to Michels and the party."),
    ];
    const kept = dropAdReads(cues);
    expect(kept.map(c => c.at)).toEqual([0, 60]);
    expect(kept[1].para).toBe(true);
  });
  it("cuts the read in captions split into short pieces", () => {
    const cues = [s(0, "and that is the thing"), s(3, "this video is brought to"), s(5, "you by NordVPN which keeps"), s(8, "you safe online go to"), s(10, "nordvpn.com/ali for"), s(12, "a deal"), s(15, "anyway the second idea")];
    expect(dropAdReads(cues).map(c => c.at)).toEqual([0, 15]);
  });
  it("keeps talk that only mentions a sponsor in passing, with nothing to buy after it", () => {
    const cues = [s(0, "The stadium was sponsored by a bank."), s(5, "That changed the club."), s(400, "Use the code word, he said.")];
    expect(dropAdReads(cues).map(c => c.at)).toEqual([0, 5, 400]);
  });
  it("leaves out a host's own read that never says sponsor, from where the brand of its address is first named", () => {
    const cues = [
      s(0, "So what can you own instead?"),
      s(3, "Your newsletter."),
      s(5, "That is why I'm obsessed with this company called Beehive."),
      s(10, "They help you get better open rates."),
      s(40, "If you go to behive.com and use code Cody30 you get 30% off."),
      s(48, "So, like Jobs, you own the distribution."),
    ];
    expect(dropAdReads(cues).map(c => c.at)).toEqual([0, 3, 48]);
  });
  it("keeps a brand talked about with no address to go to, and the places a show points to every day", () => {
    const cues = [s(0, "Notion changed how I plan."), s(5, "Read it on wikipedia.org slash Notion."), s(9, "Then we moved on.")];
    expect(dropAdReads(cues).map(c => c.at)).toEqual([0, 5, 9]);
  });
});
