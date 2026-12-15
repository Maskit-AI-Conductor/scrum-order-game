import { describe, expect, it } from "vitest";
import { createCommentaryQueue, lineFor, withParticle } from "../src/client/shell/commentary";

describe("Korean particles after a name", () => {
  it("follows the final consonant", () => {
    expect(withParticle("배호연", "이/가")).toBe("배호연이");
    expect(withParticle("박지호", "이/가")).toBe("박지호가");
    expect(withParticle("김시성", "은/는")).toBe("김시성은");
    expect(withParticle("박지호", "은/는")).toBe("박지호는");
    expect(withParticle("권진우", "을/를")).toBe("권진우를");
    expect(withParticle("박정현", "을/를")).toBe("박정현을");
  });

  it("shows both forms when the name does not end in Hangul", () => {
    expect(withParticle("Alex", "이/가")).toBe("Alex이(가)");
  });
});

describe("commentary lines", () => {
  it("fills a Game Mode's own moment template, particles included", () => {
    const line = lineFor({ type: "commentary", cue: "moment", names: ["박지호", "배호연"], template: "{0:이/가} {1:을/를} 밀어냅니다!" }, () => 0);
    expect(line).toBe("박지호가 배호연을 밀어냅니다!");
  });

  it("lets a Game Mode word a shared cue itself, as a first-out Game Mode must", () => {
    const line = lineFor({ type: "commentary", cue: "lead-change", names: ["박지호", "배호연"], template: "{0:이/가} 탈락 위기!" }, () => 0);
    expect(line).toBe("박지호가 탈락 위기!");
  });

  it("has a Korean line naming the people for every shared cue", () => {
    for (const cue of ["lead-change", "overtake", "close-finish"] as const) {
      const line = lineFor({ type: "commentary", cue, names: ["배호연", "박지호"] }, () => 0.3);
      expect(line).toContain("배호연");
      expect(line).not.toMatch(/[{}]/);
    }
  });
});

describe("commentary queue", () => {
  it("shows lines one at a time, at least the gap apart", () => {
    const queue = createCommentaryQueue({ minGapMs: 1000, maxWaiting: 3, staleAfterMs: 5000 });
    queue.push("하나", 0);
    queue.push("둘", 0);
    expect(queue.next(0)).toBe("하나");
    expect(queue.next(500)).toBeNull();
    expect(queue.next(1000)).toBe("둘");
    expect(queue.next(2500)).toBeNull();
  });

  it("does not let lines pile up: the oldest waiting lines are dropped", () => {
    const queue = createCommentaryQueue({ minGapMs: 1000, maxWaiting: 2, staleAfterMs: 60_000 });
    for (const line of ["1", "2", "3", "4"]) queue.push(line, 0);
    expect([queue.next(0), queue.next(1000), queue.next(2000)]).toEqual(["3", "4", null]);
  });

  it("drops a line that waited too long to still be true", () => {
    const queue = createCommentaryQueue({ minGapMs: 1000, maxWaiting: 3, staleAfterMs: 1500 });
    queue.push("지금", 0);
    queue.push("곧 낡을 말", 0);
    queue.push("새 소식", 1900);
    expect(queue.next(0)).toBe("지금");
    expect(queue.next(2000)).toBe("새 소식");
  });
});
