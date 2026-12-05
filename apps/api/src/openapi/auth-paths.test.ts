import type { OpenAPIObject } from "@nestjs/swagger";
import { describe, expect, it } from "vitest";
import { addAuthPaths } from "./auth-paths.js";

describe("Auth OpenAPI contract", () => {
  function document() {
    const result: OpenAPIObject = {
      openapi: "3.0.0",
      info: { title: "Test", version: "1" },
      paths: {},
    };
    addAuthPaths(result);
    return result;
  }

  it("documents bounded geography search without exposing proof hashes", () => {
    const search = document().paths["/api/v1/auth/geography/search"]?.post;
    expect(search?.operationId).toBe("searchGeography");
    expect(search?.requestBody).toMatchObject({
      required: true,
      content: {
        "application/json": {
          schema: {
            required: ["access", "query", "offset"],
            additionalProperties: false,
          },
        },
      },
    });
    expect(search?.responses[403]).toBeDefined();
    expect(search?.responses[429]).toBeDefined();
  });

  it("separates active category search from administrator mutations", () => {
    const { paths } = document();
    const search = paths["/api/v1/auth/equipment-categories/search"]?.post;
    const manage = paths["/api/v1/auth/admin/equipment-categories"]?.post;
    expect(search?.security).toEqual([
      { publicSession: [] },
      { publicSecureSession: [] },
    ]);
    expect(manage?.security).toEqual([
      { adminSession: [] },
      { adminSecureSession: [] },
    ]);
    expect(JSON.stringify(manage?.requestBody)).toContain("set-active");
    expect(JSON.stringify(search?.requestBody)).not.toContain("activeOnly");
    expect(manage?.responses[409]).toBeDefined();
    expect(
      paths["/api/v1/auth/admin/equipment-categories"]?.delete,
    ).toBeUndefined();
  });

  it("exposes only the authenticated owner's company settings", () => {
    const company = document().paths["/api/v1/auth/company"];
    const security = [{ publicSession: [] }, { publicSecureSession: [] }];
    expect(company?.get?.security).toEqual(security);
    expect(company?.post?.security).toEqual(security);
    expect(company?.post?.requestBody).toMatchObject({
      required: true,
      content: {
        "application/json": {
          schema: {
            required: ["name", "regionIds"],
            additionalProperties: false,
          },
        },
      },
    });
    const body = JSON.stringify(company?.post?.requestBody);
    for (const hidden of ["ownerUserId", "companyId", "status"]) {
      expect(body).not.toContain(hidden);
    }
    expect(company?.post?.responses[403]).toBeDefined();
    expect(company?.delete).toBeUndefined();
  });

  it("documents fleet commands with public session security", () => {
    const operation = document().paths["/api/v1/auth/fleet"]?.post;
    expect(operation?.operationId).toBe("executeFleetCommand");
    expect(operation?.security).toEqual([
      { publicSession: [] },
      { publicSecureSession: [] },
    ]);
    const input = JSON.stringify(operation?.requestBody);
    expect(input).toContain("invitation-accept");
    expect(input).toContain("equipment-create");
    expect(input).not.toContain("ownerUserId");
    expect(input).not.toContain("tokenHash");
    expect(JSON.stringify(operation?.responses)).not.toContain("tokenHash");
    expect(operation?.responses[409]).toBeDefined();
    expect(operation?.responses[429]).toBeDefined();
  });

  it("documents author-scoped order commands and conflicts", () => {
    const orders = document().paths["/api/v1/auth/orders"]?.post;
    expect(orders?.operationId).toBe("executeOrderCommand");
    expect(orders?.security).toEqual([
      { publicSession: [] },
      { publicSecureSession: [] },
    ]);
    expect(orders?.requestBody).toMatchObject({
      required: true,
      content: { "application/json": { schema: { oneOf: expect.any(Array) } } },
    });
    expect(JSON.stringify(orders?.requestBody)).toContain("archive-set");
    expect(JSON.stringify(orders?.requestBody)).toContain("duplicate");
    expect(JSON.stringify(orders?.requestBody)).toContain("archived");
    expect(JSON.stringify(orders?.responses[200])).toContain("archivedAt");
    expect(JSON.stringify(orders?.responses[200])).toContain("ARCHIVED");
    expect(JSON.stringify(orders?.responses[200])).toContain("RESTORED");
    expect(orders?.responses[409]).toBeDefined();
    expect(orders?.responses[413]).toBeDefined();
    expect(orders?.responses[429]).toBeDefined();
  });

  it("documents private order attachment commands and binary download", () => {
    const { paths } = document();
    const prefix = "/api/v1/auth/orders/attachments";
    const command = paths[prefix]?.post;
    const upload = paths[`${prefix}/upload`]?.post;
    const download = paths[`${prefix}/download`]?.post;
    expect(command?.operationId).toBe("executeOrderAttachmentCommand");
    expect(upload?.operationId).toBe("uploadOrderAttachment");
    expect(download?.operationId).toBe("downloadOrderAttachment");
    for (const route of [command, upload, download]) {
      expect(route?.security).toEqual([
        { publicSession: [] },
        { publicSecureSession: [] },
      ]);
      expect(route?.responses[403]).toBeDefined();
      expect(route?.responses[404]).toBeDefined();
      expect(route?.responses[409]).toBeDefined();
      expect(route?.responses[429]).toBeDefined();
      expect(JSON.stringify(route?.requestBody)).not.toContain("storageKey");
      expect(JSON.stringify(route?.responses)).not.toContain("storageKey");
    }
    expect(command?.tags).toEqual(["Auth"]);
    expect(upload?.tags).toEqual(["Auth"]);
    expect(upload?.responses[413]).toBeDefined();
    expect(download?.tags).toEqual(["AuthBrowser"]);
    expect(download?.responses[200]).toMatchObject({
      content: {
        "application/pdf": { schema: { type: "string", format: "binary" } },
        "image/jpeg": { schema: { type: "string", format: "binary" } },
        "image/png": { schema: { type: "string", format: "binary" } },
      },
    });
  });

  it("documents private document operations without exposing storage keys", () => {
    const { paths } = document();
    const commands = paths["/api/v1/auth/documents"]?.post;
    const upload = paths["/api/v1/auth/documents/upload"]?.post;
    const download = paths["/api/v1/auth/documents/download"]?.post;
    for (const route of [commands, upload, download]) {
      expect(route?.security).toEqual([
        { publicSession: [] },
        { publicSecureSession: [] },
      ]);
      expect(route?.responses[403]).toBeDefined();
      expect(route?.responses[429]).toBeDefined();
      expect(JSON.stringify(route)).not.toContain("storageKey");
    }
    expect(upload?.tags).toEqual(["AuthBrowser"]);
    expect(upload?.responses[413]).toBeDefined();
    expect(download?.tags).toEqual(["AuthBrowser"]);
    expect(download?.responses[200]).toMatchObject({
      content: {
        "application/pdf": { schema: { type: "string", format: "binary" } },
        "image/jpeg": { schema: { type: "string", format: "binary" } },
        "image/png": { schema: { type: "string", format: "binary" } },
      },
    });
  });

  it("publishes only public DTOs and separates admin and browser operations", () => {
    const { paths } = document();
    const complete = paths["/api/v1/auth/registration/email/complete"]?.post;
    expect(complete?.requestBody).toMatchObject({
      required: true,
      content: {
        "application/json": {
          schema: {
            required: ["token", "registration", "locale"],
            properties: { locale: { type: "string", enum: ["ru", "en"] } },
            additionalProperties: false,
          },
        },
      },
    });
    expect(complete?.responses[200]).toMatchObject({
      content: {
        "application/json": {
          schema: {
            required: ["success", "signedIn"],
            properties: { signedIn: { type: "boolean" } },
          },
        },
      },
    });
    const text = JSON.stringify(paths);
    for (const hidden of [
      "registrationProofHash",
      "registrationBrowserHash",
      "passwordHash",
      "registrationDraft",
      "rotationRevision",
      "credentialRevision",
      "refreshToken",
      "photoKey",
      "x-movaro-proxy-secret",
    ]) {
      expect(text).not.toContain(hidden);
    }
    expect(paths["/api/v1/auth/profile"]?.post).toBeUndefined();
    expect(paths["/api/v1/auth/admin/sign-out"]?.post?.security).toEqual([
      { adminSession: [] },
      { adminSecureSession: [] },
    ]);
    expect(paths["/api/v1/auth/profile/photo"]?.post?.tags).toEqual([
      "AuthBrowser",
    ]);
    for (const path of [
      "/telegram/start",
      "/telegram/callback",
      "/telegram/registration",
      "/telegram-bot/finish-login",
      "/registration/finish-login",
    ]) {
      expect(paths[`/api/v1/auth${path}`]).toBeUndefined();
    }
    const browser = paths["/api/v1/auth/telegram-bot/browser"]?.post;
    expect(browser?.tags).toEqual(["AuthBrowser"]);
    expect(browser?.responses[200]).toMatchObject({
      content: {
        "application/json": {
          schema: {
            anyOf: expect.arrayContaining([
              expect.objectContaining({
                required: ["outcome", "signedIn"],
                properties: {
                  outcome: { type: "string", enum: ["created"] },
                  signedIn: { type: "boolean" },
                },
                additionalProperties: false,
              }),
              expect.objectContaining({
                required: ["outcome"],
                properties: {
                  outcome: {
                    type: "string",
                    enum: [
                      "invalid",
                      "denied",
                      "username-taken",
                      "identity-taken",
                    ],
                  },
                },
                additionalProperties: false,
              }),
            ]),
          },
        },
      },
    });
    expect(browser?.responses[200]).toMatchObject({
      content: {
        "application/json": {
          schema: {
            anyOf: expect.arrayContaining([
              expect.objectContaining({
                properties: expect.objectContaining({
                  draft: expect.objectContaining({
                    required: expect.arrayContaining(["regionIds"]),
                    properties: expect.objectContaining({
                      regionIds: expect.objectContaining({
                        type: "array",
                        maxItems: 200,
                        items: expect.objectContaining({
                          type: "string",
                          format: "uuid",
                        }),
                      }),
                    }),
                  }),
                }),
              }),
            ]),
          },
        },
      },
    });
    expect(JSON.stringify(browser?.requestBody)).toContain("draft-state");
    expect(JSON.stringify(browser?.requestBody)).toContain("confirm");
    expect(JSON.stringify(browser?.requestBody)).not.toContain("browserHash");
    expect(
      paths["/api/v1/auth/profile"]?.get?.responses[200],
    ).not.toMatchObject({
      content: { "application/json": { schema: { nullable: true } } },
    });
    expect(
      paths["/api/v1/auth/get-session"]?.get?.responses[200],
    ).toMatchObject({
      content: { "application/json": { schema: { nullable: true } } },
    });
  });
});
