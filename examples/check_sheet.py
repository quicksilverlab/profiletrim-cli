"""Offline worksheet regression tests. Requires openpyxl and LibreOffice (soffice).

Use a trusted copy of renewal.xlsx. Only synthetic cases are generated and saved.
"""
from pathlib import Path
import subprocess
import tempfile
from zipfile import ZipFile

from openpyxl import load_workbook


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def check(source, folder):
    with ZipFile(source) as archive:
        require(all(name.endswith((".xml", ".rels")) for name in archive.namelist()), "Binary content")
        for name in archive.namelist():
            content = archive.read(name)
            require(b'TargetMode="External"' not in content and b"externalLink" not in content, "External link")
            require(b"macroEnabled" not in content, "Unexpected macros")
    book = load_workbook(source)
    require(book.sheetnames == ["Renewal", "Worked example"], "Expected exactly two sheets")
    empty, demo = book.worksheets
    inputs = [9, 10, 11, 12, 13, 15, 16, 17, 19, 20, 21, 22, 23, 25, 26, 27, 28, 29, 33, 34, 35]
    for sheet in (empty, demo):
        editable = {c.coordinate for row in sheet for c in row if not c.protection.locked}
        require(sheet.protection.sheet and editable == {f"B{i}" for i in inputs}, "Input protection")
        require(sheet.sheet_state == "visible", "Hidden sheet")
        require(len(sheet.data_validations.dataValidation) == len(inputs), "Missing validation")
    require(all(empty[f"B{i}"].value is None for i in inputs), "Working sheet must be empty")
    for cell in ["B4", "C4", "B5", "B6", "B7", "B30", "B31", "B36", "B37", "B38"]:
        require(empty[cell].data_type == "f" and empty[cell].value == demo[cell].value, cell)
    cases = {
        empty.title: {"B4": "Hold", "B5": None, "B6": None, "B7": None,
                      "B30": None, "B31": None, "B36": None, "B37": None, "B38": None},
        demo.title: {"B4": "No sale", "B5": 5000, "B6": 300, "B7": 0, "B30": -19,
                     "B31": -19, "B36": 50, "B37": 31, "B38": -19},
    }
    preview = load_workbook(source, data_only=True)
    for name, expected in cases.items():
        for cell, value in expected.items():
            require(preview[name][cell].value == value, f"Cached {name} {cell}")

    def add(name, changes, decision="Hold", **extra):
        sheet = book.copy_worksheet(demo)
        sheet.title = name
        for row, value in {23: "No", 28: 230, **changes}.items():
            sheet[f"B{row}"] = value
        cases[name] = {"B4": decision, **extra}
        if decision == "Hold":
            cases[name].update(B30=None, B31=None)

    add("review", {}, "Review", B30=31, B31=31, B38=31)
    add("forecast", {16: 104000}, B5=-4000)
    add("sent", {15: 100001}, B5=-1)
    add("exact limits", {16: 100000, 19: 24, 20: 73}, "Review", B5=0, B6=300, B7=0)
    add("growth", {12: 1}, B6=301, B7=-1)
    add("too large", {12: 1, 13: 310}, B6=301, B7=9)
    add("excluded", {13: 299}, B7=-1)
    add("eligible already", {9: 10000}, "No sale", B6=0, B30=None, B31=None)
    add("past actuals", {15: 99999, 16: 0}, B5=1)
    add("costlier alternative", {28: 500}, B38=None)
    add("costlier current", {28: 500, 25: 185}, B38=None)
    add("formula number", {19: "=1+1"})
    add("formula flag", {22: '="Yes"'})
    add("formula actual", {35: '="Yes"'}, "Review", B36=None, B37=None, B38=None)
    add("cost threshold", {29: 31}, "No sale", B31=0)
    add("one cent", {29: 30.99}, "Review", B31=0.01)
    add("alternative", {28: 190}, "No sale", B30=-9, B38=-9)
    add("zero service fee", {23: "Yes", 28: 180, 34: 0}, "No sale", B37=50, B38=0)
    add("conflicting prices", {23: "Yes", 28: 185}, B38=None)
    add("invoice conflict", {23: "Yes", 28: 180, 33: 200}, "No sale", B36=30, B37=11, B38=None)
    add("no actuals", {33: None, 34: None, 35: None}, "Review", B36=None, B37=None, B38=None)
    add("not comparable", {35: "No"}, "Review", B36=None, B37=None, B38=None)
    add("no original terms", {21: "No"}, B38=None)
    for row in inputs[:-3]:
        add(f"blank {row}", {row: None})
        add(f"invalid {row}", {row: "unknown"})
    for row, value in [(9, 11001), (9, 0.1), (10, 10000), (11, 0), (12, -1), (13, 10301),
                       (16, -1000), (17, 0), (19, 25), (20, 72), (22, "No"), (26, 180.001),
                       (27, -1), (28, True), (29, -5)]:
        add(f"boundary {row} {value}", {row: value})
    for row, value in [(33, -1), (34, 0.111), (35, None)]:
        add(f"bill {row}", {row: value}, "Review", B36=None, B37=None, B38=None)

    # Rewriting strips cached formula values. Calc must actually compute every case.
    batch = folder / "synthetic.xlsx"
    book.save(batch)
    out = folder / "recalculated"
    out.mkdir()
    subprocess.run(["soffice", "-env:UserInstallation=" + (folder / "profile").as_uri(),
                    "--headless", "--convert-to", "xlsx", "--outdir", str(out), str(batch)],
                   check=True, stdout=subprocess.DEVNULL, timeout=100)
    actual = load_workbook(out / batch.name, data_only=True)
    for name, expected in cases.items():
        sheet = actual[name]
        require(all(c.data_type != "e" for row in sheet for c in row), f"{name} formula error")
        require(sheet["C4"].value, f"{name} missing explanation")
        for cell, value in expected.items():
            got = sheet[cell].value
            require(got == value or (got == "" and value is None), f"{name} {cell} expected {value}, got {got}")
    print(f"{len(cases)} synthetic worksheets recalculated and checked.")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as work:
        check(Path(__file__).with_name("renewal.xlsx"), Path(work).resolve())
