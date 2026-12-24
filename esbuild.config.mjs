import { readFileSync } from "node:fs";
import esbuild from "esbuild";
import { builtinModules } from "node:module";

const prod = process.argv[2] === "production";
const options = {
  banner: { js: '/*! fastest-levenshtein\n' + readFileSync("node_modules/fastest-levenshtein/LICENSE.md", "utf8") + '*/' },
  entryPoints: ["main.ts"],
  bundle: true,
  external: ["obsidian", "electron", "@codemirror/*", "@lezer/*", ...builtinModules],
  format: "cjs",
  target: "es2018",
  define: { "process.env.NODE_ENV": JSON.stringify(prod ? "production" : "development") },
  minify: prod,
  sourcemap: prod ? false : "inline",
  logLevel: "info",
  outfile: "main.js",
};

if (prod) {
  await esbuild.build(options);
} else {
  const context = await esbuild.context(options);
  await context.watch();
}
