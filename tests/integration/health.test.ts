import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../src/app";

describe("health endpoints", () => {
  it("reports liveness without requiring database access", async () => {
    const response = await request(app).get("/health/live");
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ success: true, data: { status: "ok" }, meta: null });
  });

  it("exposes a versioned liveness route for API clients", async () => {
    const response = await request(app).get("/api/v1/health/live");
    expect(response.status).toBe(200);
  });

  it("allows Expo web preflight requests from localhost on its selected port", async () => {
    const response = await request(app)
      .options("/api/v1/auth/login")
      .set("Origin", "http://localhost:8082")
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "content-type");

    expect(response.status).toBe(204);
    expect(response.headers["access-control-allow-origin"]).toBe("http://localhost:8082");
  });

  it("allows Expo web preflight requests from a private LAN address in development", async () => {
    const response = await request(app)
      .options("/api/v1/auth/login")
      .set("Origin", "http://192.168.1.35:8081")
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "content-type");

    expect(response.status).toBe(204);
    expect(response.headers["access-control-allow-origin"]).toBe("http://192.168.1.35:8081");
  });

  it("continues to reject untrusted browser origins", async () => {
    const response = await request(app)
      .options("/api/v1/auth/login")
      .set("Origin", "https://untrusted.example")
      .set("Access-Control-Request-Method", "POST");

    expect(response.status).toBe(403);
  });

  it("rejects invalid public query values before database access", async () => {
    const response = await request(app).get("/api/v1/products?page=0");
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("requires authentication for customer routes", async () => {
    const response = await request(app).get("/api/v1/cart");
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("UNAUTHORIZED");
  });

  it("rejects malformed bearer tokens before accessing protected resources", async () => {
    const response = await request(app)
      .get("/api/v1/cart")
      .set("Authorization", "Bearer not-a-valid-token");

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("INVALID_TOKEN");
  });

  it("requires authentication for payment routes", async () => {
    const response = await request(app).get("/api/v1/payments/00000000-0000-4000-8000-000000000001");
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("UNAUTHORIZED");
  });

  it("serves OpenAPI documentation in development", async () => {
    const response = await request(app).get("/api/openapi.json");
    expect(response.status).toBe(200);
    expect(response.body.openapi).toBe("3.0.3");
    expect(response.body.paths["/orders"]).toBeDefined();
  });
});
