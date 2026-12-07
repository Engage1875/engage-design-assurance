#!/usr/bin/env python3
"""Turn an AECOM drawing register / MIDP workbook into ENGAGE DEP sample deliverables.

Usage
  python3 tools/dep/import_register.py REGISTER.xlsx [--config tools/dep/ahr-rt0.config.json]
                                       [--out data/dep-sample.json]

What it does
  * Reads every tab named in the config. Each tab has its own layout, so the columns are
    found from the sheet itself: the reference number is any cell shaped like
    PROJECT-ORG-FAC-LV-TY-RL-NNNNNN, the title is the next text cell to its right, and the
    stage revision columns are the columns labelled 100% SD / 100% DD / IFT (or 100% TD) /
    IFC in the "Design Stage" row, with their dates in the row below.
  * Selects deliverables per discipline: rows on the config's facility (RT0) of the listed
    sheet types, minus the "exclude" patterns, limited to the "only" patterns when given,
    plus the "extra" general sheets named one by one.
  * A stage counts as a planned issue when its cell holds a revision such as S00, D00, T00
    or K00. Blank, N/A and VOID cells are not planned issues. With accepted_on_issue, every
    planned issue is recorded as accepted on that stage's date.
  * Marks general notes, legends, cover sheets, lists of drawings and typical / standard
    details as general sheets (the app weights these at 5% of a normal deliverable, a setting).
  * Cleans what it finds and reports it: duplicate reference numbers (first kept), project
    codes that differ from the config's, stages whose dates differ between tabs.

Needs openpyxl (pip install openpyxl). The workbook itself is not stored in the repository.
"""
import argparse
import datetime as dt
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
REF = re.compile(r"^\s*([A-Z0-9]+)-([A-Z0-9]+)-([A-Z0-9]{3})-([A-Z0-9]{2})-([A-Z0-9]{2})-([A-Z0-9]{2})-(\d{6})\s*$")
REV = re.compile(r"^[A-Z]\d{2}$")
STAGE_KEYS = [("SD", re.compile(r"\bSD\b")), ("DD", re.compile(r"\bDD\b")),
              ("IFT", re.compile(r"\b(IFT|TD)\b")), ("IFC", re.compile(r"\bIFC\b"))]


def clean(v):
    return re.sub(r"\s+", " ", str(v)).strip() if v is not None else ""


def stage_columns(rows):
    """{stage: (column index, date or None)} from the row holding 'Design Stage'."""
    for i, r in enumerate(rows[:15]):
        cells = [clean(c).upper() for c in r]
        if not any(c == "DESIGN STAGE" for c in cells):
            continue
        out = {}
        for j, c in enumerate(cells):
            if c == "DESIGN STAGE":
                continue
            for key, rx in STAGE_KEYS:
                if key not in out and rx.search(c):
                    d = rows[i + 1][j] if i + 1 < len(rows) and j < len(rows[i + 1]) else None
                    out[key] = (j, d.date().isoformat() if isinstance(d, dt.datetime) else None)
        return out
    return {}


