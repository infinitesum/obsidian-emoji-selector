import { readFileSync, writeFileSync } from "node:fs";

const readJson = path => JSON.parse(readFileSync(path, "utf8"));
const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + "\n");

const { version } = readJson("package.json");
const manifest = readJson("manifest.json");

writeJson("manifest.json", { ...manifest, version });
writeJson("versions.json", { ...readJson("versions.json"), [version]: manifest.minAppVersion });
