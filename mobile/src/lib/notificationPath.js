/*
 * Turning the server's path into a screen on this phone.
 *
 * Every push the server sends carries a web-app path
 * (new-app/backend/src/services/pushService.js, deliverNotification:
 * data.path -- "/projects/abc123", "/service-calls/abc123",
 * "/my-material", or "/notifications" when the notification named
 * none). The phone's screens are keyed by the same menu the website
 * uses, so the path is matched against the menu this login actually
 * has: longest matching menu path wins, and whatever is left over is
 * the record to open.
 *
 * Searching only this login's own menu is the point. A notification
 * can never open a screen the person is not allowed to see, however
 * the path was built -- it simply finds nothing and the app stays
 * where it is.
 *
 * Kept apart from push.js, which cannot be loaded outside a phone,
 * so scripts/check-notification-paths.js can test it for real.
 */

/* An engineer is sent "/service-calls/:id" for a call assigned to
   them, but has no Service Calls menu item: on the owner's
   instruction (Dec 2026) everything assigned to an engineer reaches
   them through Daily Tasks. Daily Tasks opens such a call on the
   "myservice" screen (DailyTasksScreen, where it builds exactly this
   target), so a tap goes to the same place rather than nowhere.

   The screen is only offered to a role that has Daily Tasks, and the
   server only pushes a call to the engineer it is assigned to, so
   this cannot show anybody a job that is not theirs. */
const SERVICE_FALLBACK = {
  prefix: '/service-calls',
  needs: 'dailyTasks',
  target: { key: 'myservice', label: 'My Service Jobs', path: '/service-calls' },
};

export function resolveTarget(path, menu) {
  if (typeof path !== 'string' || !path.startsWith('/')) return null;
  const clean = path.split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';

  let best = null;
  for (const item of menu || []) {
    if (!item || typeof item.path !== 'string') continue;
    if (item.path === '/') continue;          // the dashboard would match everything
    if (clean === item.path || clean.startsWith(item.path + '/')) {
      if (!best || item.path.length > best.path.length) best = item;
    }
  }
  if (!best) {
    const f = SERVICE_FALLBACK;
    const matches = clean === f.prefix || clean.startsWith(f.prefix + '/');
    if (matches && (menu || []).some((m) => m && m.key === f.needs)) best = f.target;
  }
  if (!best) return null;

  const rest = clean.slice(best.path.length).replace(/^\//, '');
  const openId = rest && !rest.includes('/') ? rest : null;
  return { key: best.key, label: best.label, path: best.path, openId };
}

export default resolveTarget;
