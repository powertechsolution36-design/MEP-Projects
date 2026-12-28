/*
 * Every write this app performs against the server.
 *
 * This is a declaration, not plumbing: scripts/check-actions.js reads
 * it and fails the build unless, for each line,
 *
 *   1. the server really has that endpoint, with that method, and
 *   2. the named screen really makes that call.
 *
 * It exists because two actions shipped with the wrong HTTP method
 * (a checklist remark as POST, an AMC visit as PUT) and nothing
 * noticed until the list was compared with the server's own routes.
 *
 * Anything the web app can do that is not listed here is reported as
 * missing, so "what is left" is never a matter of opinion.
 */
export const SERVER_ACTIONS = [
  // --- Inventory ---
  { method: 'POST',   path: '/api/inventory/issues',                        screen: 'IssueScreen',      does: 'Issue material' },
  { method: 'POST',   path: '/api/inventory/transfers',                     screen: 'TransferScreen',   does: 'Transfer stock' },
  { method: 'POST',   path: '/api/inventory/issues/:id/accept-return',      screen: 'ReturnsScreen',    does: 'Accept a return' },
  { method: 'POST',   path: '/api/inventory/issues/:id/reject-return',      screen: 'ReturnsScreen',    does: 'Reject a return request' },
  { method: 'POST',   path: '/api/inventory/issues/:id/return-request',     screen: 'MyMaterialScreen', does: 'Ask to hand material back' },
  { method: 'POST',   path: '/api/inventory/issues/:id/mark-used',          screen: 'ReturnsScreen',    does: 'Close a line as used up on site' },
  { method: 'POST',   path: '/api/inventory/items',                         screen: 'StockScreen',      does: 'Add a stock item' },
  { method: 'PUT',    path: '/api/inventory/items/:id',                     screen: 'StockScreen',      does: 'Edit a stock item' },
  { method: 'DELETE', path: '/api/inventory/items/:id',                     screen: 'StockScreen',      does: 'Delete a stock item' },
  { method: 'POST',   path: '/api/inventory/items/:id/adjust',              screen: 'StockScreen',      does: 'Adjust a quantity' },
  { method: 'POST',   path: '/api/inventory/categories',                    screen: 'CategoriesScreen', does: 'Add a category' },
  { method: 'PUT',    path: '/api/inventory/categories/:id',                screen: 'CategoriesScreen', does: 'Rename a category' },
  { method: 'DELETE', path: '/api/inventory/categories/:id',                screen: 'CategoriesScreen', does: 'Delete a category' },
  { method: 'POST',   path: '/api/inventory/locations',                     screen: 'CategoriesScreen', does: 'Add a location' },
  { method: 'PUT',    path: '/api/inventory/locations/:id',                 screen: 'CategoriesScreen', does: 'Rename a location' },
  { method: 'DELETE', path: '/api/inventory/locations/:id',                 screen: 'CategoriesScreen', does: 'Delete a location' },

  // --- Clients ---
  { method: 'POST',   path: '/api/clients',                                screen: 'ClientsScreen',    does: 'Create a client' },
  { method: 'PATCH',  path: '/api/clients/:id',                            screen: 'ClientsScreen',    does: 'Edit a client' },
  { method: 'DELETE', path: '/api/clients/:id',                            screen: 'ClientsScreen',    does: 'Delete a client' },
  { method: 'POST',   path: '/api/clients/import/amc',                      screen: 'ClientsScreen',    does: 'Import clients from the AMC list' },

  // --- Enquiries ---
  { method: 'POST',   path: '/api/enquiries',                               screen: 'EnquiriesScreen',  does: 'Raise an enquiry' },
  { method: 'POST',   path: '/api/enquiries/:id/follow-ups',                screen: 'EnquiriesScreen',  does: 'Log a follow-up' },
  { method: 'POST',   path: '/api/enquiries/:id/mark-lost',                 screen: 'EnquiriesScreen',  does: 'Mark an enquiry lost' },
  { method: 'POST',   path: '/api/enquiries/:id/reopen',                    screen: 'EnquiriesScreen',  does: 'Reopen an enquiry' },
  { method: 'PATCH',  path: '/api/enquiries/:id',                           screen: 'EnquiriesScreen',  does: 'Edit an enquiry' },
  { method: 'PATCH',  path: '/api/enquiries/:id/sales',                     screen: 'EnquiriesScreen',  does: 'Give it to a salesperson' },
  { method: 'DELETE', path: '/api/enquiries/:id',                           screen: 'EnquiriesScreen',  does: 'Delete an enquiry' },

  // --- Sales orders ---
  { method: 'POST',   path: '/api/sales-orders/:id/close',                  screen: 'SalesOrdersScreen', does: 'Close a sales order' },
  { method: 'POST',   path: '/api/sales-orders/:id/reopen',                 screen: 'SalesOrdersScreen', does: 'Reopen a sales order' },
  { method: 'POST',   path: '/api/sales-orders',                            screen: 'SalesOrdersScreen', does: 'Create a sales order' },
  { method: 'PATCH',  path: '/api/sales-orders/:id',                        screen: 'SalesOrdersScreen', does: 'Edit a sales order' },
  { method: 'DELETE', path: '/api/sales-orders/:id',                        screen: 'SalesOrdersScreen', does: 'Delete a sales order' },
  { method: 'POST',   path: '/api/sales-orders/:id/milestones/:mi/raise',   screen: 'SalesOrdersScreen', does: 'Raise a milestone to finance' },

  // --- Quotations ---
  { method: 'POST',   path: '/api/quotations',                             screen: 'QuotationsScreen', does: 'Create a quotation' },
  { method: 'PATCH',  path: '/api/quotations/:id',                         screen: 'QuotationsScreen', does: 'Edit a quotation' },
  { method: 'POST',   path: '/api/quotations/:id/duplicate',               screen: 'QuotationsScreen', does: 'Duplicate a quotation' },
  { method: 'POST',   path: '/api/quotations/:id/convert',                 screen: 'QuotationsScreen', does: 'Convert to a sales order' },
  { method: 'DELETE', path: '/api/quotations/:id',                         screen: 'QuotationsScreen', does: 'Delete a quotation' },

  /* The item library (owner request, 3 Dec 2026). Items and their amounts
     are filed by saving a quotation, never typed; these two are the
     corrections admin can make by hand. */
  { method: 'PATCH',  path: '/api/item-names/:id',                          screen: 'ItemsScreen',      does: 'Correct an item: name, unit, section' },
  { method: 'DELETE', path: '/api/item-names/:id',                          screen: 'ItemsScreen',      does: 'Remove an item from the list' },

  /* Android notifications. Not a screen: src/lib/push.js makes these,
     from AuthContext, as the person signs in and out. */
  { method: 'POST',   path: '/api/push-devices',                              screen: 'push',             does: 'Tell the server this phone should get this user\'s notifications' },
  { method: 'DELETE', path: '/api/push-devices',                              screen: 'push',             does: 'Stop this phone getting them when the person signs out' },

  // --- Projects ---
  { method: 'POST',   path: '/api/projects/:id/checklist/:i/tick',          screen: 'ProjectsScreen',   does: 'Tick a checklist point' },
  { method: 'PATCH',  path: '/api/projects/:id/checklist/:i/remark',        screen: 'ProjectsScreen',   does: 'Write a checklist remark' },
  { method: 'POST',   path: '/api/projects/:id/checklist',                  screen: 'ProjectsScreen',   does: 'Add a checklist point' },
  { method: 'PATCH',  path: '/api/projects/:id/checklist/:i',               screen: 'ProjectsScreen',   does: 'Edit a checklist point' },
  { method: 'DELETE', path: '/api/projects/:id/checklist/:i',               screen: 'ProjectsScreen',   does: 'Remove a checklist point' },
  { method: 'POST',   path: '/api/projects/:id/checklist/apply',            screen: 'ProjectsScreen',   does: 'Apply a checklist template' },
  { method: 'PATCH',  path: '/api/projects/:id/checklist/:i/target-date',   screen: 'ProjectsScreen',   does: 'Set a point target or completed date' },
  { method: 'POST',   path: '/api/projects/:id/checklist/:i/photos',        screen: 'ProjectsScreen',   does: 'Photograph a checklist point' },
  { method: 'POST',   path: '/api/projects/:id/checklist/:i/approve',       screen: 'ProjectsScreen',   does: 'Approve a checklist point' },
  { method: 'POST',   path: '/api/projects/:id/checklist/:i/pm-sign',       screen: 'ProjectsScreen',   does: 'Counter-sign a point as PM' },
  { method: 'POST',   path: '/api/projects/:id/engineers',                  screen: 'ProjectsScreen',   does: 'Assign the engineers' },
  { method: 'PATCH',  path: '/api/projects/:id/manager',                    screen: 'ProjectsScreen',   does: 'Assign the manager' },
  { method: 'PATCH',  path: '/api/projects/:id/name',                       screen: 'ProjectsScreen',   does: 'Rename the project' },
  { method: 'PATCH',  path: '/api/projects/:id/vendor',                     screen: 'ProjectsScreen',   does: 'Set the vendor' },
  { method: 'POST',   path: '/api/projects/:id/timeline',                   screen: 'ProjectsScreen',   does: 'Set the target dates' },
  { method: 'POST',   path: '/api/projects/:id/updates',                    screen: 'ProjectsScreen',   does: 'Record a site update' },
  { method: 'PATCH',  path: '/api/projects/:id/updates/:i/share',           screen: 'ProjectsScreen',   does: 'Share an update with the customer' },
  { method: 'POST',   path: '/api/projects/:id/updates/:i/photos',          screen: 'ProjectsScreen',   does: 'Photograph a site update' },
  { method: 'DELETE', path: '/api/projects/:id/photos/:photoId',            screen: 'ProjectsScreen',   does: 'Remove a project photo' },
  { method: 'POST',   path: '/api/projects/:id/delivery-challans',          screen: 'ProjectsScreen',   does: 'Raise a delivery challan' },
  { method: 'PATCH',  path: '/api/projects/:id/delivery-challans/:i',       screen: 'ProjectsScreen',   does: 'Edit a challan line' },
  { method: 'DELETE', path: '/api/projects/:id/delivery-challans/:i',       screen: 'ProjectsScreen',   does: 'Remove a challan line' },
  { method: 'POST',   path: '/api/projects/:id/delivery-challans/:i/return', screen: 'ProjectsScreen',  does: 'Record a challan return' },
  { method: 'POST',   path: '/api/projects/:id/delay-check',                screen: 'ProjectsScreen',   does: 'Run the delay check' },
  { method: 'POST',   path: '/api/projects/:id/service-conversion/prepare', screen: 'ProjectsScreen',   does: 'Prepare the service handover' },
  { method: 'DELETE', path: '/api/projects/:id',                            screen: 'ProjectsScreen',   does: 'Delete a project' },

  // --- Payments ---
  { method: 'POST',   path: '/api/payments/:id/part-payments',              screen: 'PaymentsScreen',   does: 'Record a part payment' },
  { method: 'POST',   path: '/api/payments/:id/follow-up',                  screen: 'PaymentsScreen',   does: 'Log a collection call' },
  { method: 'POST',   path: '/api/payments',                                screen: 'PaymentsScreen',   does: 'Raise a payment' },
  { method: 'PATCH',  path: '/api/payments/:id/milestone',                  screen: 'PaymentsScreen',   does: 'Edit a payment' },
  { method: 'POST',   path: '/api/payments/:id/lost',                       screen: 'PaymentsScreen',   does: 'Write a payment off as lost' },
  { method: 'POST',   path: '/api/payments/:id/restore',                    screen: 'PaymentsScreen',   does: 'Put a lost payment back' },
  { method: 'PATCH',  path: '/api/payments/:id/part-payments/:partId',      screen: 'PaymentsScreen',   does: 'Edit a part payment' },
  { method: 'DELETE', path: '/api/payments/:id/part-payments/:partId',      screen: 'PaymentsScreen',   does: 'Remove a part payment' },
  { method: 'DELETE', path: '/api/payments/:id',                            screen: 'PaymentsScreen',   does: 'Delete a payment' },

  // --- AMC contracts ---
  { method: 'POST',   path: '/api/contracts',                               screen: 'ContractsScreen',  does: 'Create an AMC contract' },
  { method: 'PATCH',  path: '/api/contracts/:id',                           screen: 'ContractsScreen',  does: 'Edit a contract' },
  { method: 'POST',   path: '/api/contracts/:id/renew',                     screen: 'ContractsScreen',  does: 'Renew a contract' },
  { method: 'DELETE', path: '/api/contracts/:id',                           screen: 'ContractsScreen',  does: 'Delete a contract' },
  { method: 'POST',   path: '/api/contracts/from-project/:projectId',        screen: 'ContractsScreen',  does: 'Create an AMC from a project' },
  { method: 'POST',   path: '/api/contracts/:id/payment',                   screen: 'ContractsScreen',  does: 'Record the AMC payment' },
  { method: 'PATCH',  path: '/api/contracts/:id/visits/:i',                 screen: 'ContractsScreen',  does: 'Mark a PM visit done' },

  // --- Service ---
  { method: 'POST',   path: '/api/service-calls/complaints',                screen: 'ServiceCallsScreen', does: 'Register a complaint' },
  { method: 'POST',   path: '/api/service-calls/pm/:contractId',             screen: 'ServiceCallsScreen', does: 'Raise a PM visit' },
  { method: 'PUT',    path: '/api/service-calls/:id/assign',                 screen: 'ServiceCallsScreen', does: 'Assign the engineer' },
  { method: 'PUT',    path: '/api/service-calls/:id/reschedule',                screen: 'ServiceCallsScreen', does: 'Move a visit that is already set to another date' },
  { method: 'PUT',    path: '/api/service-calls/:id/client',                 screen: 'ServiceCallsScreen', does: 'Correct the customer details' },
  { method: 'POST',   path: '/api/service-calls/:id/complete',               screen: 'ServiceCallsScreen', does: 'Complete a service call' },
  { method: 'PUT',    path: '/api/service-calls/:id/report',                 screen: 'ServiceCallsScreen', does: 'Correct the service report' },
  { method: 'POST',   path: '/api/service-calls/:id/report-sent',            screen: 'ServiceCallsScreen', does: 'Mark the report sent' },
  { method: 'DELETE', path: '/api/service-calls/:id',                        screen: 'ServiceCallsScreen', does: 'Delete a service call' },

  // --- Daily tasks ---
  { method: 'POST',   path: '/api/daily-tasks',                             screen: 'DailyTasksScreen', does: 'Assign a task' },
  { method: 'POST',   path: '/api/daily-tasks/:id/submit',                  screen: 'DailyTasksScreen', does: 'Submit a task as done' },
  { method: 'POST',   path: '/api/daily-tasks/:id/approve',                 screen: 'DailyTasksScreen', does: 'Approve a task' },

  // --- Checklist templates ---
  { method: 'POST',   path: '/api/checklist-templates/:id/set-default',     screen: 'ChecklistsScreen', does: 'Make a template the division default' },
  { method: 'POST',   path: '/api/checklist-templates/:id/duplicate',       screen: 'ChecklistsScreen', does: 'Duplicate a template' },
  { method: 'POST',   path: '/api/checklist-templates',                     screen: 'ChecklistsScreen', does: 'Create a template' },
  { method: 'PATCH',  path: '/api/checklist-templates/:id/rename',          screen: 'ChecklistsScreen', does: 'Rename a template' },
  { method: 'DELETE', path: '/api/checklist-templates/:id',                 screen: 'ChecklistsScreen', does: 'Delete a template' },
  { method: 'POST',   path: '/api/checklist-templates/:id/items',           screen: 'ChecklistsScreen', does: 'Add a point to a template' },
  { method: 'PATCH',  path: '/api/checklist-templates/:id/items/:i',        screen: 'ChecklistsScreen', does: 'Edit a template point' },
  { method: 'DELETE', path: '/api/checklist-templates/:id/items/:i',        screen: 'ChecklistsScreen', does: 'Remove a template point' },
  { method: 'POST',   path: '/api/checklist-templates/:id/items/:i/move',   screen: 'ChecklistsScreen', does: 'Reorder a template point' },

  // --- Users and company ---
  { method: 'POST',   path: '/api/users',                                   screen: 'UsersScreen',          does: 'Create a user' },
  { method: 'PATCH',  path: '/api/users/:id',                               screen: 'UsersScreen',          does: 'Change a role, switch an account on or off' },
  { method: 'PATCH',  path: '/api/companies/my-profile',                    screen: 'CompanyProfileScreen', does: 'Edit the company profile' },

  // --- Customer portal logins ---
  { method: 'POST',   path: '/api/customer-accounts/:id/approve',           screen: 'CustomerLoginsScreen', does: 'Approve a portal login' },
  { method: 'PUT',    path: '/api/customer-accounts/:id/cover',             screen: 'CustomerLoginsScreen', does: 'Set what a portal login covers' },
  { method: 'POST',   path: '/api/customer-accounts/:id/status',            screen: 'CustomerLoginsScreen', does: 'Suspend a portal login' },
  { method: 'PUT',    path: '/api/customer-accounts/:id/projects',           screen: 'CustomerLoginsScreen', does: 'Choose which projects they see' },
  { method: 'POST',   path: '/api/customer-accounts/invites',                screen: 'CustomerLoginsScreen', does: 'Invite a customer to the portal' },
  { method: 'POST',   path: '/api/customer-accounts/invites/:inviteId/revoke', screen: 'CustomerLoginsScreen', does: 'Revoke an invitation' },

  // --- Templates: quotation, payment terms, AMC letters ---
  { method: 'POST',   path: '/api/quotation-templates',                      screen: 'TemplatesScreen',  does: 'Create a quotation template' },
  { method: 'PATCH',  path: '/api/quotation-templates/:templateId',          screen: 'TemplatesScreen',  does: 'Edit a quotation template' },
  { method: 'DELETE', path: '/api/quotation-templates/:templateId',          screen: 'TemplatesScreen',  does: 'Delete a quotation template' },
  { method: 'POST',   path: '/api/payment-term-templates',                   screen: 'TemplatesScreen',  does: 'Create a payment-term set' },
  { method: 'PATCH',  path: '/api/payment-term-templates/:templateId',       screen: 'TemplatesScreen',  does: 'Edit a payment-term set' },
  { method: 'DELETE', path: '/api/payment-term-templates/:templateId',       screen: 'TemplatesScreen',  does: 'Delete a payment-term set' },
  { method: 'PUT',    path: '/api/amc-documents/templates',                  screen: 'TemplatesScreen',  does: 'Edit the AMC letter wording' },

  // --- Super Admin ---
  { method: 'POST',   path: '/api/companies',                                screen: 'PlatformScreen',   does: 'Create a company' },
  { method: 'POST',   path: '/api/companies/:id/status',                     screen: 'PlatformScreen',   does: 'Activate or suspend a company' },
  { method: 'DELETE', path: '/api/companies/:id',                            screen: 'PlatformScreen',   does: 'Delete a company' },
  { method: 'POST',   path: '/api/subscriptions/company/:companyId',         screen: 'SubscriptionsScreen', does: 'Set a company subscription' },
  { method: 'POST',   path: '/api/subscriptions/plans',                      screen: 'SubscriptionsScreen', does: 'Create a plan' },
  { method: 'PATCH',  path: '/api/subscriptions/plans/:code',                screen: 'SubscriptionsScreen', does: 'Edit a plan' },
  { method: 'POST',   path: '/api/subscriptions/plans/seed',                 screen: 'SubscriptionsScreen', does: 'Set up the standard plans' },
];

