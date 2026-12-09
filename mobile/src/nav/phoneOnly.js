/*
 * The menu items the PHONE has and the website deliberately does not.
 *
 * The standing rule is still the owner's, 27 Nov 2026: "keep it as it is
 * in the web app." The phone's menu is generated from the website's
 * menuConfig.js and must not drift from it by accident. This file is the
 * ONLY place the two are allowed to differ, every entry says who asked
 * for it and why, and check-menu-parity.js reads this file -- so the two
 * menus are still proved to agree everywhere else, and an item that
 * quietly appears on one and not the other still fails the test.
 *
 * Owner, 8 Dec 2026: "this was not for web app this was for the mobile
 * app, everything in the website is exactly how I want." He asked for
 * both of the day's additions on the phone and wants the website
 * sidebar left alone.
 *
 * To put one of these on the website too, move it into menuConfig.js and
 * delete the entry here. Nothing else needs changing.
 *
 * An entry must name a screen the role may actually open: the server's
 * own permissions decide what happens then, and check-coverage.js proves
 * every key here opens a real screen in the app.
 */
module.exports = {
  /*
   * "if the admin wants to create quotation how can he create quotation
   * if i cannot see where all quotations are." Admin, Sales and the
   * Solar Manager could reach a quotation only through the lead it was
   * raised from, with no register of them all -- while the HVAC and MEP
   * Managers and Finance had one on both. The server already lets all
   * three read the register (quotationService VIEW_ROLES) and still
   * decides what each may do with one.
   */
  admin: [['quotations', 'Quotations', '/quotations']],
  sales: [['quotations', 'Quotations', '/quotations']],
  solar_pm: [['quotations', 'Quotations', '/quotations']],

  /*
   * "add issue material for each login except finance and sales." The
   * server side of this is NOT phone-only -- ISSUE_ROLES in
   * inventoryService.js was widened so the issue goes through for these
   * roles wherever it is raised from. Only the menu item is.
   */
  hvac_pm: [['invissue', 'Issue Material', '/inventory/issue']],
  mep_pm: [['invissue', 'Issue Material', '/inventory/issue']],
  engineer: [['invissue', 'Issue Material', '/inventory/issue']],
  service_mgr: [['invissue', 'Issue Material', '/inventory/issue']],
  service_eng: [['invissue', 'Issue Material', '/inventory/issue']],
};
