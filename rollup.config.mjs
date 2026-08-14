import commonjs from "@rollup/plugin-commonjs";
import nodeResolve from "@rollup/plugin-node-resolve";
import typescript from "@rollup/plugin-typescript";

/**
 * Third-party packages whose code ends up inside `bin/plugin.js`.
 *
 * `bin/plugin.js` is a single-file bundle, so it contains substantial portions of each of
 * these. MIT and 0BSD both require their copyright + permission notice to travel with the
 * code, which for a bundle means: in the bundle. That is what {@link banner} emits, and it
 * is a hard requirement for a public Marketplace listing.
 *
 * This list is NOT trusted blindly — {@link verifyLicenseNotice} walks the finished module
 * graph at build time and fails the build if a package appears in the bundle without an
 * entry here, so adding a dependency cannot silently drop its notice.
 *
 * Derived from the bundle itself, not from `package.json`: `package-lock.json` lists plenty
 * of packages that are dev-only or tree-shaken away. To re-derive by hand (`require()` on a
 * `.js.map` file throws — Node picks the CJS loader off the extension and it is not JSON —
 * so this reads and parses it explicitly):
 *
 *   node -e "const fs=require('fs'); \
 *     const m=JSON.parse(fs.readFileSync('./co.alphaomegateam.kimai.sdPlugin/bin/plugin.js.map', 'utf8')); \
 *     console.log([...new Set(m.sources.filter(s=>s.includes('node_modules/')) \
 *       .map(s=>{const p=s.split('node_modules/').pop().split('/'); \
 *       return p[0][0]==='@'?p[0]+'/'+p[1]:p[0];}))].sort().join('\n'))"
 *
 * Copyright lines are copied verbatim from each package's own LICENSE file in
 * `node_modules/`.
 */
const NOTICES = [
  { name: "@elgato/streamdeck", license: "MIT", copyright: ["Copyright (c) Corsair Memory Inc."] },
  { name: "@elgato/utils", license: "MIT", copyright: ["Copyright (c) Corsair Memory Inc."] },
  { name: "@elgato/schemas", license: "MIT", copyright: ["Copyright (c) 2023 Corsair Memory Inc."] },
  {
    name: "ws",
    license: "MIT",
    copyright: [
      "Copyright (c) 2011 Einar Otto Stangvik <einaros@gmail.com>",
      "Copyright (c) 2013 Arnout Kazemier and contributors",
      "Copyright (c) 2016 Luigi Pinca and contributors",
    ],
  },
  { name: "zod", license: "MIT", copyright: ["Copyright (c) 2025 Colin McDonnell"] },
  { name: "tslib", license: "0BSD", copyright: ["Copyright (c) Microsoft Corporation."] },
];

const MIT_TEXT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this
software and associated documentation files (the "Software"), to deal in the Software
without restriction, including without limitation the rights to use, copy, modify, merge,
publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons
to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR
PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE
FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.`;

const BSD0_TEXT = `Permission to use, copy, modify, and/or distribute this software for any purpose with or
without fee is hereby granted.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO
THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT
SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR
ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF
CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE
OR PERFORMANCE OF THIS SOFTWARE.`;

/** The notice block prepended to the bundle. Mirrors what `ui/lib/sdpi-components.js` does. */
const banner = [
  "/**!",
  " * @license",
  " * Kimai Timers for Stream Deck, Copyright (c) Alpha Omega Team. MIT.",
  " *",
  " * This file is a bundle and contains substantial portions of the third-party packages",
  " * listed below, reproduced with the copyright and permission notices their licenses",
  " * require. Each package remains under its own license.",
  " *",
  ...NOTICES.flatMap((n) => [` * ${n.name} — ${n.license}`, ...n.copyright.map((c) => ` *   ${c}`)]),
  " *",
  " * MIT License — applies to this plugin and to every package marked MIT above:",
  ...MIT_TEXT.split("\n").map((l) => (l ? ` * ${l}` : " *")),
  " *",
  " * BSD Zero Clause License (0BSD) — applies to tslib:",
  ...BSD0_TEXT.split("\n").map((l) => (l ? ` * ${l}` : " *")),
  " */",
].join("\n");

/** Package name for a module id under `node_modules`, or `null` for first-party source. */
function packageOf(id) {
  const marker = "node_modules/";
  const at = id.lastIndexOf(marker);
  if (at < 0) return null;
  const parts = id.slice(at + marker.length).split("/");
  return parts[0].startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0];
}

/**
 * Fails the build if the bundle pulled in a package that {@link NOTICES} does not cover.
 *
 * Without this, `npm install <something>` silently ships unattributed third-party code —
 * the exact defect this banner exists to fix, reintroduced by the next dependency.
 */
const verifyLicenseNotice = {
  name: "verify-license-notice",
  generateBundle() {
    const bundled = new Set();
    for (const id of this.getModuleIds()) {
      const pkg = packageOf(id);
      if (pkg) bundled.add(pkg);
    }

    const covered = new Set(NOTICES.map((n) => n.name));
    const missing = [...bundled].filter((p) => !covered.has(p)).sort();
    if (missing.length > 0) {
      this.error(
        `Bundled with no license notice: ${missing.join(", ")}. ` +
          `Add each one (name, license, verbatim copyright lines from its LICENSE file) to NOTICES in rollup.config.mjs.`,
      );
    }
  },
};

export default {
  input: "src/plugin.ts",
  output: {
    file: "co.alphaomegateam.kimai.sdPlugin/bin/plugin.js",
    format: "es",
    sourcemap: true,
    banner,
  },
  plugins: [
    typescript(),
    // `exportConditions`/`preferBuiltins` mirror Elgato's own plugin template: resolve the
    // Node build of every dependency (notably `ws`) and never shim a `node:` builtin.
    nodeResolve({ browser: false, exportConditions: ["node"], preferBuiltins: true }),
    commonjs(),
    verifyLicenseNotice,
    {
      // A packed .streamDeckPlugin installs to a bare directory under the Stream Deck app's
      // Plugins folder, with no package.json anywhere above it — the repo root's
      // `"type": "module"` only applies in dev via `streamdeck link`. Without this file the
      // ESM bundle's module type is left to Node's syntax detection. Emitting it makes the
      // bundle's format explicit, exactly as the official template does.
      name: "emit-module-package-file",
      generateBundle() {
        this.emitFile({ fileName: "package.json", source: `{ "type": "module" }\n`, type: "asset" });
      },
    },
  ],
};
