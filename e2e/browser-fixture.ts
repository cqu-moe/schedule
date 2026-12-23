import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeEach, afterEach, type Browser } from '@e2e-dev/web';
import { expect, credentials, type App, type Screen } from 'e2e';
import { browserContext } from '../e2e.config';

export const externalRequests: Array<{path: string; sourceType: string | null; directory: boolean}> = [];

export function installNetworkGuard() {
let unexpected: string[];
let responses: Array<{ at: string; path: string; status: number }>;
const pendingRoutes = new Map<object, { started: number; origin: string; path: string; decision: string }>();
// Failure-only timing evidence: never retain URL parameters, dynamic paths or credentials.
const diagnosticPaths = new Set(['/api/v1/auth/sign-out', '/api/v1/auth/get-session',
  '/api/v2/config', '/api/v2/subscriptions', '/api/v2/me', '/api/v2/notification-settings',
  '/api/v2/auth/login', '/api/v2/auth/callback', '/login', '/settings', '/dashboard']);
beforeEach(async ({ app, browser }) => {
  unexpected = [];
  responses = [];
  externalRequests.length = 0;
  pendingRoutes.clear();
  const allowed = [process.env.SCHEDULE_E2E_URL!, process.env.SCHEDULE_AUTH_URL!];
  const turnstile = pathToFileURL(resolve(process.env.SCHEDULE_AUTH_DIRECTORY || '.e2e/deps/auth', 'e2e/turnstile.mjs'));
  const { TURNSTILE_SCRIPT_URL, fulfillTurnstileFixture } = await import(turnstile.href);
  await browser.route('**/*', async route => {
    const url = new URL(route.request.url);
    const vendor = url.href === 'https://static.cloudflareinsights.com/beacon.min.js';
    const challenge = url.origin + url.pathname === TURNSTILE_SCRIPT_URL;
    pendingRoutes.set(route, { started: Date.now(),
      origin: url.origin === allowed[0] ? 'schedule' : url.origin === allowed[1] ? 'auth' : 'other',
      path: diagnosticPaths.has(url.pathname) ? url.pathname : 'other',
      decision: vendor || challenge ? 'fulfill' : allowed.includes(url.origin) ? 'continue' : 'abort' });
    try {
      if (challenge) return await fulfillTurnstileFixture(route);
      if (vendor) {
        await route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* synthetic analytics vendor */' });
        return;
      }
      if (url.pathname.startsWith('/api/v2/external/')) externalRequests.push({path:url.pathname,sourceType:url.searchParams.get('source_type'),directory:url.searchParams.get('lookup') === 'directory'});
      const origin = url.origin;
      if (allowed.includes(origin)) await route.continue();
      else { unexpected.push(origin); await route.abort(); }
    } finally { pendingRoutes.delete(route); }
  });
  // Start the engine on a JSON endpoint before loading any application script.
  await app.open('/api/v2/config');
  browserContext().on('response', response => {
    const url = new URL(response.url());
    if (url.origin === process.env.SCHEDULE_E2E_URL && ['/api/v2/me', '/api/v2/subscriptions', '/api/v2/notification-settings'].includes(url.pathname)) {
      responses.push({ at: new Date().toISOString(), path: url.pathname, status: response.status() });
    }
  });
  await browserContext().routeWebSocket('**/*', socket => {
    unexpected.push(new URL(socket.url()).origin);
    socket.close({ code: 1008, reason: 'Unplanned WebSocket' });
  });
});
afterEach(async () => {
  // Framework settles handlers before afterEach; a timed-out handler remains here.
  if (pendingRoutes.size) console.info('Schedule pending route decisions:', JSON.stringify(
    [...pendingRoutes.values()].map(({ started, ...route }) => ({ ...route, elapsedMs: Date.now() - started }))));
  console.info('Schedule owner response statuses:', JSON.stringify(responses));
  expect(unexpected).toEqual([]);
});

}

export async function selectEmail(screen: Screen, email: string) {
  await screen.getByLabel('邮箱', { exact: true }).fill(email);
  await screen.getByRole('button', '继续', { exact: true }).click();
}

export async function login({ app, browser, screen }: {app: App; browser: Browser; screen: Screen}, name = 'owner') {
  const account = credentials.user(name);
  await app.open('/api/v2/auth/login?returnTo=%2Fadd');
  await selectEmail(screen, account.username);
  await browser.locator('#password').fill(account.password);
  await screen.getByRole('button', '登录', { exact: true }).click();
  await expect(browser).toHaveURL(/\/add/);
}
