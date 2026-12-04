// core's "?" icon and field tips (core >= 0.1.303). The texts are this module's
// user help, docs/help/doppio/ (pages) and its tips.md. An older core has
// neither component: then no icon, and the wrapped content as it is.
const NoIcon = () => null;
const NoTip = ({ children }) => children || null;

export function getHelp(coreApi) {
  const ui = coreApi.ui || {};
  return { HelpIcon: ui.HelpIcon || NoIcon, HelpTip: ui.HelpTip || NoTip };
}
