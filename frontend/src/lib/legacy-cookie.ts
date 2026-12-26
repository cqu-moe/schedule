// Remove the old cross-domain cookie before the first API read, even when
// the analytics SDK itself is loaded later. Blocked cookies must not block login.
function clearLegacyPostHogCookie(projectToken: string): void {
  const encodedToken = projectToken.replace(/\+/g, "PL").replace(/\//g, "SL").replace(/=/g, "EQ");
  const name = `ph_${encodedToken}_posthog`;
  document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax`;
  if (window.location.hostname === "cqu.moe" || window.location.hostname.endsWith(".cqu.moe")) {
    document.cookie = `${name}=; Max-Age=0; Path=/; Domain=.cqu.moe; Secure; SameSite=Lax`;
  }
}

const token = import.meta.env.VITE_POSTHOG_PROJECT_TOKEN?.trim();
if (token && (import.meta.env.PROD || import.meta.env.VITE_POSTHOG_ALLOW_NON_PRODUCTION === "true")) {
  try {
    clearLegacyPostHogCookie(token);
  } catch {
    // Cookie access may be disabled in this browser.
  }
}
