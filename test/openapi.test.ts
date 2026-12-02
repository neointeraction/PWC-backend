import { describe, expect, it } from "vitest";
import { generateOpenApiDocument } from "../src/config/openapi.js";

// The spec is hand-maintained (see CLAUDE.md), so a broken registerPath only shows up when
// /docs is opened. This catches that, and that phase-2 routes are documented.
describe("OpenAPI document", () => {
  const doc = generateOpenApiDocument();

  it("builds", () => {
    expect(doc.openapi).toBe("3.0.0");
    expect(Object.keys(doc.paths ?? {}).length).toBeGreaterThan(50);
  });

  it("documents the phase-2 routes", () => {
    const paths = doc.paths ?? {};
    const expected: [string, string][] = [
      ["/api/v1/career-news", "get"],
      ["/api/v1/career-news", "post"],
      ["/api/v1/career-news/{id}", "delete"],
      ["/api/v1/ask-us", "post"],
      ["/api/v1/students/me/portfolio", "get"],
      ["/api/v1/students/me/portfolio/items", "post"],
      ["/api/v1/students/me/portfolio/items/{itemId}", "patch"],
      ["/api/v1/students/me/portfolio/items/{itemId}", "delete"],
      ["/api/v1/students/me/portfolio/wish-list", "put"],
      ["/api/v1/reports/students/{studentId}/summary", "get"],
    ];
    for (const [path, method] of expected) {
      expect(paths[path], `${method.toUpperCase()} ${path}`).toHaveProperty(method);
    }
  });
});
