/*
 * The same tokens the web app uses, so the two read as one system.
 * Taken from new-app/frontend/src/styles/tokens.css -- if those change,
 * change these.
 */
export const colour = {
  brand: '#d92b2b',        // --primary
  brandDark: '#bb2323',
  brandTint: '#fdf0f0',    // --brand-50
  ink: '#16202e',          // --n-900, the header
  text: '#1c2733',         // --text
  muted: '#6b7482',        // --text-muted
  line: '#e3e6ec',         // --border
  lineSoft: '#eef1f5',
  surface: '#ffffff',
  bg: '#eef1f5',           // app background and the splash
  sunken: '#f4f6f9',
  ok: '#1b7a36',
  okTint: '#e6f4ea',
  warn: '#9a5b00',
  warnTint: '#fff4e5',
  danger: '#b3261e',
  dangerTint: '#fdeaea',
  onInk: '#ffffff',
  onInkMuted: '#9fb0c4',
};

export const space = (n) => n * 4;

export const radius = { sm: 8, md: 12, lg: 16, pill: 999 };

export const type = {
  title: { fontSize: 19, fontWeight: '600' },
  screen: { fontSize: 22, fontWeight: '700' },
  body: { fontSize: 14.5 },
  small: { fontSize: 12.5 },
  tiny: { fontSize: 11 },
  kpi: { fontSize: 21, fontWeight: '700' },
};

export const shadow = {
  card: {
    shadowColor: '#101828',
    shadowOpacity: 0.06,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
};
