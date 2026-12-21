import { beforeAll, describe, expect, it } from "vitest";
import { EXAMPLE_ENGINEER, FIXTURES } from "./fixtures";
import { MAX_KM, haversineKm, purposeFit, rankMatches, scoreCandidates, wordCount } from "./index";

// No network in tests: without a key the matcher writes its own rationales.
beforeAll(() => {
  delete process.env.OPENAI_API_KEY;
});

const byName = (name: string) => FIXTURES.find((fixture) => fixture.name === name)!;

describe("rankMatches", () => {
  it("has 8 fixtures", () => {
    expect(FIXTURES).toHaveLength(8);
  });

  it("ranks a founder with hiring=true above one without for a hiring match", async () => {
    const matches = await rankMatches(EXAMPLE_ENGINEER, FIXTURES, "hiring");
    const order = matches.map((match) => match.candidateId);
    const hiringFounder = byName("Maya"); // Mountain View, hiring infra engineers
    const notHiring = byName("Jonas"); // Menlo Park, closer, not hiring
    expect(order[0]).toBe(hiringFounder.id);
    expect(order.indexOf(hiringFounder.id)).toBeLessThan(order.indexOf(notHiring.id));
  });

  it("puts the Mountain View founder above the SF founder in the worked example", async () => {
    const candidates = [byName("Dev"), byName("Maya")];
    const matches = await rankMatches(EXAMPLE_ENGINEER, candidates, "hiring");
    expect(matches[0].candidateId).toBe(byName("Maya").id);
  });

  it("drops a candidate just past 30 miles", async () => {
    // ~31 miles due north of the example engineer.
    const far = { ...byName("Maya"), id: "00000000-0000-4000-8000-0000000000ff", lat: EXAMPLE_ENGINEER.lat! + 0.45, lng: EXAMPLE_ENGINEER.lng! };
    expect(haversineKm(EXAMPLE_ENGINEER as { lat: number; lng: number }, far as { lat: number; lng: number })).toBeGreaterThan(MAX_KM);
    const matches = await rankMatches(EXAMPLE_ENGINEER, [far], "hiring");
    expect(matches).toEqual([]);
  });

  it("returns nobody beyond MAX_KM (30 miles) and never returns me", async () => {
    for (const purpose of ["coffee", "cofounder", "hiring"] as const) {
      const matches = await rankMatches(EXAMPLE_ENGINEER, [...FIXTURES, EXAMPLE_ENGINEER], purpose);
      expect(matches.length).toBeGreaterThan(0);
      for (const match of matches) {
        expect(match.candidateId).not.toBe(EXAMPLE_ENGINEER.id);
        const person = FIXTURES.find((fixture) => fixture.id === match.candidateId)!;
        expect(haversineKm(EXAMPLE_ENGINEER as { lat: number; lng: number }, person as { lat: number; lng: number })).toBeLessThanOrEqual(MAX_KM);
      }
    }
  });

  it("keeps rationales to 20 words or fewer and returns at most 5", async () => {
    const matches = await rankMatches(EXAMPLE_ENGINEER, FIXTURES, "coffee");
    expect(matches.length).toBeLessThanOrEqual(5);
    for (const match of matches) {
      expect(wordCount(match.rationaleForMe)).toBeLessThanOrEqual(20);
      expect(wordCount(match.rationaleForThem)).toBeLessThanOrEqual(20);
      expect(match.opener).toContain("{me}");
      expect(match.opener).toContain("{them}");
    }
  });

  it("clamps a very long pitch to 20 words", async () => {
    const wordy = { ...byName("Maya"), pitch: Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ") };
    const [match] = await rankMatches(EXAMPLE_ENGINEER, [wordy], "hiring");
    expect(wordCount(match.rationaleForMe)).toBeLessThanOrEqual(20);
  });

  it("sorts by score, highest first", () => {
    const scored = scoreCandidates(EXAMPLE_ENGINEER, FIXTURES, "coffee");
    for (let i = 1; i < scored.length; i++) expect(scored[i - 1].score).toBeGreaterThanOrEqual(scored[i].score);
  });
});

describe("purposeFit", () => {
  it("prefers complementary founders for cofounder", () => {
    const sales = byName("Priya");
    const technical = byName("Jonas");
    const alsoTechnical = byName("Tomas");
    expect(purposeFit(sales, technical, "cofounder")).toBe(1);
    expect(purposeFit(technical, alsoTechnical, "cofounder")).toBeLessThan(1);
    expect(purposeFit(sales, byName("Aiko"), "cofounder")).toBe(0);
  });

  it("gives coffee a mild boost for the same industry", () => {
    expect(purposeFit(byName("Priya"), byName("Jonas"), "coffee")).toBeGreaterThan(
      purposeFit(byName("Priya"), byName("Tomas"), "coffee"),
    );
  });
});

describe("demoPool", () => {
  it("has 567 unique made-up people, 27 in each of 21 cities, split evenly by kind", async () => {
    const { CITIES, PER_CITY, POOL_SIZE, demoPool } = await import("./demoPool");
    const pool = demoPool();
    expect(pool).toHaveLength(POOL_SIZE);
    expect(POOL_SIZE).toBe(567);
    expect(new Set(pool.map((p) => p.id)).size).toBe(567);
    expect(new Set(pool.map((p) => `${p.lat},${p.lng}`)).size).toBe(567);
    for (const { city, lat, lng } of CITIES) {
      const here = pool.filter((p) => p.city === city);
      expect(here).toHaveLength(PER_CITY);
      for (const p of here) expect(haversineKm({ lat, lng }, { lat: p.lat!, lng: p.lng! })).toBeLessThan(15);
    }
    const founders = pool.filter((p) => p.kind === "founder").length;
    expect(Math.abs(founders - (567 - founders))).toBeLessThanOrEqual(1);
    const fixtureIds = new Set(FIXTURES.map((f) => f.id));
    expect(pool.some((p) => fixtureIds.has(p.id))).toBe(false);
  });
});

describe("cleanRationale", () => {
  it("drops a leading placeholder subject so the text still completes \"<name> is ...\"", async () => {
    const { cleanRationale } = await import("./index");
    expect(cleanRationale("{me} is focused on crop intelligence for farms.")).toBe("focused on crop intelligence for farms");
  });
  it("rejects a rationale with a placeholder left inside it", async () => {
    const { cleanRationale } = await import("./index");
    expect(cleanRationale("building tools that {them} would like")).toBeNull();
  });
});
