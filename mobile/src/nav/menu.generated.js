/* GENERATED FILE -- do not edit.
 * Written by scripts/generate-menu.js from
 * new-app/frontend/src/nav/menuConfig.js on 2026-12-12.
 * Change the web app's menu, then run: npm run menu
 */
export const ROLE_LABELS = {
  "super": "Super Admin",
  "admin": "Admin",
  "sales": "Sales",
  "hvac_pm": "HVAC Project Manager",
  "solar_pm": "Solar Manager",
  "mep_pm": "MEP Design Manager",
  "engineer": "Engineer",
  "inventory": "Inventory Manager",
  "service_mgr": "Service Manager",
  "service_eng": "Service Engineer",
  "finance": "Finance"
};

export const MENUS = {
  "super": [
    {
      "key": "dash",
      "label": "Dashboard",
      "path": "/"
    },
    {
      "key": "companies",
      "label": "Companies",
      "path": "/admin/companies"
    },
    {
      "key": "usage",
      "label": "Client Business",
      "path": "/admin/usage"
    },
    {
      "key": "revenue",
      "label": "Revenue",
      "path": "/admin/revenue"
    },
    {
      "key": "expiring",
      "label": "Expiring Soon",
      "path": "/admin/expiring"
    },
    {
      "key": "locations",
      "label": "Locations",
      "path": "/admin/locations"
    },
    {
      "key": "reports",
      "label": "Reports",
      "path": "/reports"
    },
    {
      "key": "subscriptions",
      "label": "Subscriptions",
      "path": "/admin/subscriptions"
    }
  ],
  "admin": [
    {
      "key": "dash",
      "label": "Dashboard",
      "path": "/"
    },
    {
      "key": "clients",
      "label": "Clients",
      "path": "/clients"
    },
    {
      "key": "enquiries",
      "label": "Enquiries",
      "path": "/enquiries"
    },
    {
      "key": "sos",
      "label": "Sales Orders",
      "path": "/sales-orders"
    },
    {
      "key": "won",
      "label": "Won Enquiries",
      "path": "/enquiries/won"
    },
    {
      "key": "lost",
      "label": "Lost Enquiries",
      "path": "/enquiries/lost"
    },
    {
      "key": "projects",
      "label": "Projects",
      "path": "/projects"
    },
    {
      "key": "challans",
      "label": "Delivery Challan",
      "path": "/delivery-challans"
    },
    {
      "key": "service",
      "label": "Service Calls",
      "path": "/service-calls"
    },
    {
      "key": "pmlist",
      "label": "AMC / PM List",
      "path": "/contracts"
    },
    {
      "key": "payments",
      "label": "Payments",
      "path": "/payments"
    },
    {
      "key": "stock",
      "label": "Stock",
      "path": "/inventory/stock"
    },
    {
      "key": "invissue",
      "label": "Issue Material",
      "path": "/inventory/issue"
    },
    {
      "key": "invreturn",
      "label": "Material Returns",
      "path": "/inventory/returns"
    },
    {
      "key": "invhistory",
      "label": "Inventory Log",
      "path": "/inventory/history"
    },
    {
      "key": "users",
      "label": "Users",
      "path": "/users"
    },
    {
      "key": "team",
      "label": "Team Work",
      "path": "/team"
    },
    {
      "key": "checklists",
      "label": "Checklists",
      "path": "/checklists"
    },
    {
      "key": "soclosing",
      "label": "Closing Sales Orders",
      "path": "/sales-orders/closing"
    },
    {
      "key": "dailyTasks",
      "label": "Daily Tasks",
      "path": "/daily-tasks"
    },
    {
      "key": "customerLogins",
      "label": "Customer Logins",
      "path": "/customer-accounts"
    },
    {
      "key": "companyprofile",
      "label": "Company Profile",
      "path": "/company-profile"
    },
    {
      "key": "items",
      "label": "Items",
      "path": "/items"
    },
    {
      "key": "quotations",
      "label": "Quotations",
      "path": "/quotations"
    }
  ],
  "sales": [
    {
      "key": "dash",
      "label": "Dashboard",
      "path": "/"
    },
    {
      "key": "clients",
      "label": "Clients",
      "path": "/clients"
    },
    {
      "key": "enquiries",
      "label": "Enquiries",
      "path": "/enquiries"
    },
    {
      "key": "sos",
      "label": "Sales Orders",
      "path": "/sales-orders"
    },
    {
      "key": "won",
      "label": "Won Enquiries",
      "path": "/enquiries/won"
    },
    {
      "key": "lost",
      "label": "Lost Enquiries",
      "path": "/enquiries/lost"
    },
    {
      "key": "items",
      "label": "Items",
      "path": "/items"
    },
    {
      "key": "quotations",
      "label": "Quotations",
      "path": "/quotations"
    }
  ],
  "hvac_pm": [
    {
      "key": "dash",
      "label": "Dashboard",
      "path": "/"
    },
    {
      "key": "clients",
      "label": "Clients",
      "path": "/clients"
    },
    {
      "key": "projects",
      "label": "Projects",
      "path": "/projects"
    },
    {
      "key": "challans",
      "label": "Delivery Challan",
      "path": "/delivery-challans"
    },
    {
      "key": "quotations",
      "label": "Quotations",
      "path": "/quotations"
    },
    {
      "key": "sos",
      "label": "Sales Orders",
      "path": "/sales-orders"
    },
    {
      "key": "myservice",
      "label": "My Service Tasks",
      "path": "/my-service-tasks"
    },
    {
      "key": "dailyTasks",
      "label": "Daily Tasks",
      "path": "/daily-tasks"
    },
    {
      "key": "stock",
      "label": "Stock",
      "path": "/inventory/stock"
    },
    {
      "key": "checklists",
      "label": "Checklist Template",
      "path": "/checklists"
    },
    {
      "key": "items",
      "label": "Items",
      "path": "/items"
    },
    {
      "key": "invissue",
      "label": "Issue Material",
      "path": "/inventory/issue"
    }
  ],
  "solar_pm": [
    {
      "key": "dash",
      "label": "Dashboard",
      "path": "/"
    },
    {
      "key": "clients",
      "label": "Clients",
      "path": "/clients"
    },
    {
      "key": "enquiries",
      "label": "Enquiries",
      "path": "/enquiries"
    },
    {
      "key": "sos",
      "label": "Sales Orders",
      "path": "/sales-orders"
    },
    {
      "key": "won",
      "label": "Won Enquiries",
      "path": "/enquiries/won"
    },
    {
      "key": "lost",
      "label": "Lost Enquiries",
      "path": "/enquiries/lost"
    },
    {
      "key": "projects",
      "label": "Projects",
      "path": "/projects"
    },
    {
      "key": "challans",
      "label": "Delivery Challan",
      "path": "/delivery-challans"
    },
    {
      "key": "service",
      "label": "Service Calls",
      "path": "/service-calls"
    },
    {
      "key": "myservice",
      "label": "My Service Tasks",
      "path": "/my-service-tasks"
    },
    {
      "key": "dailyTasks",
      "label": "Daily Tasks",
      "path": "/daily-tasks"
    },
    {
      "key": "pmlist",
      "label": "AMC / PM List",
      "path": "/contracts"
    },
    {
      "key": "invissue",
      "label": "Issue Material",
      "path": "/inventory/issue"
    },
    {
      "key": "checklists",
      "label": "Checklists",
      "path": "/checklists"
    },
    {
      "key": "items",
      "label": "Items",
      "path": "/items"
    },
    {
      "key": "quotations",
      "label": "Quotations",
      "path": "/quotations"
    }
  ],
  "mep_pm": [
    {
      "key": "dash",
      "label": "Dashboard",
      "path": "/"
    },
    {
      "key": "clients",
      "label": "Clients",
      "path": "/clients"
    },
    {
      "key": "projects",
      "label": "Projects",
      "path": "/projects"
    },
    {
      "key": "challans",
      "label": "Delivery Challan",
      "path": "/delivery-challans"
    },
    {
      "key": "quotations",
      "label": "Quotations",
      "path": "/quotations"
    },
    {
      "key": "sos",
      "label": "Sales Orders",
      "path": "/sales-orders"
    },
    {
      "key": "myservice",
      "label": "My Service Tasks",
      "path": "/my-service-tasks"
    },
    {
      "key": "dailyTasks",
      "label": "Daily Tasks",
      "path": "/daily-tasks"
    },
    {
      "key": "checklists",
      "label": "Checklist Template",
      "path": "/checklists"
    },
    {
      "key": "items",
      "label": "Items",
      "path": "/items"
    },
    {
      "key": "invissue",
      "label": "Issue Material",
      "path": "/inventory/issue"
    }
  ],
  "engineer": [
    {
      "key": "dash",
      "label": "My Work",
      "path": "/"
    },
    {
      "key": "dailyTasks",
      "label": "Daily Tasks",
      "path": "/daily-tasks"
    },
    {
      "key": "mymaterial",
      "label": "My Material",
      "path": "/my-material"
    },
    {
      "key": "invissue",
      "label": "Issue Material",
      "path": "/inventory/issue"
    }
  ],
  "inventory": [
    {
      "key": "dash",
      "label": "Dashboard",
      "path": "/"
    },
    {
      "key": "clients",
      "label": "Clients",
      "path": "/clients"
    },
    {
      "key": "stock",
      "label": "Stock",
      "path": "/inventory/stock"
    },
    {
      "key": "invissue",
      "label": "Issue Material",
      "path": "/inventory/issue"
    },
    {
      "key": "invreturn",
      "label": "Material Returns",
      "path": "/inventory/returns"
    },
    {
      "key": "invtransfer",
      "label": "Stock Transfer",
      "path": "/inventory/transfer"
    },
    {
      "key": "challans",
      "label": "Delivery Challan",
      "path": "/delivery-challans"
    },
    {
      "key": "invcats",
      "label": "Categories & Locations",
      "path": "/inventory/categories"
    },
    {
      "key": "invhistory",
      "label": "Transactions",
      "path": "/inventory/history"
    }
  ],
  "service_mgr": [
    {
      "key": "dash",
      "label": "Dashboard",
      "path": "/"
    },
    {
      "key": "clients",
      "label": "Clients",
      "path": "/clients"
    },
    {
      "key": "service",
      "label": "Service Calls",
      "path": "/service-calls"
    },
    {
      "key": "pmlist",
      "label": "AMC / PM List",
      "path": "/contracts"
    },
    {
      "key": "stock",
      "label": "Stock",
      "path": "/inventory/stock"
    },
    {
      "key": "dailyTasks",
      "label": "Daily Tasks",
      "path": "/daily-tasks"
    },
    {
      "key": "customerLogins",
      "label": "Customer Logins",
      "path": "/customer-accounts"
    },
    {
      "key": "invissue",
      "label": "Issue Material",
      "path": "/inventory/issue"
    }
  ],
  "service_eng": [
    {
      "key": "dash",
      "label": "My Service Jobs",
      "path": "/"
    },
    {
      "key": "dailyTasks",
      "label": "Daily Tasks",
      "path": "/daily-tasks"
    },
    {
      "key": "mymaterial",
      "label": "My Material",
      "path": "/my-material"
    },
    {
      "key": "invissue",
      "label": "Issue Material",
      "path": "/inventory/issue"
    }
  ],
  "finance": [
    {
      "key": "dash",
      "label": "Dashboard",
      "path": "/"
    },
    {
      "key": "clients",
      "label": "Clients",
      "path": "/clients"
    },
    {
      "key": "payments",
      "label": "Pending Payments",
      "path": "/payments"
    },
    {
      "key": "sos",
      "label": "Sales Orders",
      "path": "/sales-orders"
    },
    {
      "key": "soclosing",
      "label": "Closing Sales Orders",
      "path": "/sales-orders/closing"
    },
    {
      "key": "quotations",
      "label": "Quotations",
      "path": "/quotations"
    },
    {
      "key": "items",
      "label": "Items",
      "path": "/items"
    }
  ]
};

export function menuForRole(role) {
  return MENUS[role] || [];
}
