// Shared app state (session, health) and late-bound hooks set by app.js.
export const state = {
  session: null,
  health: null,
  firstRender: true,
  navigate: () => {},
  render: () => {},
  invalidateSearch: () => {},
  setTheme: () => {},
  currentTheme: () => 'dark',
};
export const isStaging = () => !state.health || state.health.env !== 'production';
