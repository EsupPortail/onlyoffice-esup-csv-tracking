const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const manifest = require("../plugin/config.json");
const packageMetadata = require("../package.json");

test("the marketplace manifest references packaged files and uses the assigned plugin GUID", () => {
    assert.equal(manifest.guid, "asc.{D6A6E8CB-8351-4A58-9C00-F08E2FC43AB2}");
    assert.equal(manifest.name, "CSV Tracking");
    assert.equal(manifest.offered, "Consortium ESUP-Portail");
    assert.equal(manifest.version, packageMetadata.version);
    assert.equal(packageMetadata.license, "AGPL-3.0-only");
    assert.deepEqual(manifest.variations[0].EditorsSupport, ["cell"]);
    assert.equal(manifest.variations[0].isViewer, false);
    const variation = manifest.variations[0];
    const files = [variation.url, "CHANGELOG.md", "README.md", "LICENSE", ...(variation.store.screenshots || [])];
    const root = path.join(__dirname, "../plugin");
    for (const [index, suffix] of ["", "@1.25x", "@1.5x", "@1.75x", "@2x"].entries()) {
        for (const theme of ["light", "dark"]) {
            const icon = variation.icons.replace("%theme-type%(light|dark)", theme)
                .replace("%scale%(default)", suffix).replace("%extension%(png)", "png");
            const png = fs.readFileSync(path.join(root, icon));
            const size = 28 + index * 7;
            assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [size, size], icon);
            files.push(variation.store.icons[theme] + "/icon" + suffix + ".png");
        }
    }
    for (const file of files) assert.ok(fs.statSync(path.join(root, file)).isFile(), file);
});

test("French translations cover the static panel and preserve interpolation keys", () => {
    const french = require("../plugin/translations/fr-FR.json");
    assert.deepEqual(require("../plugin/translations/langs.json"), ["fr-FR"]);
    const html = fs.readFileSync(path.join(__dirname, "../plugin/index.html"), "utf8");
    for (const [, phrase] of html.matchAll(/data-translate="([^"]+)"/g)) {
        assert.ok(french[phrase], phrase);
    }
    const placeholders = value => [...value.matchAll(/\{(\w+)\}/g)].map(([, key]) => key).sort();
    for (const [source, translated] of Object.entries(french)) {
        assert.deepEqual(placeholders(translated), placeholders(source), source);
    }
});
