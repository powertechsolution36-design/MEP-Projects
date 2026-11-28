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
  { method: 'POST',   path: '/api/inventory/categories',                    screen: 'CategoriesScreen', does: 'Add a category' },
  { method: 'PUT',    path: '/api/inventory/categories/:id',                screen: 'CategoriesScreen', does: 'Rename a category' },
  { method: 'DELETE', path: '/api/inventory/categories/:id',                screen: 'CategoriesScreen', does: 'Delete a category' },
  { method: 'POST',   path: '/api/inventory/locations',                     screen: 'CategoriesScreen', does: 'Add a location' },
  { method: 'PUT',    path: '/api/inventory/locations/:id',                 screen: 'CategoriesScreen', does: 'Rename a location' },
  { method: 'DELETE', path: '/api/inventory/locations/:id',                 screen: 'CategoriesScreen', does: 'Delete a location' },

  // --- Enquiries ---
  { method: 'POST',   path: '/api/enquiries',                               screen: 'EnquiriesScreen',  does: 'Raise an enquiry' },
  { method: 'POST',   path: '/api/enquiries/:id/follow-ups',                screen: 'EnquiriesScreen',  does: 'Log a follow-up' },
  { method: 'POST',   path: '/api/enquiries/:id/mark-lost',                 screen: 'EnquiriesScreen',  does: 'Mark an enquiry lost' },
  { method: 'POST',   path: '/api/enquiries/:id/reopen',                    screen: 'EnquiriesScreen',  does: 'Reopen an enquiry' },

  // --- Sales orders ---
  { method: 'POST',   path: '/api/sales-orders/:id/close',                  screen: 'SalesOrdersScreen', does: 'Close a sales order' },
  { method: 'POST',   path: '/api/sales-orders/:id/reopen',                 screen: 'SalesOrdersScreen', does: 'Reopen a sales order' },

  // --- Projects ---
  { method: 'POST',   path: '/api/projects/:id/checklist/:i/tick',          screen: 'ProjectsScreen',   does: 'Tick a checklist point' },
  { method: 'PATCH',  path: '/api/projects/:id/checklist/:i/remark',        screen: 'ProjectsScreen',   does: 'Write a checklist remark' },

  // --- Payments ---
  { method: 'POST',   path: '/api/payments/:id/part-payments',              screen: 'PaymentsScreen',   does: 'Record a part payment' },
  { method: 'POST',   path: '/api/payments/:id/follow-up',                  screen: 'PaymentsScreen',   does: 'Log a collection call' },

  // --- AMC contracts ---
  { method: 'POST',   path: '/api/contracts/:id/payment',                   screen: 'ContractsScreen',  does: 'Record the AMC payment' },
  { method: 'PATCH',  path: '/api/contracts/:id/visits/:i',                 screen: 'ContractsScreen',  does: 'Mark a PM visit done' },

  // --- Service ---
  { method: 'POST',   path: '/api/service-calls/:id/complete',              screen: 'ServiceCallsScreen', does: 'Complete a service call' },

  // --- Daily tasks ---
  { method: 'POST',   path: '/api/daily-tasks',                             screen: 'DailyTasksScreen', does: 'Assign a task' },
  { method: 'POST',   path: '/api/daily-tasks/:id/submit',                  screen: 'DailyTasksScreen', does: 'Submit a task as done' },
  { method: 'POST',   path: '/api/daily-tasks/:id/approve',                 screen: 'DailyTasksScreen', does: 'Approve a task' },

  // --- Checklist templates ---
  { method: 'POST',   path: '/api/checklist-templates/:id/set-default',     screen: 'ChecklistsScreen', does: 'Make a template the division default' },
  { method: 'POST',   path: '/api/checklist-templates/:id/duplicate',       screen: 'ChecklistsScreen', does: 'Duplicate a template' },

  // --- Users and company ---
  { method: 'POST',   path: '/api/users',                                   screen: 'UsersScreen',          does: 'Create a user' },
  { method: 'PATCH',  path: '/api/users/:id',                               screen: 'UsersScreen',          does: 'Change a role, switch an account on or off' },
  { method: 'PATCH',  path: '/api/companies/my-profile',                    screen: 'CompanyProfileScreen', does: 'Edit the company profile' },

  // --- Customer portal logins ---
  { method: 'POST',   path: '/api/customer-accounts/:id/approve',           screen: 'CustomerLoginsScreen', does: 'Approve a portal login' },
  { method: 'PUT',    path: '/api/customer-accounts/:id/cover',             screen: 'CustomerLoginsScreen', does: 'Set what a portal login covers' },
  { method: 'POST',   path: '/api/customer-accounts/:id/status',            screen: 'CustomerLoginsScreen', does: 'Suspend a portal login' },
];

/*
 * Server writes the phone deliberately does not do, with the reason.
 * The checker counts these as answered-for, so the "missing" list only
 * ever holds work that has not been thought about.
 */
export const NOT_ON_THE_PHONE = [
  { path: '/api/companies', why: 'Creating or deleting a tenant is a desk job with billing attached.' },
  { path: '/api/companies/:id', why: 'As above.' },
  { path: '/api/companies/:id/status', why: 'As above.' },
  { path: '/api/subscriptions/plans', why: 'Plan pricing is set once, at a desk.' },
  { path: '/api/subscriptions/plans/:code', why: 'As above.' },
  { path: '/api/subscriptions/plans/seed', why: 'A one-off setup command.' },
  { path: '/api/subscriptions/company/:companyId', why: 'Billing change; belongs with the invoice.' },
  { path: '/api/amc-documents/templates', why: 'Editing a letter template is a long-form job.' },
];
