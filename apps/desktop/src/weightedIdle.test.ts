import { describe, expect, it } from "vitest";
import { chooseIdle } from "./weightedIdle";

describe("weighted idle selection", () => {
  const choices = [{ animation: "a", weight: 1 }, { animation: "off", weight: 0 }, { animation: "b", weight: 3 }];
  it("uses relative weights and excludes disabled entries", () => {
    expect(chooseIdle(choices, "old", 0)).toBe("a");
    expect(chooseIdle(choices, "old", .249)).toBe("a");
    expect(chooseIdle(choices, "old", .25)).toBe("b");
    expect(chooseIdle(choices, "old", 1)).toBe("b");
  });
  it("keeps legacy idle when no positive configured animation is available", () => {
    expect(chooseIdle([], "old")).toBe("old");
    expect(chooseIdle([{ animation: "off", weight: 0 }], "old")).toBe("old");
  });
});
