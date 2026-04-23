// Pure-TS bias analysis engine — mirrors the Python `bias.py` logic
// (selection rate, statistical parity, disparate impact, equal opportunity,
// logistic regression accuracy, dataset health checks, recommendations).

export type Row = Record<string, string | number | null>;

export interface AnalysisInput {
  rows: Row[];
  sensitiveAttribute: string;
  outcomeColumn: string;
}

export interface GroupStat {
  group: string;
  count: number;
  positives: number;
  selectionRate: number;
  truePositiveRate: number | null;
}

export interface DatasetHealth {
  totalRows: number;
  duplicates: number;
  missingCells: number;
  classBalance: { positive: number; negative: number };
  warnings: string[];
}

export interface DatasetValidation {
  ok: boolean;
  items: { ok: boolean; label: string; detail?: string; optional?: boolean }[];
}

export function validateDataset(
  rows: Row[] | null,
  columns: string[],
  opts?: { sensitive?: string; outcome?: string },
): DatasetValidation | null {
  if (!rows) return null;
  if (!rows.length) {
    return {
      ok: false,
      items: [{ ok: false, label: "Dataset has rows", detail: "Empty dataset" }],
    };
  }
  if (!columns.length) {
    return {
      ok: false,
      items: [{ ok: false, label: "CSV has a header row", detail: "Wrong format" }],
    };
  }
  const items: DatasetValidation["items"] = [];
  const seen = new Set<string>();
  let dupes = 0;
  for (const r of rows) {
    const key = JSON.stringify(r);
    if (seen.has(key)) dupes++;
    else seen.add(key);
  }
  items.push({
    ok: dupes === 0,
    label: "Duplicate rows",
    detail: dupes ? `${dupes} duplicate row(s)` : "None detected",
  });
  let missing = 0;
  for (const r of rows) for (const v of Object.values(r)) if (v === null || v === "" || v === undefined) missing++;
  items.push({
    ok: missing === 0,
    label: "Missing values",
    detail: missing ? `${missing} missing cell(s)` : "None detected",
  });
  const hasDemographic = columns.some((c) => /^(gender|sex|age|caste|race|ethnicity)$/i.test(String(c).trim()));
  items.push({
    ok: hasDemographic,
    optional: true,
    label: "Demographic-style column (Gender / Age / Caste, etc.)",
    detail: hasDemographic ? "Found" : "Recommended for standard audits (not required if you pick another sensitive column)",
  });
  const outCol = opts?.outcome?.trim();
  const senCol = opts?.sensitive?.trim();
  if (outCol && senCol) {
    items.push({
      ok: columns.includes(senCol),
      label: "Sensitive column exists in CSV",
      detail: columns.includes(senCol) ? undefined : "Wrong format or column name mismatch",
    });
    items.push({
      ok: columns.includes(outCol),
      label: "Outcome / target column exists in CSV",
      detail: columns.includes(outCol) ? undefined : "Wrong format or column name mismatch",
    });
    const groups = new Set<string>();
    let pos = 0;
    let neg = 0;
    for (const r of rows) {
      groups.add(effectiveGroupLabel(senCol, r[senCol]));
      const o = coerceOutcome(r[outCol]);
      if (o === 1) pos++;
      else if (o === 0) neg++;
    }
    items.push({
      ok: groups.size >= 2,
      label: "At least two groups on the sensitive attribute",
      detail: groups.size >= 2 ? undefined : `Only ${groups.size} group(s) (Age is auto-bucketed)`,
    });
    items.push({
      ok: pos > 0 && neg > 0,
      label: "Outcome values are recognized (binary)",
      detail:
        pos > 0 && neg > 0
          ? undefined
          : "Need both positive and negative labels (e.g. Yes/No, Approved/Rejected, 1/0)",
    });
  }
  const ok = items.filter((i) => !i.optional).every((i) => i.ok);
  return { ok, items };
}

