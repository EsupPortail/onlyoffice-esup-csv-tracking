const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "../plugin/scripts/csv-workbook.js"), "utf8");
const headers = "Date;Event;Category;Email;Description;Note;Amount;ID";
const csv = (...ids) => [headers, ...ids.map(id => '2026-11-20;Conference;Standard;a@example.org;"A; B";;1200;' + id)]
    .join("\r\n");

function configFor(source, id = "test-workbook") {
    return {
        version: 1, source, id, separator: ";", key: "ID", keepMissing: false,
        columns: headers.split(";").map(name => ({ name, type: name === "Amount" ? "number" : "text" }))
    };
}

function worksheet() {
    const cells = new Map();
    return {
        SetColumnWidth() {},
        GetUsedRange() {
            return {
                GetRowsCount: () => Math.max(1, ...[...cells.keys()].map(key => Number(key.match(/\d+$/)[0]))),
                GetColumnsCount: () => Math.max(1, ...[...cells.keys()].map(key => key.charCodeAt(0) - 64))
            };
        },
        GetRange(address) {
            const [first, last = first] = address.split(":");
            const parse = cell => {
                const [, letters, row] = /^([A-Z]+)([0-9]+)$/.exec(cell);
                return [[...letters].reduce((col, letter) => col * 26 + letter.charCodeAt(0) - 64, 0), Number(row)];
            };
            const [column, firstRow] = parse(first);
            const [lastColumn, lastRow] = parse(last);
            const letters = col => col <= 26 ? String.fromCharCode(64 + col)
                : letters(Math.floor((col - 1) / 26)) + letters((col - 1) % 26 + 1);
            const keys = Array.from({ length: lastRow - firstRow + 1 }, (_, row) =>
                Array.from({ length: lastColumn - column + 1 }, (_, col) =>
                    letters(column + col) + (firstRow + row)));
            return {
                address,
                SetNumberFormat() {},
                GetValidation: () => ({ Add() {}, SetInCellDropdown() {} }),
                GetValue() {
                    const values = keys.map(row => row.map(key => {
                        const value = cells.get(key) ?? "";
                        return typeof value === "string" && value.startsWith("=") ? 12 : value;
                    }));
                    return first === last ? values[0][0] : values;
                },
                SetValue(data) {
                    keys.forEach((row, r) => row.forEach((key, c) => {
                        const value = Array.isArray(data) ? data[r][c] : data;
                        cells.set(key, value);
                    }));
                    return true;
                },
                GetFormula() {
                    return cells.get(first) ?? "";
                },
                Copy(destination) {
                    const offset = parse(destination.address)[1] - firstRow;
                    destination.SetValue(cells.get(first).replace(/G(\d+)/g,
                        (_, row) => "G" + (Number(row) + offset)));
                }
            };
        }
    };
}

