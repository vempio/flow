import { describe, expect, test } from "bun:test";
import { contrast, legibleText, parseColour } from "./contrast";

const LIGHT = "#EDEDEF", DARK = "#111114";

describe("legibleText", () => {
  test("a pale fill under the viewer's light text gets dark text", () => {
    expect(legibleText("rgb(255, 243, 205)", "rgb(237, 237, 239)", LIGHT, DARK)).toBe(DARK);
  });

  test("a dark fill keeps the viewer's light text", () => {
    expect(legibleText("rgb(43, 47, 54)", "rgb(237, 237, 239)", LIGHT, DARK)).toBeNull();
  });

  test("a dark fill with dark text set by the diagram gets light text", () => {
    expect(legibleText("#1e3a1e", "#000", LIGHT, DARK)).toBe(LIGHT);
  });

  test("a text colour the diagram chose that reads well on its fill is kept", () => {
    expect(legibleText("#fff3cd", "#222", LIGHT, DARK)).toBeNull();
  });

  test("a box without a solid fill is left alone", () => {
    expect(legibleText("none", "rgb(0, 0, 0)", LIGHT, DARK)).toBeNull();
    expect(legibleText("rgba(255, 255, 255, 0.1)", "rgb(0, 0, 0)", LIGHT, DARK)).toBeNull();
  });
});

describe("parseColour", () => {
  test("reads the forms a browser reports", () => {
    expect(parseColour("rgb(1, 2, 3)")).toEqual([1, 2, 3]);
    expect(parseColour("rgba(1, 2, 3, 0.9)")).toEqual([1, 2, 3]);
    expect(parseColour("#abc")).toEqual([170, 187, 204]);
    expect(parseColour("transparent")).toBeNull();
  });
});

test("the border colours the skill recommends stand out from both a dark and a light page (3:1)", () => {
  for (const c of ["#2f9e57", "#b8860b", "#d0473f", "#8e5fd0", "#80808a"]) {
    expect(contrast(parseColour(c)!, parseColour("#0B0B0C")!)).toBeGreaterThanOrEqual(3);
    expect(contrast(parseColour(c)!, parseColour("#ffffff")!)).toBeGreaterThanOrEqual(3);
  }
});
