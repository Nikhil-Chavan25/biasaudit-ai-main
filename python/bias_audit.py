"""
Bias audit pipeline — mirrors src/lib/bias.ts for Node → Python integration.
Reads a CSV path and prints AnalysisResult JSON to stdout.
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import train_test_split

POS = {
    "yes", "y", "true", "1", "approved", "hired", "selected", "admit",
    "admitted", "accept", "accepted",
}
NEG = {
    "no", "n", "false", "0", "rejected", "not hired", "denied", "deny",
    "reject", "declined",
}


def coerce_outcome(val) -> int | None:
    if val is None or (isinstance(val, float) and np.isnan(val)):
        return None
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        return 1 if val > 0 else 0
    s = str(val).strip().lower()
    if s in POS:
        return 1
    if s in NEG:
        return 0
    try:
        n = float(s)
        return 1 if n > 0 else 0
    except ValueError:
        return None


def bucket_age(age: float) -> str:
    if age < 25:
        return "Under 25"
    if age <= 40:
        return "25–40"
    return "Above 40"


def effective_group(attr: str, raw) -> str:
    if raw is None or (isinstance(raw, float) and np.isnan(raw)):
        return "Unknown"
    s = str(raw).strip()
    if not s:
        return "Unknown"
    if attr.lower() == "age":
        try:
            n = float(raw)
            if not np.isnan(n):
                return bucket_age(n)
        except (TypeError, ValueError):
            pass
    return s


def check_health(df: pd.DataFrame, outcome_col: str) -> dict:
    warnings = []
    dupes = int(df.duplicated().sum())
    missing = int(df.isna().sum().sum())
    for c in df.columns:
        missing += int((df[c].astype(str).str.strip() == "").sum())

    pos = neg = 0
    for v in df[outcome_col]:
        o = coerce_outcome(v)
        if o == 1:
            pos += 1
        elif o == 0:
            neg += 1

    if dupes > 0:
        warnings.append(f"{dupes} duplicate row(s) detected.")
    if missing > 0:
        warnings.append(f"{missing} missing cell value(s).")
    if pos + neg > 0:
        ratio = min(pos, neg) / max(pos, neg)
        if ratio < 0.3:
            warnings.append("Severe class imbalance in outcome column.")

    return {
        "totalRows": len(df),
        "duplicates": dupes,
        "missingCells": int(missing),
        "classBalance": {"positive": pos, "negative": neg},
        "warnings": warnings,
    }


def build_features(df: pd.DataFrame, outcome_col: str, sensitive: str):
    cols = [c for c in df.columns if c not in (outcome_col, sensitive)]
    mask = df[outcome_col].map(coerce_outcome).notna()
    sub = df.loc[mask].reset_index(drop=True)
    if len(sub) == 0:
        return None, None
    y = np.array([coerce_outcome(x) for x in sub[outcome_col]], dtype=int)

    numeric_cols = []
    cat_cols = []
    for c in cols:
        sample = sub[c].head(50)
        num_ok = all(
            pd.isna(v) or str(v).strip() == "" or _is_float_like(v) for v in sample
        )
        (numeric_cols if num_ok else cat_cols).append(c)

    cat_maps = {c: sub[c].astype(str).unique()[:10].tolist() for c in cat_cols}
    stats = {}
    for c in numeric_cols:
        vals = pd.to_numeric(sub[c], errors="coerce").fillna(0).to_numpy(dtype=float)
        mean = float(np.mean(vals)) if len(vals) else 0.0
        std = float(np.std(vals)) or 1.0
        stats[c] = (mean, std)

    X_rows = []
    for _, row in sub.iterrows():
        feat = []
        for c in numeric_cols:
            try:
                v = float(row[c]) if not pd.isna(row[c]) else 0.0
            except (TypeError, ValueError):
                v = 0.0
            mean, std = stats[c]
            feat.append((v - mean) / std)
        for c in cat_cols:
            v = "" if pd.isna(row[c]) else str(row[c])
            for cat in cat_maps[c]:
                feat.append(1.0 if v == cat else 0.0)
        if not feat:
            feat = [0.0]
        X_rows.append(feat)
    return np.array(X_rows, dtype=float), y


def _is_float_like(v) -> bool:
    try:
        float(v)
        return True
    except (TypeError, ValueError):
        return False


def train_and_score(df: pd.DataFrame, outcome_col: str, sensitive: str) -> dict:
    if len(df) < 20:
        return {
            "accuracy": None,
            "status": "skipped",
            "message": "Not enough rows (minimum 20) for a reliable train/test split.",
        }
    try:
        X, y = build_features(df, outcome_col, sensitive)
        if X is None or len(X) < 20:
            return {
                "accuracy": None,
                "status": "skipped",
                "message": "Too few valid rows after parsing outcomes for model training.",
            }
        Xtr, Xte, ytr, yte = train_test_split(X, y, test_size=0.2, random_state=42)
        clf = LogisticRegression(max_iter=500, solver="lbfgs")
        clf.fit(Xtr, ytr)
        acc = float(np.mean(clf.predict(Xte) == yte))
        return {
            "accuracy": acc,
            "status": "success",
            "message": f"Training succeeded. Logistic regression hold-out accuracy is {acc * 100:.1f}%.",
        }
    except Exception:
        return {
            "accuracy": None,
            "status": "failed",
            "message": "Model training failed — check that feature columns are usable.",
        }


def build_recommendations(attr: str, group_stats: list, metrics: dict, health: dict) -> list:
    recs = []
    sorted_g = sorted(group_stats, key=lambda g: g["selectionRate"])
    least = sorted_g[0]
    most = sorted_g[-1]
    bs = metrics["biasScore"]
    if bs > 0.25:
        recs.append(
            f'Strong disparity: "{most["group"]}" is favored over "{least["group"]}" '
            f"by {bs * 100:.1f} percentage points. Audit the labels and decision pipeline."
        )
    elif bs > 0.1:
        recs.append(
            f'Moderate gap detected between "{most["group"]}" and "{least["group"]}". '
            "Consider rebalancing or post-processing fairness mitigation."
        )
    else:
        recs.append(
            "Selection rates across groups are reasonably close. Continue monitoring as data grows."
        )
    if metrics["disparateImpactRatio"] < 0.8:
        recs.append(
            f"Disparate Impact Ratio is {metrics['disparateImpactRatio']:.2f}, below the 0.80 "
            "four-fifths rule — likely adverse impact under EEOC guidelines."
        )
    if least["count"] < 30:
        recs.append(
            f'Group "{least["group"]}" only has {least["count"]} samples — collect more representative data.'
        )
    counts = [g["count"] for g in group_stats]
    min_c, max_c = min(counts), max(counts)
    if max_c / max(min_c, 1) > 3:
        recs.append(
            "Dataset is imbalanced across protected groups. Try stratified sampling or oversampling."
        )
    recs.append(
        f'Consider removing "{attr}" from training features and re-training to test for '
        "proxy bias from correlated variables."
    )
    if health["warnings"]:
        recs.append(
            "Resolve dataset health warnings (duplicates / missing values / class imbalance) before deploying."
        )
    return recs


def analyze_df(df: pd.DataFrame, sensitive: str, outcome: str) -> dict:
    if not len(df):
        raise ValueError("Dataset is empty.")
    if sensitive not in df.columns:
        raise ValueError(f'Sensitive column "{sensitive}" not found.')
    if outcome not in df.columns:
        raise ValueError(f'Outcome column "{outcome}" not found.')

    groups: dict[str, dict] = {}
    for _, row in df.iterrows():
        g = effective_group(sensitive, row[sensitive])
        o = coerce_outcome(row[outcome])
        if o is None:
            continue
        if g not in groups:
            groups[g] = {"total": 0, "pos": 0}
        groups[g]["total"] += 1
        if o == 1:
            groups[g]["pos"] += 1

    group_stats = []
    for gname, g in groups.items():
        t = g["total"]
        p = g["pos"]
        group_stats.append({
            "group": gname,
            "count": t,
            "positives": p,
            "selectionRate": p / t if t else 0.0,
            "truePositiveRate": None,
        })

    if len(group_stats) < 2:
        raise ValueError(
            "Need at least 2 protected groups in the sensitive column to compute fairness."
        )

    sorted_g = sorted(group_stats, key=lambda x: x["selectionRate"], reverse=True)
    priv = sorted_g[0]
    under = sorted_g[-1]
    bias_score = priv["selectionRate"] - under["selectionRate"]
    dir_ratio = (
        0.0
        if priv["selectionRate"] == 0
        else under["selectionRate"] / priv["selectionRate"]
    )

    trained = train_and_score(df, outcome, sensitive)
    metrics = {
        "biasScore": bias_score,
        "statisticalParityDifference": under["selectionRate"] - priv["selectionRate"],
        "disparateImpactRatio": dir_ratio,
        "equalOpportunityDifference": None,
    }

    if bias_score > 0.25:
        badge, label, severity = "Bad", "High bias risk", "destructive"
    elif bias_score > 0.1:
        badge, label, severity = "Moderate", "Potential bias", "warning"
    else:
        badge, label, severity = "Good", "No bias detected", "success"

    health = check_health(df, outcome)
    recommendations = build_recommendations(sensitive, sorted_g, metrics, health)
    explanation = (
        f'Across the "{sensitive}" attribute, group "{priv["group"]}" had the highest selection rate '
        f'({priv["selectionRate"] * 100:.1f}%), while "{under["group"]}" had the lowest '
        f'({under["selectionRate"] * 100:.1f}%). The bias score is the absolute difference '
        f"between these rates ({bias_score * 100:.1f}pp). A Disparate Impact Ratio of "
        f"{dir_ratio:.2f} {'fails' if dir_ratio < 0.8 else 'passes'} the 80% rule commonly used in fair-hiring audits."
    )

    return {
        "sensitiveAttribute": sensitive,
        "outcomeColumn": outcome,
        "totalRecords": len(df),
        "modelAccuracy": trained["accuracy"],
        "training": {"status": trained["status"], "message": trained["message"]},
        "groupStats": sorted_g,
        "privilegedGroup": priv["group"],
        "underprivilegedGroup": under["group"],
        "metrics": metrics,
        "fairness": {"badge": badge, "label": label, "severity": severity},
        "recommendations": recommendations,
        "health": health,
        "explanation": explanation,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--csv", required=True)
    p.add_argument("--sensitive", required=True)
    p.add_argument("--outcome", required=True)
    args = p.parse_args()
    df = pd.read_csv(args.csv)
    result = analyze_df(df, args.sensitive, args.outcome)
    json.dump(result, sys.stdout, indent=2)


if __name__ == "__main__":
    main()
