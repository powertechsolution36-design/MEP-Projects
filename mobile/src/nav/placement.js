/*
 * Where each of a role's menu items lives on the phone.
 *
 * The LIST of items is not decided here -- that comes from the web app
 * (src/nav/menu.generated.js). This file only says which four or five
 * become bottom tabs and in what order; everything else falls into More,
 * in the web app's own order.
 *
 * scripts/check-menu-parity.js proves that every item a role has on the
 * website is placed exactly once, and that nothing is placed that the
 * role does not have. It runs as the test suite.
 */

/* icon name -> drawn by components/NavIcon.js */
export const TABS = {
  super: [
    ['dash', 'Home', 'home'],
    ['companies', 'Companies', 'bank'],
    ['revenue', 'Revenue', 'money'],
    ['expiring', 'Expiring', 'clock'],
  ],
  admin: [
    ['dash', 'Home', 'home'],
    // Projects, Service Calls and AMC / PM share one tab: five tabs
    // cannot carry twenty-one screens, and these three are the daily work.
    [['projects', 'service', 'pmlist'], 'Work', 'list'],
    /*
     * Owner, 7 Dec 2026: "swap stock for payments." Money is what the
     * owner opens daily; the stock room is the storekeeper's screen and
     * he reaches it from More. Admin only -- Finance already carries
     * Payments on a tab, and no other role has the screen at all.
     */
    ['payments', 'Payments', 'money'],
    ['clients', 'Clients', 'user'],
  ],
  sales: [
    ['dash', 'Home', 'home'],
    ['enquiries', 'Enquiries', 'list'],
    ['sos', 'Orders', 'money'],
    ['clients', 'Clients', 'user'],
  ],
  hvac_pm: [
    ['dash', 'Home', 'home'],
    ['projects', 'Projects', 'list'],
    ['challans', 'Challans', 'truck'],
    ['stock', 'Stock', 'box'],
  ],
  solar_pm: [
    ['dash', 'Home', 'home'],
    ['enquiries', 'Enquiries', 'list'],
    ['projects', 'Projects', 'layers'],
    ['service', 'Calls', 'wrench'],
  ],
  mep_pm: [
    ['dash', 'Home', 'home'],
    ['projects', 'Projects', 'list'],
    ['challans', 'Challans', 'truck'],
    ['clients', 'Clients', 'user'],
  ],
  // Three menu items, so all three are tabs and More is empty.
  engineer: [
    ['dash', 'My Work', 'home'],
    ['dailyTasks', 'Tasks', 'tick'],
    ['mymaterial', 'My Material', 'box'],
  ],
  // The storekeeper opens on Stock, not on a dashboard -- that is the
  // job. Its Dashboard item still exists, in More.
  inventory: [
    ['stock', 'Stock', 'box'],
    ['invissue', 'Issue', 'out'],
    ['challans', 'Challans', 'truck'],
    ['invtransfer', 'Transfer', 'refresh'],
  ],
  service_mgr: [
    ['dash', 'Home', 'home'],
    ['service', 'Calls', 'wrench'],
    ['pmlist', 'AMC / PM', 'refresh'],
    ['clients', 'Clients', 'user'],
  ],
  service_eng: [
    ['dash', 'Jobs', 'home'],
    ['dailyTasks', 'Tasks', 'tick'],
    ['mymaterial', 'My Material', 'box'],
  ],
  finance: [
    ['dash', 'Home', 'home'],
    ['payments', 'Payments', 'money'],
    ['sos', 'Orders', 'list'],
    ['clients', 'Clients', 'user'],
  ],
};

/** Every menu key this role shows on a bottom tab. */
export function tabKeys(role) {
  return (TABS[role] || []).flatMap(([keys]) => (Array.isArray(keys) ? keys : [keys]));
}
