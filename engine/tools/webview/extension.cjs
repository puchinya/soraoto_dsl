// Opens the page in a webview, writes what it says to result.json, and closes the window.
const vscode = require("vscode"), fs = require("fs"), path = require("path");
exports.activate = () => {
  const dir = path.join(__dirname, "files"), end = (r) => { fs.writeFileSync(path.join(__dirname, "result.json"), JSON.stringify(r, null, 1)); vscode.commands.executeCommand("workbench.action.quit"); };
  const panel = vscode.window.createWebviewPanel("soraoto", "soraoto", 1, { enableScripts: true, localResourceRoots: [vscode.Uri.file(dir)] }), { webview } = panel;
  let part = {};
  webview.onDidReceiveMessage((m) => { if (m.part) part = m.part; else end({ vscode: vscode.version, ...m }); });
  setTimeout(() => end({ error: "no answer in 170 s", ...part }), 170_000);
  const files = Object.fromEntries(fs.readdirSync(dir).map((n) => [n, webview.asWebviewUri(vscode.Uri.file(path.join(dir, n))).toString()])), from = webview.cspSource;
  webview.html = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob: ${from}; worker-src blob:; connect-src ${from};"><script>const FILES = ${JSON.stringify(files)}, said = acquireVsCodeApi(); for (const kind of ["error", "unhandledrejection", "securitypolicyviolation"]) addEventListener(kind, (e) => said.postMessage({ error: kind + ": " + (e.message ?? e.reason ?? e.violatedDirective + " " + e.blockedURI) }), true);</script><script type="module" src="${files["page.js"]}"></script>`;
};
