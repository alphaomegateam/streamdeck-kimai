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
  external: ["ws"],
  plugins: [typescript(), nodeResolve({ browser: false }), commonjs()],
};
