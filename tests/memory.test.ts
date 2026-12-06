import { describe, expect, it } from "vitest";
import { ftsQuery } from "../src/memory";
describe("ftsQuery", () => {
  it("строит безопасный запрос FTS5", () => {
    expect(ftsQuery('Рынок "Таормина" 2026!')).toBe('"рыно"* OR "таорми"* OR "2026"*');
    expect(ftsQuery("a ! ?")).toBe("");
  });
});
