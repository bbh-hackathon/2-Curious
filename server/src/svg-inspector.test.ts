import { describe, expect, it } from "vitest";
import { inspectSvgReadOnly } from "./svg-inspector.js";

describe("inspectSvgReadOnly", () => {
  it("extracts viewBox, dimensions, deduplicated labels, and top-level group IDs without mutating input", () => {
    const rawSvg = `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600">
        <g id="rocket-body">
          <rect x="300" y="100" width="200" height="350" />
          <text x="400" y="140"><tspan>Nose</tspan> <tspan>Cone</tspan></text>
          <text x="400" y="300">Fuel Tank</text>
          <text x="410" y="320">  fuel   tank </text>
        </g>
        <g id="thrusters">
          <text x="400" y="520">Booster Engine</text>
        </g>
      </svg>
    `;

    const summary = inspectSvgReadOnly(rawSvg, { hasPhoto: true });

    expect(summary.viewBox).toBe("0 0 800 600");
    expect(summary.width).toBe(800);
    expect(summary.height).toBe(600);
    expect(summary.hasPhoto).toBe(true);
    expect(summary.byteLength).toBe(Buffer.byteLength(rawSvg, "utf8"));
    expect(summary.groupIds).toEqual(["rocket-body", "thrusters"]);
    expect(summary.labels).toEqual([
      { index: 0, text: "Nose Cone", x: 400, y: 140 },
      { index: 1, text: "Fuel Tank", x: 400, y: 300 },
      { index: 2, text: "Booster Engine", x: 400, y: 520 },
    ]);
  });

  it("returns an empty summary safely for non-SVG input", () => {
    const input = "not-valid-xml-or-svg";
    const summary = inspectSvgReadOnly(input);

    expect(summary).toEqual({
      viewBox: undefined,
      width: undefined,
      height: undefined,
      labels: [],
      groupIds: [],
      byteLength: Buffer.byteLength(input, "utf8"),
      hasPhoto: false,
    });
  });
});
