# Third-party components

The MIT license at the repository root covers the original Resonance code. Third-party software retains its own terms.

| Component | Version | Included material |
| --- | --- | --- |
| [Marked](https://github.com/markedjs/marked) | 17.0.5 | Vendored parser in `public/marked.umd.js`. [License](public/marked-LICENSE.md) |
| [Microsoft.Web.WebView2](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.2365.46) | 1.0.2365.46 | SDK assemblies and x64 loader. The package includes `runtime/licenses/WebView2-LICENSE.txt` and `WebView2-NOTICE.txt` |
| [Node.js](https://nodejs.org/dist/v24.16.0/) | 24.16.0 | Windows x64 executable and upstream notices in `runtime/licenses/Node-LICENSE.txt` |
| [CPython](https://www.python.org/downloads/release/python-31210/) | 3.12.10 | Windows embeddable distribution including `runtime/python/LICENSE.txt` |
| [pypdf](https://pypi.org/project/pypdf/7.4.2/) | 7.4.2 | Wheel contents and `runtime/python/pypdf-7.4.2.dist-info/licenses/LICENSE` |
| [Playwright](https://github.com/microsoft/playwright) | 1.62.1 | Development dependency only. Apache-2.0. Not distributed in the desktop ZIP |

Only Marked is checked into the source tree. The build script restores the SDK and runtimes from pinned upstream files. Their notices are preserved in the extracted application.

The separately installed Edge WebView2 Runtime, Git, Codex CLI, Claude Code and Antigravity CLI are not packaged. Product names identify compatible clients. This independent project does not confer service access or redistribute authentication material. The illustrated participant marker for Claude Code is an original generic icon, not an official logo.
