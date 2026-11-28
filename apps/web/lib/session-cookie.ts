const sessionCookies = [
  "better-auth.session_token",
  "__Secure-better-auth.session_token",
];

export function hasPublicSessionCookie(cookies: {
  has(name: string): boolean;
}) {
  return sessionCookies.some((name) => cookies.has(name));
}