/*
 * Server writes the phone deliberately does not do, with the reason.
 * The checker counts these as answered-for, so the "missing" list only
 * ever holds work that has not been thought about.
 */
/*
 * Nothing is left off any more. The owner asked for the eight that
 * were once excused here -- creating a tenant, plan pricing, the AMC
 * letter wording -- so they are in the list above and this is empty.
 */
export const NOT_ON_THE_PHONE = [
  /* The website took the Change Stage dialog away on 16 Nov 2026: the
     checklist points ARE the stages, so the project moves itself to its
     last stage and is marked Completed once every point is done and
     approved (projectService.completeIfChecklistFinished). The endpoint
     still exists; nothing on the website calls it, so nothing here does
     either. */
  { path: '/api/projects/:id/stage', why: 'The website has no Change Stage control; the checklist advances the stage by itself.' },
  /* Taken off the phone on the owner's say-so: it asked for a milestone
     NUMBER typed from memory, while the phone's Sales Order screen cannot
     show the milestones or set the link when the order is raised. The
     website sets it where the milestones are in front of you. */
  { path: '/api/projects/:id/checklist/:i/milestone-link', why: 'The link is set on the website, where the milestones are visible.' },

  /* The AMC money, added on the website on 14 Dec 2026 and deliberately
     left there for now. Accepting a quotation as an AMC, setting how the
     cover is paid for and entering the pieces a client has paid are all
     office work done sitting down, with the quotation or the receipts in
     front of you -- not work an engineer does on a site. The phone already
     shows the AMC and its visits; when the owner wants these on it too,
     they come off this list and get a screen. */
  { path: '/api/quotations/:id/convert-to-amc', why: 'Accepting an AMC quotation is office work; the website does it.' },
  { path: '/api/contracts/:id/payment-plan', why: 'Setting how an AMC is paid for is office work; the website does it.' },
  { path: '/api/contracts/:id/payment/parts', why: 'Entering an AMC part payment is office work; the website does it.' },
  { path: '/api/contracts/:id/payment/parts/:partIndex', why: 'Correcting or removing an AMC part payment is office work; the website does it.' },
];