test("refresh keeps checks by ID through reordering, removal and return", () => {
    const sheets = new Map();
    const Api = {
        GetSheet: name => sheets.get(name),
        GetAllPivotTables: () => [],
        AddSheet(name) {
            sheets.set(name, worksheet());
        }
    };
    const context = vm.createContext({ Api, Asc: { scope: {} } });
    const { parseCsv, readCsvRows } = vm.runInContext(script + "\n({parseCsv, readCsvRows})", context);
    const sync = (source, ...ids) => {
        const config = configFor(source);
        context.Asc.scope.csvRefresh = {
            config, headers: headers.split(";"), importedRows: readCsvRows(parseCsv(csv(...ids), ";"), config)
        };
        return vm.runInContext("updateWorkbook()", context);
    };
    const source = "https://data.example.org/1/records.csv";
    assert.equal(sync(source).pivots, 0);
    const firstImport = sync(source, "0001", "1234567890123456789");
    assert.equal(firstImport.added, 2);
    assert.equal(firstImport.pivots, 0);
    assert.deepEqual([...sheets.keys()], ["CSV_Tracking", "Configuration suivi CSV"]);
    const trackingSheet = sheets.get("CSV_Tracking");
    assert.equal(trackingSheet.GetRange("I1").GetValue(), "");
    assert.equal(vm.runInContext("readWorkbookSource().source", context), source);
    trackingSheet.GetRange("I1").SetValue("Verified");
    trackingSheet.GetRange("I2").SetValue("☑");
    trackingSheet.GetRange("J1").SetValue("Category");
    trackingSheet.GetRange("K1").SetValue("Comment");
    trackingSheet.GetRange("K2").SetValue("Checked");
    trackingSheet.GetRange("L1").SetValue("Euros");
    trackingSheet.GetRange("L2").SetValue("=G2/100");
    trackingSheet.GetRange("L3").SetValue("=G3/100");

    const refreshes = [];
    let address = "$A$1:$H$3";
    let observedAmount;
    let calculatedFormula;
    Api.Calculate = () => { calculatedFormula = trackingSheet.GetRange("L4").GetFormula(); };
    let formulaInCache;
    let customAddress = "$A$1:$L$3";
    let customRefreshes = 0;
    Api.GetAllPivotTables = () => [{
        GetSource: () => ({
            GetWorksheet: () => ({ GetName: () => "CSV_Tracking" }),
            GetAddress: () => address
        }),
        SetSource: range => {
            address = range.address;
            refreshes.push(address);
            observedAmount = trackingSheet.GetRange("G4").GetValue();
        },
        RefreshTable: () => refreshes.push(address)
    }, {
        GetSource: () => ({
            GetWorksheet: () => ({ GetName: () => "CSV_Tracking" }),
            GetAddress: () => customAddress
        }),
        SetSource: range => {
            customAddress = range.address;
            formulaInCache = calculatedFormula;
        },
        RefreshTable: () => { customRefreshes++; }
    }, {
        GetSource: () => ({ GetWorksheet: () => ({ GetName: () => "Other source" }) }),
        RefreshTable: () => assert.fail("Unrelated pivot must not be refreshed")
    }];
    const updated = sync(source, "1234567890123456789", "0003", "0001");
    assert.equal(updated.added, 1);
    assert.equal(updated.pivots, 2);
    assert.equal(customAddress, "A1:L4");
    assert.equal(trackingSheet.GetRange("I1").GetValue(), "Verified");
    assert.equal(trackingSheet.GetRange("I4").GetValue(), "");
    assert.equal(trackingSheet.GetRange("L4").GetFormula(), "=G4/100");
    assert.equal(updated.formulaErrors, 0);
    assert.equal(updated.pivotErrors, 0);
    assert.equal(observedAmount, 1200);
    assert.equal(formulaInCache, "=G4/100");
    assert.deepEqual(refreshes, ["A1:H4"]);
    trackingSheet.GetRange("J1").SetValue("");
    const incompletePivotSource = sync(source, "1234567890123456789", "0003", "0001");
    assert.equal(incompletePivotSource.pivots, 1);
    assert.equal(incompletePivotSource.pivotsWithoutHeaders, 1);
    assert.equal(customRefreshes, 0);
    trackingSheet.GetRange("J1").SetValue("Category");
    assert.equal(sync(source, "1234567890123456789", "0003", "0001").pivots, 2);
    assert.equal(customRefreshes, 1);
    assert.deepEqual(refreshes, ["A1:H4", "A1:H4", "A1:H4"]);
    assert.equal(trackingSheet.GetRange("H2").GetValue(), "0001");
    assert.equal(trackingSheet.GetRange("K2").GetValue(), "Checked");
    assert.equal(trackingSheet.GetRange("L2").GetFormula(), "=G2/100");
    assert.equal(trackingSheet.GetRange("I2").GetValue(), "☑");

    assert.equal(sync(source).imported, 0);
    assert.equal(refreshes.at(-1), "A1:H4");
    assert.equal(trackingSheet.GetRange("G2").GetValue(), "");
    assert.equal(trackingSheet.GetRange("H4").GetValue(), "0003");
    assert.equal(trackingSheet.GetRange("K2").GetValue(), "Checked");
    assert.equal(sync(source, "0001").added, 0);
    assert.equal(trackingSheet.GetRange("G2").GetValue(), 1200);
    assert.equal(trackingSheet.GetRange("K2").GetValue(), "Checked");
    assert.ok(sync(source.replace("/1/", "/2/"), "0001").error);
    trackingSheet.GetRange("L5").SetValue("manual entry");
    assert.equal(sync(source, "0001", "0004", "0005").added, 2);
    assert.equal(trackingSheet.GetRange("L5").GetValue(), "manual entry");
    assert.equal(trackingSheet.GetRange("L6").GetFormula(), "=G6/100");
    assert.equal(trackingSheet.GetRange("I2").GetValue(), "☑");
    assert.deepEqual([...sheets.keys()], ["CSV_Tracking", "Configuration suivi CSV"]);
});