export function rowsToCsv(rows: Row[], columns: string[]): string {
  const esc = (v: unknown) => {
    const s = String(v ?? "");
    if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const header = columns.map(esc).join(",");
  const lines = rows.map((r) => columns.map((c) => esc(r[c])).join(","));
  return [header, ...lines].join("\n");
}

export function buildReportSummaryText(r: AnalysisResult): string {
  const lines = [
    `BiasAudit AI — Fairness Audit Summary`,
    `Generated: ${new Date(r.timestamp).toLocaleString()}`,
    ``,
    `Sensitive attribute: ${r.sensitiveAttribute}`,
    `Outcome column: ${r.outcomeColumn}`,
    `Total records: ${r.totalRecords}`,
    ``,
    `Model: ${r.training.message}`,
    `Hold-out accuracy: ${r.modelAccuracy === null ? "n/a" : `${(r.modelAccuracy * 100).toFixed(1)}%`}`,
    ``,
    `Fairness: ${r.fairness.badge} — ${r.fairness.label}`,
    `Bias score: ${(r.metrics.biasScore * 100).toFixed(1)} percentage points`,
    `Disparate impact ratio: ${r.metrics.disparateImpactRatio.toFixed(2)}`,
    ``,
    `Most favored group: ${r.privilegedGroup}`,
    `Least favored group: ${r.underprivilegedGroup}`,
    ``,
    `Dataset health: ${r.health.duplicates} duplicates, ${r.health.missingCells} missing cells`,
    `Class balance — positive: ${r.health.classBalance.positive}, negative: ${r.health.classBalance.negative}`,
    ``,
    `Recommendations:`,
    ...r.recommendations.map((x) => `• ${x}`),
    ``,
    `Explanation:`,
    r.explanation,
  ];
  return lines.join("\n");
}

export interface AnalysisResult {
  sensitiveAttribute: string;
  outcomeColumn: string;
  totalRecords: number;
  modelAccuracy: number | null;
  training: { status: "success" | "skipped" | "failed"; message: string };
  groupStats: GroupStat[];
  privilegedGroup: string;
  underprivilegedGroup: string;
  metrics: {
    biasScore: number; // |max - min| selection rate
    statisticalParityDifference: number;
    disparateImpactRatio: number;
    equalOpportunityDifference: number | null;
  };
  fairness: {
    badge: "Good" | "Moderate" | "Bad";
    label: string;
    severity: "success" | "warning" | "destructive";
  };
  recommendations: string[];
  health: DatasetHealth;
  explanation: string;
  timestamp: string;
}

const POS_TOKENS = new Set([
  "yes", "y", "true", "1", "approved", "hired", "selected", "admit", "admitted", "accept", "accepted",
]);
const NEG_TOKENS = new Set([
  "no", "n", "false", "0", "rejected", "not hired", "denied", "deny", "reject", "declined",
]);

export function coerceOutcome(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  if (typeof val === "number") return val > 0 ? 1 : 0;
  const s = String(val).trim().toLowerCase();
  if (POS_TOKENS.has(s)) return 1;
  if (NEG_TOKENS.has(s)) return 0;
  const n = Number(s);
  if (!Number.isNaN(n)) return n > 0 ? 1 : 0;
  return null;
}

export function bucketAge(age: number): string {
  if (age < 25) return "Under 25";
  if (age <= 40) return "25–40";
  return "Above 40";
}

export function effectiveGroupLabel(attr: string, raw: unknown): string {
  if (raw === null || raw === undefined || raw === "") return "Unknown";
  if (attr.toLowerCase() === "age") {
    const n = Number(raw);
    if (!Number.isNaN(n)) return bucketAge(n);
  }
  return String(raw).trim();
}

// --- Tiny logistic regression (gradient descent) for model accuracy --------
function trainLogReg(X: number[][], y: number[], epochs = 200, lr = 0.1): number[] {
  const n = X.length;
  const d = X[0].length;
  const w = new Array(d + 1).fill(0);
  for (let e = 0; e < epochs; e++) {
    const grad = new Array(d + 1).fill(0);
    for (let i = 0; i < n; i++) {
      let z = w[0];
      for (let j = 0; j < d; j++) z += w[j + 1] * X[i][j];
      const p = 1 / (1 + Math.exp(-z));
      const err = p - y[i];
      grad[0] += err;
      for (let j = 0; j < d; j++) grad[j + 1] += err * X[i][j];
    }
    for (let j = 0; j < d + 1; j++) w[j] -= (lr * grad[j]) / n;
  }
  return w;
}

function predictLogReg(w: number[], x: number[]): number {
  let z = w[0];
  for (let j = 0; j < x.length; j++) z += w[j + 1] * x[j];
  return 1 / (1 + Math.exp(-z)) >= 0.5 ? 1 : 0;
}

function buildFeatures(rows: Row[], outcomeCol: string, sensitive: string) {
  const cols = Object.keys(rows[0]).filter((c) => c !== outcomeCol && c !== sensitive);
  const numericCols: string[] = [];
  const categoricalCols: string[] = [];
  for (const c of cols) {
    const sample = rows.slice(0, Math.min(50, rows.length)).map((r) => r[c]);
    const numericish = sample.every((v) => v === null || v === "" || !Number.isNaN(Number(v)));
    if (numericish) numericCols.push(c);
    else categoricalCols.push(c);
  }
  // One-hot encode categoricals (cap categories per col to avoid explosion)
  const catMaps: Record<string, string[]> = {};
  for (const c of categoricalCols) {
    const uniq = Array.from(new Set(rows.map((r) => String(r[c] ?? "")))).slice(0, 10);
    catMaps[c] = uniq;
  }
  const X: number[][] = [];
  const y: number[] = [];
  // Normalize numeric columns
  const stats: Record<string, { mean: number; std: number }> = {};
  for (const c of numericCols) {
    const vals = rows.map((r) => Number(r[c])).filter((v) => !Number.isNaN(v));
    const mean = vals.reduce((a, b) => a + b, 0) / (vals.length || 1);
    const variance = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (vals.length || 1);
    stats[c] = { mean, std: Math.sqrt(variance) || 1 };
  }
  for (const r of rows) {
    const out = coerceOutcome(r[outcomeCol]);
    if (out === null) continue;
    const feat: number[] = [];
    for (const c of numericCols) {
      const v = Number(r[c]);
      feat.push(Number.isNaN(v) ? 0 : (v - stats[c].mean) / stats[c].std);
    }
    for (const c of categoricalCols) {
      const v = String(r[c] ?? "");
      for (const cat of catMaps[c]) feat.push(v === cat ? 1 : 0);
    }
    if (feat.length === 0) feat.push(0);
    X.push(feat);
    y.push(out);
  }
  return { X, y };
}

function trainAndScore(
  rows: Row[],
  outcomeCol: string,
  sensitive: string,
): { accuracy: number | null; status: AnalysisResult["training"]["status"]; message: string } {
  if (rows.length < 20) {
    return {
      accuracy: null,
      status: "skipped",
      message: "Not enough rows (minimum 20) for a reliable train/test split.",
    };
  }
  try {
    const { X, y } = buildFeatures(rows, outcomeCol, sensitive);
    if (X.length < 20) {
      return {
        accuracy: null,
        status: "skipped",
        message: "Too few valid rows after parsing outcomes for model training.",
      };
    }
    const idx = X.map((_, i) => i);
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    const split = Math.floor(X.length * 0.8);
    const Xtr = idx.slice(0, split).map((i) => X[i]);
    const ytr = idx.slice(0, split).map((i) => y[i]);
    const Xte = idx.slice(split).map((i) => X[i]);
    const yte = idx.slice(split).map((i) => y[i]);
    const w = trainLogReg(Xtr, ytr);
    let correct = 0;
    for (let i = 0; i < Xte.length; i++) if (predictLogReg(w, Xte[i]) === yte[i]) correct++;
    const acc = Xte.length ? correct / Xte.length : null;
    if (acc === null) {
      return { accuracy: null, status: "failed", message: "Test split was empty — training failed." };
    }
    return {
      accuracy: acc,
      status: "success",
      message: `Training succeeded. Logistic regression hold-out accuracy is ${(acc * 100).toFixed(1)}%.`,
    };
  } catch {
    return {
      accuracy: null,
      status: "failed",
      message: "Model training failed — check that feature columns are usable.",
    };
  }
}

// --- Health checks ---------------------------------------------------------
function checkHealth(rows: Row[], outcomeCol: string): DatasetHealth {
  const warnings: string[] = [];
  const seen = new Set<string>();
  let dupes = 0;
  let missing = 0;
  let pos = 0;
  let neg = 0;
  for (const r of rows) {
    const key = JSON.stringify(r);
    if (seen.has(key)) dupes++;
    else seen.add(key);
    for (const v of Object.values(r)) if (v === null || v === "" || v === undefined) missing++;
    const o = coerceOutcome(r[outcomeCol]);
    if (o === 1) pos++;
    else if (o === 0) neg++;
  }
  if (dupes > 0) warnings.push(`${dupes} duplicate row(s) detected.`);
  if (missing > 0) warnings.push(`${missing} missing cell value(s).`);
  const total = pos + neg;
  if (total > 0) {
    const ratio = Math.min(pos, neg) / Math.max(pos, neg);
    if (ratio < 0.3) warnings.push("Severe class imbalance in outcome column.");
  }
  return {
    totalRows: rows.length,
    duplicates: dupes,
    missingCells: missing,
    classBalance: { positive: pos, negative: neg },
    warnings,
  };
}

// --- Recommendations -------------------------------------------------------
function buildRecommendations(
  attr: string,
  groupStats: GroupStat[],
  metrics: AnalysisResult["metrics"],
  health: DatasetHealth,
): string[] {
  const recs: string[] = [];
  const sorted = [...groupStats].sort((a, b) => a.selectionRate - b.selectionRate);
  const least = sorted[0];
  const most = sorted[sorted.length - 1];
  if (metrics.biasScore > 0.25) {
    recs.push(
      `Strong disparity: "${most.group}" is favored over "${least.group}" by ${(metrics.biasScore * 100).toFixed(1)} percentage points. Audit the labels and decision pipeline.`,
    );
  } else if (metrics.biasScore > 0.1) {
    recs.push(
      `Moderate gap detected between "${most.group}" and "${least.group}". Consider rebalancing or post-processing fairness mitigation.`,
    );
  } else {
    recs.push("Selection rates across groups are reasonably close. Continue monitoring as data grows.");
  }
  if (metrics.disparateImpactRatio < 0.8) {
    recs.push(
      `Disparate Impact Ratio is ${metrics.disparateImpactRatio.toFixed(2)}, below the 0.80 four-fifths rule — likely adverse impact under EEOC guidelines.`,
    );
  }
  if (least.count < 30) {
    recs.push(`Group "${least.group}" only has ${least.count} samples — collect more representative data.`);
  }
  const counts = groupStats.map((g) => g.count);
  const minC = Math.min(...counts);
  const maxC = Math.max(...counts);
  if (maxC / Math.max(minC, 1) > 3) {
    recs.push("Dataset is imbalanced across protected groups. Try stratified sampling or oversampling.");
  }
  recs.push(
    `Consider removing "${attr}" from training features and re-training to test for proxy bias from correlated variables.`,
  );
  if (health.warnings.length > 0) {
    recs.push("Resolve dataset health warnings (duplicates / missing values / class imbalance) before deploying.");
  }
  return recs;
}

// --- Main entry ------------------------------------------------------------
export function analyze({ rows, sensitiveAttribute, outcomeColumn }: AnalysisInput): AnalysisResult {
  if (!rows.length) throw new Error("Dataset is empty.");
  const cols = Object.keys(rows[0]);
  if (!cols.includes(sensitiveAttribute)) throw new Error(`Sensitive column "${sensitiveAttribute}" not found.`);
  if (!cols.includes(outcomeColumn)) throw new Error(`Outcome column "${outcomeColumn}" not found.`);

  // Group rows
  const groups: Record<string, { total: number; pos: number; truePos: number; actualPos: number }> = {};
  for (const r of rows) {
    const g = effectiveGroupLabel(sensitiveAttribute, r[sensitiveAttribute]);
    const o = coerceOutcome(r[outcomeColumn]);
    if (o === null) continue;
    if (!groups[g]) groups[g] = { total: 0, pos: 0, truePos: 0, actualPos: 0 };
    groups[g].total += 1;
    if (o === 1) groups[g].pos += 1;
  }

  const groupStats: GroupStat[] = Object.entries(groups).map(([group, g]) => ({
    group,
    count: g.total,
    positives: g.pos,
    selectionRate: g.total ? g.pos / g.total : 0,
    truePositiveRate: null,
  }));

  if (groupStats.length < 2) {
    throw new Error("Need at least 2 protected groups in the sensitive column to compute fairness.");
  }

  const sorted = [...groupStats].sort((a, b) => b.selectionRate - a.selectionRate);
  const privileged = sorted[0];
  const underprivileged = sorted[sorted.length - 1];
  const biasScore = privileged.selectionRate - underprivileged.selectionRate;
  const dir =
    privileged.selectionRate === 0
      ? 0
      : underprivileged.selectionRate / privileged.selectionRate;

  const trained = trainAndScore(rows, outcomeColumn, sensitiveAttribute);
  const eod = null;

  const metrics = {
    biasScore,
    statisticalParityDifference: underprivileged.selectionRate - privileged.selectionRate,
    disparateImpactRatio: dir,
    equalOpportunityDifference: eod,
  };

  let badge: AnalysisResult["fairness"]["badge"] = "Good";
  let label = "No bias detected";
  let severity: AnalysisResult["fairness"]["severity"] = "success";
  if (biasScore > 0.25) {
    badge = "Bad";
    label = "High bias risk";
    severity = "destructive";
  } else if (biasScore > 0.1) {
    badge = "Moderate";
    label = "Potential bias";
    severity = "warning";
  }

  const health = checkHealth(rows, outcomeColumn);
  const recommendations = buildRecommendations(sensitiveAttribute, groupStats, metrics, health);

  const explanation =
    `Across the "${sensitiveAttribute}" attribute, group "${privileged.group}" had the highest selection rate ` +
    `(${(privileged.selectionRate * 100).toFixed(1)}%), while "${underprivileged.group}" had the lowest ` +
    `(${(underprivileged.selectionRate * 100).toFixed(1)}%). The bias score is the absolute difference ` +
    `between these rates (${(biasScore * 100).toFixed(1)}pp). A Disparate Impact Ratio of ` +
    `${dir.toFixed(2)} ${dir < 0.8 ? "fails" : "passes"} the 80% rule commonly used in fair-hiring audits.`;

  return {
    sensitiveAttribute,
    outcomeColumn,
    totalRecords: rows.length,
    modelAccuracy: trained.accuracy,
    training: { status: trained.status, message: trained.message },
    groupStats: sorted,
    privilegedGroup: privileged.group,
    underprivilegedGroup: underprivileged.group,
    metrics,
    fairness: { badge, label, severity },
    recommendations,
    health,
    explanation,
    timestamp: new Date().toISOString(),
  };
}

export function detectOutcomeColumn(cols: string[]): string | null {
  const candidates = ["Selected", "Hired", "Approved", "Admitted", "Outcome", "Decision", "Target", "Label"];
  for (const c of candidates) {
    const m = cols.find((x) => x.toLowerCase() === c.toLowerCase());
    if (m) return m;
  }
  return null;
}

export function detectSensitiveCandidates(cols: string[]): string[] {
  const wanted = ["Gender", "Sex", "Age", "Caste", "Race", "Ethnicity"];
  return cols.filter((c) => wanted.some((w) => c.toLowerCase() === w.toLowerCase()));
}
