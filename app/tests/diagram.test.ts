import { describe, it, expect } from "vitest";
import { renderDiagram, evalMath } from "../src/ai/diagram";
import { renderAnswer } from "../src/ai/render";

describe("semantic SVG diagram engine", () => {
  it("renders layered causal DAG with semantic roles and escaped labels", () => {
    const html = renderDiagram(JSON.stringify({
      type: "cause",
      title: "How judgment creates anger",
      nodes: [
        { id: "a", label: "External insult" },
        { id: "b", label: "Assent to <harm>" },
        { id: "c", label: "Anger arises" },
      ],
      edges: [
        { from: "a", to: "b", label: "prompts" },
        { from: "b", to: "c", label: "produces" },
      ],
    }))!;
    expect(html).toContain('data-vdiag="cause"');
    expect(html).toContain("<svg");
    expect(html).toContain("vd-role-input");
    expect(html).toContain("vd-role-outcome");
    expect(html).toContain("Assent to &lt;harm&gt;");
    expect(html).not.toContain("<harm>");
  });

  it("renders true circular cycle diagrams with an orbital ring", () => {
    const html = renderDiagram(JSON.stringify({
      type: "cycle",
      title: "Habit loop",
      nodes: [
        { id: "c", label: "Cue" },
        { id: "r", label: "Routine" },
        { id: "w", label: "Reward" },
      ],
      edges: [
        { from: "c", to: "r", label: "triggers" },
        { from: "r", to: "w", label: "delivers" },
        { from: "w", to: "c", label: "reinforces" },
      ],
    }))!;
    expect(html).toContain('data-vdiag="cycle"');
    expect(html).toContain("vd-orbit");
    expect(html).toContain("reinforces");
  });

  it("renders numbered process steps, timelines, and editorial comparisons", () => {
    const proc = renderDiagram(JSON.stringify({
      type: "process",
      title: "First principles",
      nodes: [{ id: "1", label: "Question assumptions" }, { id: "2", label: "Delete parts" }, { id: "3", label: "Simplify" }],
    }))!;
    expect(proc).toContain('data-vdiag="process"');
    expect(proc).toContain("vd-step-badge");

    const tl = renderDiagram(JSON.stringify({
      type: "timeline",
      title: "Evolution",
      steps: [{ at: "160 AD", label: "Notes written" }, { at: "1558", label: "First printed" }],
    }))!;
    expect(tl).toContain("vd-timeline");
    expect(tl).toContain("160 AD");

    const cmp = renderDiagram(JSON.stringify({
      type: "compare",
      title: "Two paths",
      sides: ["Stoic", "Epicurean"],
      rows: [{ aspect: "Goal", a: "Virtue", b: "Tranquility" }],
    }))!;
    expect(cmp).toContain("vd-compare");
    expect(cmp).toContain("Epicurean");
  });

  it("safely evaluates math expressions and renders plots with axes and curves", () => {
    expect(evalMath("x^2 + 2*x + 1", 3)).toBe(16);
    expect(evalMath("sin(pi/2)", 0)).toBeCloseTo(1, 6);
    expect(evalMath("sigmoid(0)", 0)).toBeCloseTo(0.5, 6);
    expect(Number.isNaN(evalMath("process.exit()", 1))).toBe(true);

    const plot = renderDiagram(JSON.stringify({
      type: "plot",
      title: "Quadratic growth",
      xLabel: "x",
      yLabel: "y",
      domain: [-4, 4],
      series: [{ label: "y = x^2", fn: "x^2" }],
      points: [{ x: 0, y: 0, label: "vertex" }],
    }))!;
    expect(plot).toContain('data-vdiag="plot"');
    expect(plot).toContain("vd-curve vd-c0");
    expect(plot).toContain("vertex");
  });

  it("renders diagram fenced blocks inside Markdown answers and handles partial streams", () => {
    const md = 'Before\n\n```diagram\n{"type":"process","title":"Steps","nodes":[{"id":"a","label":"One"},{"id":"b","label":"Two"}]}\n```\n\nAfter';
    const html = renderAnswer(md);
    expect(html).toContain('class="vdiag vdiag-process"');
    expect(() => renderAnswer("```diagram\n{\"type\":\"cause\"")).not.toThrow();
  });
});
