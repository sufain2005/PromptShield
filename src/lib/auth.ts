import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins";
import { prisma } from "./db";
import { getEnvConfig } from "./env";

const env = getEnvConfig();

export const auth = betterAuth({
  appName: "PromptShield",
  baseURL: env.appUrl,
  trustedOrigins: (request) => {
    const allowed = [
      env.appUrl,
      "http://localhost:3000",
      "http://localhost:3001",
      "http://127.0.0.1:3000",
      "http://127.0.0.1:3001",
    ];
    if (!env.isProduction && request) {
      const origin = request.headers.get("origin");
      if (
        origin &&
        /^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3})(:\d+)?$/.test(
          origin
        )
      ) {
        allowed.push(origin);
      }
    }
    return allowed;
  },
  secret: env.betterAuthSecret,
  database: prismaAdapter(prisma, {
    provider: "postgresql",
  }),
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: false,
  },
  session: {
    expiresIn: 60 * 60 * 12, // 12 hours
    updateAge: 60 * 60, // refresh hourly
    cookieCache: {
      enabled: true,
      maxAge: 60 * 5,
    },
  },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 60,
  },
  advanced: {
    useSecureCookies: env.isProduction,
  },
  plugins: [
    twoFactor({
      issuer: "PromptShield",
    }),
    nextCookies(),
  ],
});