test("CSV parser validates the format before the workbook is touched", () => {
    const { parseCsv, readCsvRows } = vm.runInNewContext(script + "\n({parseCsv, readCsvRows})");
    const read = value => readCsvRows(parseCsv(value, ";"), configFor("https://data.example.org/records.csv"));
    const [row] = read("\uFEFF" + csv("0001").replace('"A; B"', '"Équipe; ""A""\nParis"'));
    assert.equal(row[4], 'Équipe; "A"\nParis');
    assert.equal(row[6], 1200);
    assert.equal(row[7], "0001");
    assert.throws(() => read(csv("1", "1")), /duplicate/);
    assert.throws(() => read(csv("1").replace('"A; B"', '=1+2')), /unsafe text/);
    assert.throws(() => read(csv("1").replace('"A; B"', '"incomplet')), /inside a quoted field/);
});

test("opening the plugin refreshes the CSV linked to the workbook with its saved token", async () => {
    const plugin = fs.readFileSync(path.join(__dirname, "../plugin/scripts/pluginCode.js"), "utf8");
    const source = "https://data.example.org/records.csv";
    const token = "a".repeat(43);
    const id = "12345678-1234-1234-1234-123456789abc";
    const storage = new Map([["csv-tracking:bearer:" + id + ":" + source, token]]);
    const elements = new Map();
    const requests = [];
    let workbookUpdate;
    const Asc = { plugin: {
        callCommand(command, close, recalculate, callback) {
            if (command.name === "readWorkbookSource") {
                callback(configFor(source, id));
            } else {
                workbookUpdate = Asc.scope.csvRefresh;
                callback({ imported: 1, added: 0, pivots: 1, pivotErrors: 0 });
            }
        }
    } };
    vm.runInNewContext(script + "\n" + plugin, {
        Asc, URL, navigator: {},
        localStorage: { getItem: key => storage.get(key) },
        document: {
            getElementById(id) {
                if (!elements.has(id)) elements.set(id, { value: "", addEventListener() {} });
                return elements.get(id);
            }
        },
        async fetch(url, options) {
            requests.push([url, options.headers.Authorization]);
            return { ok: true, headers: { get: () => "text/csv" }, text: async () => csv("0001") };
        }
    });

    await Asc.plugin.init();
    await Asc.plugin.init();
    assert.deepEqual(requests, [[source, "Bearer " + token]]);
    assert.equal(workbookUpdate.config.source, source);
    assert.equal(workbookUpdate.importedRows[0][7], "0001");
    assert.ok(!JSON.stringify(workbookUpdate).includes(token));
    assert.equal(elements.get("export-token").value, "");
    assert.match(elements.get("status").textContent, /Pivot tables refreshed: 1/);
});

test("blank lines are skipped without discarding explicit fields or multiline data", () => {
    const { parseCsv, csvHeaders, readCsvRows } = vm.runInNewContext(script + "\n({parseCsv, csvHeaders, readCsvRows})");
    const config = { key: "id", columns: [{ name: "id" }, { name: "note" }] };
    for (const eol of ["\n", "\r\n", "\r"]) {
        const input = ['\uFEFF', 'id;note', '', '1;"a', '', 'b"', '  ', '', '2;c', '', '  '].join(eol);
        const rows = readCsvRows(parseCsv(input, ";"), config);
        assert.deepEqual(Array.from(rows, row => [...row]), [["1", "a" + eol + eol + "b"], ["2", "c"]]);
    }
    assert.throws(() => csvHeaders(parseCsv("\n  \n", ";")), /headers/);
    for (const row of [";", ";note", '""', "1;duplicate"]) {
        assert.throws(() => readCsvRows(parseCsv("id;note\n1;ok\n" + row + "\n", ";"), config), /empty key/);
    }
    assert.equal(parseCsv('id\n""\n', ";").length, 2);
});

test("the documented project exports keep text IDs and import numeric hours", () => {
    const { parseCsv, readCsvRows } = vm.runInNewContext(script + "\n({parseCsv, readCsvRows})");
    const columns = ["project_id", "name", "department", "status", "hours"]
        .map(name => ({ name, type: name === "hours" ? "number" : "text" }));
    const projects = version => {
        const input = fs.readFileSync(path.join(__dirname, "../docs/examples/projects-v" + version + ".csv"), "utf8");
        return Array.from(readCsvRows(parseCsv(input, ","), { columns, key: "project_id" }), row => [row[0], row[4]]);
    };
    assert.deepEqual(projects(1), [["0001", 12.5], ["0002", 8], ["0003", 3.75]]);
    assert.deepEqual(projects(2), [["0002", 14], ["0001", 18.5], ["0003", 3.75], ["0004", 6]]);
});