def read_tab(ws):
    rows = [list(r) for r in ws.iter_rows(max_col=40, values_only=True)]
    cols = stage_columns(rows)
    found = []
    for n, r in enumerate(rows, start=1):
        for j, c in enumerate(r):
            m = REF.match(c) if isinstance(c, str) else None
            if not m:
                continue
            title = next((clean(x) for x in r[j + 1:] if isinstance(x, str) and clean(x)), "")
            revs = {}
            for st, (k, _) in cols.items():
                v = clean(r[k]).upper() if k < len(r) else ""
                revs[st] = v
            found.append({"ref": "-".join(m.groups()), "parts": m.groups(), "title": title, "revs": revs, "row": n,
                          "void": any(clean(v).upper().startswith("VOID") for v in r[j + 1:])})
            break
    return cols, found


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("xlsx")
    ap.add_argument("--config", default=str(ROOT / "tools/dep/ahr-rt0.config.json"))
    ap.add_argument("--out", default=str(ROOT / "data/dep-sample.json"))
    a = ap.parse_args()
    try:
        import openpyxl
    except ImportError:
        sys.exit("import_register: needs openpyxl (pip install openpyxl)")
    cfg = json.loads(pathlib.Path(a.config).read_text())
    wb = openpyxl.load_workbook(a.xlsx, read_only=True, data_only=True)
    gen_rx = [re.compile(p) for p in cfg["generic_title_patterns"]]
    notes, items, seen, stage_dates = [], [], {}, {}
    # whole-workbook checks, reported even where they fall outside the sample
    every, voided = {}, {}
    for tab in wb.sheetnames:
        for i, r in enumerate(wb[tab].iter_rows(max_row=8, max_col=12, values_only=True), start=1):
            for c in r:
                m = re.search(r"PROJECT NO\.?:?\s*(\d{6,})", clean(c).upper())
                if m:
                    notes.append(f"Workbook: tab {tab!r} gives project number {m.group(1)} (AECOM job number) "
                                 f"instead of {cfg['project']}; the reference numbers use {cfg['project']}")
        if tab not in {t for d in cfg["disciplines"] for t in d["tabs"]}:
            for x in read_tab(wb[tab])[1]:
                every.setdefault(x["ref"], []).append(f"{tab} row {x['row']}")
    for d in cfg["disciplines"]:
        for tab in d["tabs"]:
            for x in read_tab(wb[tab])[1]:
                every.setdefault(x["ref"], []).append(f"{tab} row {x['row']}")
                if x["void"]:
                    voided[(x["parts"][5], x["parts"][6])] = x["ref"]
    for ref, where in every.items():
        if len(where) > 1:
            notes.append(f"Workbook: {ref} appears {len(where)} times ({'; '.join(where)})")

    for disc in cfg["disciplines"]:
        excl = [re.compile(p) for p in disc.get("exclude", [])]
        only = [re.compile(p) for p in disc.get("only", [])]
        extra = set(disc.get("extra", []))
        picked = []
        for tab in disc["tabs"]:
            if tab not in wb.sheetnames:
                sys.exit(f"import_register: tab {tab!r} not in workbook")
            cols, rows = read_tab(wb[tab])
            for st, (_, d) in cols.items():
                if d:
                    stage_dates.setdefault(st, {}).setdefault(d, []).append(tab)
            for x in rows:
                proj, org, fac, lv, ty, role, num = x["parts"]
                if x["ref"] in extra:
                    ok = True
                else:
                    ok = (fac == cfg["facility"] and ty in disc["types"]
                          and not any(p.search(x["ref"]) for p in excl)
                          and (not only or any(p.search(x["ref"]) for p in only)))
                if not ok:
                    continue
                if proj != cfg["project"]:
                    notes.append(f"{x['ref']}: project code {proj} read as {cfg['project']}")
                if x["ref"] in seen:
                    notes.append(f"{x['ref']} appears twice ({seen[x['ref']]} and {tab} row {x['row']}); first kept")
                    continue
                seen[x["ref"]] = f"{tab} row {x['row']}"
                x["tab"] = tab
                x["date_of"] = {st: d for st, (_, d) in cols.items()}
                picked.append(x)
        missing = extra - {x["ref"] for x in picked}
        if missing:
            sys.exit(f"import_register: {disc['name']}: extra sheets not found: {sorted(missing)}")
        for x in picked:
            proj, org, fac, lv, ty, role, num = x["parts"]
            iss = []
            for st in ("SD", "DD", "IFT", "IFC"):
                v = x["revs"].get(st, "")
                if REV.match(v):
                    iss.append({"m": st, "rev": v, "date": x["date_of"].get(st) or "",
                                "st": "APP" if cfg.get("accepted_on_issue") else "SUB"})
            if not iss:
                notes.append(f"{x['ref']}: no planned issue at any stage; left out")
                continue
            if (role, num) in voided and voided[(role, num)] != x["ref"]:
                notes.append(f"{x['ref']} replaces {voided[(role, num)]}, which is marked VOID in the register")
            gen = any(p.search(x["title"].upper()) for p in gen_rx)
            items.append({"id": f"{cfg['project']}-{org}-{fac}-{lv}-{ty}-{role}-{num}", "title": x["title"],
                          "disc": disc["name"], "sub": cfg["role_names"].get(role, role), "fac": fac, "lvc": lv,
                          "gen": gen, "iss": iss, "src": f"{x['tab']} row {x['row']}"})
        n = sum(1 for i in items if i["disc"] == disc["name"])
        if not 30 <= n <= 50:
            notes.append(f"{disc['name']}: {n} deliverables, outside the 30-50 asked for")

    milestones = []
    for st in ("SD", "DD", "IFT", "IFC"):
        ds = stage_dates.get(st, {})
        if not ds:
            continue
        best = max(ds, key=lambda d: len(ds[d]))
        if len(ds) > 1:
            notes.append(f"{st} date differs between tabs: {', '.join(f'{d} ({len(t)} tabs)' for d, t in sorted(ds.items()))}; {best} used")
        milestones.append({"m": st, "label": {"SD": "100% SD", "DD": "100% DD", "IFT": "IFT", "IFC": "IFC"}[st], "date": best})
    # every issue on the agreed milestone date (a tab without a date row takes it too)
    md = {m["m"]: m["date"] for m in milestones}
    for it in items:
        for i in it["iss"]:
            i["date"] = md.get(i["m"], i["date"])

    out = {"v": 1, "key": "ahr-rt0", "name": cfg["name"], "project": cfg["project"], "facility": cfg["facility"],
           "source": re.sub(r"^[0-9a-f]{8}-", "", pathlib.Path(a.xlsx).name).replace("_", " "),
           "rules": {d["name"]: d.get("only_why") or d.get("exclude_why") or "All RT0 drawings and schedules" for d in cfg["disciplines"]},
           "accepted": bool(cfg.get("accepted_on_issue")), "milestones": milestones, "notes": notes, "items": items}
    pathlib.Path(a.out).write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")
    by = {}
    for it in items:
        k = it["disc"]
        by.setdefault(k, [0, 0])
        by[k][0] += 1
        by[k][1] += it["gen"]
    print(f"wrote {a.out}: {len(items)} deliverables")
    for k, (n, g) in by.items():
        print(f"  {k}: {n} ({g} general sheets)")
    for n in notes:
        print("  note:", n)


if __name__ == "__main__":
    main()
