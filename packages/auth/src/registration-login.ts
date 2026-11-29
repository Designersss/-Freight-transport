import { AsyncLocalStorage } from "node:async_hooks";
import type { BetterAuthPlugin } from "better-auth";
import {
  APIError,
  createAuthEndpoint,
  getSessionFromCtx,
} from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";
import type { CredentialLogin } from "./credential-login.js";

// Never populated from an HTTP payload: only successful email registration
// may authorize this internal session issuance.
export const registrationLoginContext = new AsyncLocalStorage<CredentialLogin>();

export function createRegistrationLoginPlugin(
  webOrigin: string,
): BetterAuthPlugin {
  return {
    id: "movaro-registration-login",
    endpoints: {
      finishRegistrationLogin: createAuthEndpoint(
        "/registration/finish-login",
        { method: "POST", body: z.strictObject({}) },
        async (ctx) => {
          const proof = registrationLoginContext.getStore();
          if (!proof || ctx.headers?.get("origin") !== webOrigin)
            throw new APIError("FORBIDDEN", { code: "AUTH_REQUEST_FAILED" });
          const existing = await getSessionFromCtx(ctx, {
            disableCookieCache: true,
            disableRefresh: true,
          });
          if (existing)
            throw new APIError("FORBIDDEN", { code: "AUTH_REQUEST_FAILED" });
          const adapter = ctx.context.internalAdapter;
          const user = await adapter.findUserById(proof.userId);
          if (!user || !user.emailVerified || user.email !== proof.email)
            throw new APIError("FORBIDDEN", { code: "AUTH_REQUEST_FAILED" });
          const session = await adapter.createSession(user.id);
          if (!session)
            throw new APIError("FORBIDDEN", { code: "AUTH_REQUEST_FAILED" });
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ success: true });
        },
      ),
    },
  };
}
