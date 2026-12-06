#!/usr/bin/env python3
"""Build the Outcomes Compass bundled IPEDS extract.

Source of truth: the executed IPEDS Outcomes Lab pipeline outputs in
~/workspace/github-projects/ipeds-outcomes-lab (star schema + metrics.json +
shap_importance.csv + 2022 cluster assignments). Nothing is invented here:
every number in the extract traces to those files.

Population: four-year, degree-granting institutions, latest panel year per
institution with a non-null 150% graduation rate (2023 for most).
Peer groups: the lab's 2022 k-means clusters (k=4) where assigned; the core
library falls back to control + Carnegie group for unclustered institutions.

Output: app/src/data/outcomes-extract.json and an identical copy under
app/static/compass/data/ for the Custom UI / local prototype.
"""
import csv
import json
import math
import os

LAB = os.path.expanduser("~/workspace/github-projects/ipeds-outcomes-lab")
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

DRIVER_LABELS = {
    "retention_ft": "First-year retention (full-time)",
    "control_Private nonprofit": "Sector: private nonprofit",
    "admission_rate": "Admission rate",
    "pell_share_ug": "Pell share of undergraduates",
    "ug_share_black": "Share of undergraduates who are Black",
    "sat_total_mid": "SAT midpoint of enrolled students",
    "log_enrollment": "Institution size (enrollment)",
    "log_instruction_per_fte": "Instructional spending per FTE",
    "act_mid": "ACT midpoint of enrolled students",
    "control_Public": "Sector: public",
    "grad_share_of_total": "Graduate share of enrollment",
    "ug_share_hispanic": "Share of undergraduates who are Hispanic",
    "student_faculty_ratio": "Student-faculty ratio",
    "control_Private for-profit": "Sector: private for-profit",
}


def num(x):
    if x is None or x == "":
        return None
    try:
        v = float(x)
    except ValueError:
        return None
    if math.isnan(v):
        return None
    return round(v, 1)


def main():
    dim = {}
    with open(os.path.join(LAB, "data/star_schema/dim_institution.csv")) as f:
        for row in csv.DictReader(f):
            dim[row["unitid"]] = row

    clusters = {}
    with open(os.path.join(LAB, "data/processed/cluster_assignments_2022.csv")) as f:
        for row in csv.DictReader(f):
            clusters[row["unitid"]] = int(row["cluster"])

    with open(os.path.join(LAB, "outputs/cluster_labels.json")) as f:
        cluster_labels = json.load(f)["clusters"]

    # Latest year per institution with a graduation rate, four-year only.
    latest = {}
    with open(os.path.join(LAB, "data/star_schema/fact_institution_year.csv")) as f:
        for row in csv.DictReader(f):
            if row["four_year"] != "1":
                continue
            if num(row["grad_rate_150"]) is None:
                continue
            uid = row["unitid"]
            year = int(row["year"])
            if uid not in latest or year > latest[uid][0]:
                latest[uid] = (year, row)

    institutions = []
    for uid, (year, row) in sorted(latest.items(), key=lambda kv: int(kv[0])):
        d = dim.get(uid, {})
        institutions.append({
            "unitid": int(uid),
            "name": d.get("institution_name") or row.get("institution_name"),
            "city": d.get("city"),
            "state": d.get("state"),
            "control": d.get("control"),
            "sector": d.get("sector"),
            "carnegieGroup": d.get("carnegie_group"),
            "cluster": clusters.get(uid),
            "year": year,
            "gradRate150": num(row["grad_rate_150"]),
            "gradRate100": num(row["grad_rate_100"]),
            "retentionFt": num(row["retention_ft"]),
            "pellShareUg": num(row["pell_share_ug"]),
            "admissionRate": num(row["admission_rate"]),
            "satTotalMid": num(row["sat_total_mid"]),
            "instructionPerFte": num(row["instruction_per_fte"]),
            "studentFacultyRatio": num(row["student_faculty_ratio"]),
            "totalEnrollment": num(row["total_enrollment"]),
        })

    with open(os.path.join(LAB, "outputs/metrics.json")) as f:
        metrics = json.load(f)
    model = metrics["model"]

    drivers = []
    with open(os.path.join(LAB, "outputs/shap_importance.csv")) as f:
        for row in csv.DictReader(f):
            feat = row["feature"]
            if feat not in DRIVER_LABELS:
                continue  # one-hot / group dummies not shown as planning drivers
            drivers.append({
                "feature": feat,
                "label": DRIVER_LABELS[feat],
                "meanAbsShap": round(float(row["mean_abs_shap"]), 2),
            })
    drivers.sort(key=lambda d: -d["meanAbsShap"])
    next_five = sum(d["meanAbsShap"] for d in drivers[1:6])

    extract = {
        "meta": {
            "source": "NCES IPEDS, via the IPEDS Outcomes Lab pipeline (public data only)",
            "dataVersion": "ipeds-panel-2015-2023-extract-2026-11-28",
            "generated": "2026-11-28",
            "population": "Four-year, degree-granting institutions; latest panel year per institution with a published 150% graduation rate",
            "institutionCount": len(institutions),
            "model": {
                "target": "Graduation rate at 150% of normal time",
                "algorithm": model["model"],
                "trainYears": model["train_years"],
                "testYears": model["test_years"],
                "nTest": model["n_test"],
                "r2": model["test_metrics"]["r2"],
                "maePp": model["test_metrics"]["mae_pp"],
                "rmsePp": model["test_metrics"]["rmse_pp"],
                "topDriver": drivers[0]["label"] if drivers else None,
                "topDriverShap": drivers[0]["meanAbsShap"] if drivers else None,
                "nextFiveShapSum": round(next_five, 2),
                "honestyLabel": "Compass, not a cause: model associations that order the questions a planning team asks first. They are not causal levers.",
            },
        },
        "clusterLabels": {
            str(k): {"label": v["label"], "description": v["description"]}
            for k, v in cluster_labels.items()
        },
        "drivers": drivers,
        "institutions": institutions,
    }

    for rel in ("app/src/data/outcomes-extract.json",
                "app/static/compass/data/outcomes-extract.json"):
        path = os.path.join(HERE, rel)
        with open(path, "w") as f:
            json.dump(extract, f, separators=(",", ":"))
        print(f"wrote {path} ({os.path.getsize(path)} bytes)")

    clustered = sum(1 for i in institutions if i["cluster"] is not None)
    print(f"institutions: {len(institutions)}; with 2022 cluster peer group: {clustered}")
    print(f"drivers: {len(drivers)}; top: {drivers[0]['label']} {drivers[0]['meanAbsShap']} vs next five {round(next_five,2)}")


if __name__ == "__main__":
    main()
