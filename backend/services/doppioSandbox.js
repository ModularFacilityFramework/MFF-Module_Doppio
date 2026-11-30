// What a job writes (HTML reports, SVG, any file in a project) is not to be
// trusted: shown as a page of Doppio's web address, its scripts could use the
// viewer's Doppio - which runs programs - and whatever else answers on that
// address. So only Doppio's own installed interface runs there. Two ways in,
// checked against Doppio 1.6.0b1:
//
// 1. Replies. Everything but Doppio's interface is sent with a CSP "sandbox"
//    without allow-same-origin: shown as a page, it has no access to the address
//    it came from. The rule names what is trusted, so a reply nobody thought of
//    is sandboxed too.
// 2. Frames made by Doppio's page. It shows a job's HTML in a frame through
//    srcdoc, which takes the page's own origin whatever any reply header said.
//    A script ahead of Doppio's own gives every frame the page creates the same
//    sandbox. If it cannot be put in, the page is not sent.
//
// A sandboxed report runs its own scripts, but cannot load further files from
// the project: its requests no longer count as coming from Doppio's address.
const FLAGS = 'allow-scripts allow-downloads';
const POLICY = `sandbox ${FLAGS}`;

// Doppio's page itself, which has to run as its address.
const isPage = (method, pathInSession) => method === 'GET' && /^ui(\/|\/index\.html)?$/.test(pathInSession);

function needsSandbox(method, pathInSession, contentType) {
  if (isPage(method, pathInSession)) return false;
  const type = String(contentType || '');
  // The browser's PDF viewer shows nothing in a sandbox, and a PDF cannot use
  // the address.
  if (/^application\/pdf\s*(;|$)/i.test(type)) return false;
  // Doppio's installed interface files; a page or XML among them is not trusted.
  return !(pathInSession.startsWith('ui/') && type && !/html|xml/i.test(type));
}

// Runs in the browser (sent as its own source text), so it must stay
// self-contained.
function installFrameSandbox(DocumentType, flags) {
  const create = DocumentType.prototype.createElement;
  DocumentType.prototype.createElement = function createElement(name, ...rest) {
    const element = create.call(this, name, ...rest);
    if (String(name).toLowerCase() === 'iframe') element.setAttribute('sandbox', flags);
    return element;
  };
}

const PAGE_SCRIPT = `<script>(${installFrameSandbox})(Document, ${JSON.stringify(FLAGS)});</script>`;
const HEAD = /<head(\s[^>]*)?>/i;

// The page with the script first in it, or null if there is no place for it.
const guardPage = html => (HEAD.test(html) ? html.replace(HEAD, head => `${head}${PAGE_SCRIPT}`) : null);

module.exports = { FLAGS, POLICY, isPage, needsSandbox, installFrameSandbox, guardPage };
