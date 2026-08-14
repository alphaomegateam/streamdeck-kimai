import commonjs from "@rollup/plugin-commonjs";
import nodeResolve from "@rollup/plugin-node-resolve";
import typescript from "@rollup/plugin-typescript";

export default {
  input: "src/plugin.ts",
  output: {
    file: "co.alphaomegateam.kimai.sdPlugin/bin/plugin.js",
    format: "es",
    sourcemap: true,
  },
  plugins: [
    typescript(),
    // `exportConditions`/`preferBuiltins` mirror Elgato's own plugin template: resolve the
    // Node build of every dependency (notably `ws`) and never shim a `node:` builtin.
    nodeResolve({ browser: false, exportConditions: ["node"], preferBuiltins: true }),
    commonjs(),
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
