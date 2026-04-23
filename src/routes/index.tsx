import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import Papa from "papaparse";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  Check,
  Download,
  FileWarning,
  Loader2,
  Moon,
  RotateCcw,
  Sparkles,
  Sun,
  Upload,
} from "lucide-react";
import {
  analyze,
  buildReportSummaryText,
  detectOutcomeColumn,
  detectSensitiveCandidates,
  rowsToCsv,
  validateDataset,
  type AnalysisResult,
  type Row,
} from "@/lib/bias";
import { SAMPLE_DATASETS, type SampleKey } from "@/lib/sample-data";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Iridescence } from "@/components/Iridescence/Iridescence";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "BiasAudit AI — Fairness & bias auditing" },
      {
        name: "description",
        content:
          "Upload a CSV, pick a sensitive attribute, and audit your decision data for bias with selection rate, disparate impact, and equal-opportunity metrics.",
      },
      { property: "og:title", content: "BiasAudit AI" },
      {
        property: "og:description",
        content: "Professional fairness auditing for hiring, lending, and admissions data.",
      },
    ],
  }),
  component: Index,
});

function Index() {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [columns, setColumns] = useState<string[]>([]);
  const [fileName, setFileName] = useState<string>("");
  const [sensitive, setSensitive] = useState<string>("");
  const [outcome, setOutcome] = useState<string>("");
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [error, setError] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [csvBlob, setCsvBlob] = useState<Blob | null>(null);
  const [csvFileName, setCsvFileName] = useState("");
  const [analysisSource, setAnalysisSource] = useState<"python" | "browser" | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  function loadCsvText(text: string, name: string): boolean {
    setError("");
    setResult(null);
    setAnalysisSource(null);
    const parsed = Papa.parse<Row>(text.trim(), {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: false,
    });
    if (parsed.errors.length) {
      setError("Wrong format. The file could not be read as a valid CSV.");
      return false;
    }
    if (!parsed.data.length) {
      setError("Empty dataset. Add rows and try again.");
      return false;
    }
    const cols = parsed.meta.fields?.filter(Boolean) ?? [];
    if (!cols.length) {
      setError("Wrong format. No column headers were found.");
      return false;
    }
    setRows(parsed.data);
    setColumns(cols);
    setFileName(name);
    const candidates = detectSensitiveCandidates(cols);
    setSensitive(candidates[0] ?? cols[0] ?? "");
    setOutcome(detectOutcomeColumn(cols) ?? cols[cols.length - 1] ?? "");
    return true;
  }

  function handleFile(file: File) {
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setError("Invalid file. Please upload a .csv file.");
      setCsvBlob(null);
      setCsvFileName("");
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      const text = String(e.target?.result ?? "");
      if (loadCsvText(text, file.name)) {
        setCsvBlob(file);
        setCsvFileName(file.name);
      } else {
        setCsvBlob(null);
        setCsvFileName("");
      }
    };
    reader.readAsText(file);
  }

  function loadSample(key: SampleKey) {
    const s = SAMPLE_DATASETS[key];
    const name = `${s.name}.csv`;
    if (loadCsvText(s.csv, name)) {
      setCsvBlob(new Blob([s.csv], { type: "text/csv;charset=utf-8" }));
      setCsvFileName(name);
    } else {
      setCsvBlob(null);
      setCsvFileName("");
    }
  }

  async function runAnalysis() {
    if (!rows || !sensitive || !outcome) return;
    setLoading(true);
    setError("");
    setAnalysisSource(null);
    const blobForApi =
      csvBlob ?? new Blob([rowsToCsv(rows, columns)], { type: "text/csv;charset=utf-8" });
    const nameForApi = csvFileName || "dataset.csv";
    let usedApi = false;
    try {
      const form = new FormData();
      form.append("file", blobForApi, nameForApi);
      form.append("sensitive", sensitive);
      form.append("outcome", outcome);
      const resp = await fetch("/api/analyze", { method: "POST", body: form });
      if (resp.ok) {
        const data = (await resp.json()) as AnalysisResult;
        setResult(data);
        setAnalysisSource("python");
        usedApi = true;
      }
    } catch {
      /* fallback below */
    }
    if (!usedApi) {
      try {
        const r = analyze({ rows, sensitiveAttribute: sensitive, outcomeColumn: outcome });
        setResult(r);
        setAnalysisSource("browser");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Analysis failed.");
      }
    }
    setLoading(false);
  }

  function reset() {
    setRows(null);
    setColumns([]);
    setSensitive("");
    setOutcome("");
    setResult(null);
    setFileName("");
    setError("");
    setCsvBlob(null);
    setCsvFileName("");
    setAnalysisSource(null);
  }

  function downloadReport() {
    if (!result) return;
    const blob = new Blob([JSON.stringify(result, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `fairlens-report-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function downloadSummaryTxt() {
    if (!result) return;
    const blob = new Blob([buildReportSummaryText(result)], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `fairlens-summary-${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const sensitiveCandidates = useMemo(
    () => (columns.length ? detectSensitiveCandidates(columns) : []),
    [columns],
  );

  const validation = useMemo(
    () => validateDataset(rows, columns, { sensitive, outcome }),
    [rows, columns, sensitive, outcome],
  );

  return (
    <div className="relative min-h-screen text-foreground">
      <div className="fixed inset-0 z-0" aria-hidden>
        <Iridescence speed={1} amplitude={0.1} mouseReact className="h-full w-full" />
      </div>
      <div
        className="pointer-events-none fixed inset-0 z-[1] bg-background/70 supports-backdrop-filter:backdrop-blur-[2px] dark:bg-background/60"
        aria-hidden
      />

      <div className="relative z-10">
        <Header theme={theme} setTheme={setTheme} />

        <main className="mx-auto max-w-7xl px-4 pb-24 pt-8 sm:px-6 lg:px-8">
        {!result && <Hero />}

        {/* Upload + sample picker */}
        <section className="mt-10 grid gap-6 lg:grid-cols-[1.6fr_1fr]">
          <Card className="border-2 border-dashed">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Upload className="h-5 w-5" /> Upload your dataset
              </CardTitle>
              <CardDescription>CSV with at least a sensitive attribute and an outcome column.</CardDescription>
            </CardHeader>
            <CardContent>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleFile(f);
                }}
                onClick={() => fileRef.current?.click()}
                className={cn(
                  "flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-border bg-muted/30 px-6 py-10 text-center transition-colors hover:bg-muted/60",
                  dragOver && "border-primary bg-primary/5",
                )}
              >
                <Upload className="mb-3 h-8 w-8 text-muted-foreground" />
                <p className="text-sm font-medium">
                  {fileName ? fileName : "Drop a CSV here or click to browse"}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  With the dev API running, the CSV is sent to the local Python engine; otherwise analysis stays in your
                  browser.
                </p>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFile(f);
                  }}
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Sparkles className="h-5 w-5" /> Try a sample
              </CardTitle>
              <CardDescription>Datasets with realistic injected bias.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {(Object.keys(SAMPLE_DATASETS) as SampleKey[]).map((k) => (
                <button
                  key={k}
                  onClick={() => loadSample(k)}
                  className="group flex items-start justify-between gap-3 rounded-md border border-border bg-card p-3 text-left transition-colors hover:border-primary hover:bg-accent/30"
                >
                  <div>
                    <div className="text-sm font-semibold">{SAMPLE_DATASETS[k].name}</div>
                    <div className="text-xs text-muted-foreground">{SAMPLE_DATASETS[k].description}</div>
                  </div>
                  <span className="self-center text-xs font-medium text-primary opacity-0 transition-opacity group-hover:opacity-100">
                    Load →
                  </span>
                </button>
              ))}
            </CardContent>
          </Card>
        </section>

        {/* Dataset validation */}
        {rows && validation && (
          <Card className="mt-6 border-2" data-validation-card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {validation.ok ? (
                  <>
                    <Check className="h-5 w-5 text-emerald-600" />
                    Dataset is valid
                  </>
                ) : (
                  <>
                    <FileWarning className="h-5 w-5 text-destructive" />
                    Dataset validation failed
                  </>
                )}
              </CardTitle>
              <CardDescription>
                Checks for CSV structure, duplicates, missing values, and column readiness (configure sensitive + outcome
                columns for full checks).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2 text-sm">
                {validation.items.map((item, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className={cn("mt-0.5 font-bold", item.ok ? "text-emerald-600" : "text-destructive")}>
                      {item.ok ? "✅" : "❌"}
                    </span>
                    <span>
                      <span className="font-medium">{item.label}</span>
                      {item.detail && (
                        <span className="block text-xs text-muted-foreground">{item.detail}</span>
                      )}
                      {item.optional && (
                        <span className="ml-1 text-[10px] uppercase text-muted-foreground">(hint)</span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}

        {/* Configuration */}
        {rows && (
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Configure the audit</CardTitle>
              <CardDescription>
                {rows.length} rows · {columns.length} columns · {fileName}
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-[1fr_1fr_auto]">
              <SelectField
                label="Sensitive attribute"
                value={sensitive}
                options={columns}
                onChange={setSensitive}
                hint={
                  sensitiveCandidates.length
                    ? `Detected: ${sensitiveCandidates.join(", ")}`
                    : "No standard attribute detected — pick manually."
                }
              />
              <SelectField
                label="Outcome / decision column"
                value={outcome}
                options={columns}
                onChange={setOutcome}
                hint="Binary outcome like Hired, Approved, Admitted, Selected."
              />
              <div className="flex items-end gap-2">
                <Button onClick={runAnalysis} disabled={loading || !sensitive || !outcome} className="w-full md:w-auto">
                  {loading ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Analyzing…
                    </>
                  ) : (
                    "Run audit"
                  )}
                </Button>
                <Button variant="outline" onClick={reset} aria-label="Reset">
                  <RotateCcw className="h-4 w-4" />
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {error && (
          <div className="mt-6 flex items-start gap-3 rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
            <FileWarning className="mt-0.5 h-4 w-4 shrink-0" />
            <div>{error}</div>
          </div>
        )}

        {loading && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 backdrop-blur-sm"
            role="status"
            aria-live="polite"
          >
            <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card px-8 py-6 shadow-lg">
              <Loader2 className="h-10 w-10 animate-spin text-primary" />
              <p className="text-sm font-medium">Analyzing your dataset…</p>
            </div>
          </div>
        )}

        {result && (
          <Results
            result={result}
            analysisSource={analysisSource}
            onDownloadJson={downloadReport}
            onDownloadTxt={downloadSummaryTxt}
          />
        )}
      </main>

        <footer className="border-t border-border py-8 text-center text-xs text-muted-foreground">
          BiasAudit AI · Fairness auditing · Built with TanStack Start
        </footer>
      </div>
    </div>
  );
}

// -------- Sub-components --------------------------------------------------

function Header({
  theme,
  setTheme,
}: {
  theme: "light" | "dark";
  setTheme: (t: "light" | "dark") => void;
}) {
  return (
    <header className="sticky top-0 z-20 border-b border-border bg-background/80 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-3">
          <img
            src="/logo.png"
            alt=""
            width={36}
            height={36}
            className="h-9 w-9 shrink-0 rounded-md border border-border bg-card object-contain shadow-sm"
          />
          <div>
            <div className="text-sm font-bold tracking-tight">BiasAudit AI</div>
            <div className="text-[10px] uppercase tracking-widest text-muted-foreground">
              Bias detection · v1.0
            </div>
          </div>
        </div>
        <Button variant="ghost" size="icon" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
          {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </Button>
      </div>
    </header>
  );
}

function Hero() {
  return (
    <section className="mx-auto max-w-3xl text-center">
      <Badge variant="outline" className="mb-4">
        Fairness · Transparency · Accountability
      </Badge>
      <h1 className="text-balance text-4xl font-bold tracking-tight sm:text-5xl">
        Audit your AI decisions for{" "}
        <span className="bg-gradient-to-r from-primary to-chart-5 bg-clip-text text-transparent">
          hidden bias
        </span>
      </h1>
      <p className="mt-4 text-pretty text-base text-muted-foreground sm:text-lg">
        Upload a CSV, pick a sensitive attribute, and instantly see selection-rate gaps, disparate-impact ratios, and dataset health — with plain-language explanations.
      </p>
    </section>
  );
}

function SelectField({
  label,
  value,
  options,
  onChange,
  hint,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (v: string) => void;
  hint?: string;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 rounded-md border border-input bg-background px-3 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-ring"
      >
        {options.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
      {hint && <span className="text-[11px] text-muted-foreground">{hint}</span>}
    </label>
  );
}

function Results({
  result,
  analysisSource,
  onDownloadJson,
  onDownloadTxt,
}: {
  result: AnalysisResult;
  analysisSource: "python" | "browser" | null;
  onDownloadJson: () => void;
  onDownloadTxt: () => void;
}) {
  const sevColor = {
    success: "bg-success text-success-foreground",
    warning: "bg-warning text-warning-foreground",
    destructive: "bg-destructive text-destructive-foreground",
  }[result.fairness.severity];

  const chartData = result.groupStats.map((g) => ({
    group: g.group,
    "Selection Rate": +(g.selectionRate * 100).toFixed(1),
    Count: g.count,
  }));

  const PIE_COLORS = [
    "var(--color-chart-1)",
    "var(--color-chart-2)",
    "var(--color-chart-3)",
    "var(--color-chart-4)",
    "var(--color-chart-5)",
  ];

  return (
    <section className="mt-10 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Audit results</h2>
          <p className="text-xs text-muted-foreground">
            Generated {new Date(result.timestamp).toLocaleString()}
            {analysisSource === "python" && " · Python engine"}
            {analysisSource === "browser" && " · In-browser engine"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={onDownloadJson} variant="outline" size="sm">
            <Download className="mr-2 h-4 w-4" /> JSON report
          </Button>
          <Button onClick={onDownloadTxt} variant="outline" size="sm">
            <Download className="mr-2 h-4 w-4" /> Summary (.txt)
          </Button>
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi
          label="Bias Score"
          value={`${(result.metrics.biasScore * 100).toFixed(1)}pp`}
          helper={`${result.privilegedGroup} − ${result.underprivilegedGroup}`}
        />
        <Kpi
          label="Fairness Verdict"
          value={result.fairness.badge}
          helper={result.fairness.label}
          accentClassName={sevColor}
        />
        <Kpi
          label="Model Accuracy"
          value={result.modelAccuracy === null ? "n/a" : `${(result.modelAccuracy * 100).toFixed(1)}%`}
          helper={result.training.message}
        />
        <Kpi label="Total Records" value={String(result.totalRecords)} helper={`Across ${result.groupStats.length} groups`} />
      </div>

      {/* Charts */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Selection rate by group</CardTitle>
            <CardDescription>Percent receiving a positive outcome.</CardDescription>
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={chartData} margin={{ top: 10, right: 16, bottom: 10, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                <XAxis dataKey="group" tick={{ fontSize: 12, fill: "var(--color-muted-foreground)" }} />
                <YAxis unit="%" tick={{ fontSize: 12, fill: "var(--color-muted-foreground)" }} />
                <Tooltip
                  contentStyle={{
                    background: "var(--color-popover)",
                    border: "1px solid var(--color-border)",
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="Selection Rate" radius={[6, 6, 0, 0]}>
                  {chartData.map((d, i) => (
                    <Cell
                      key={i}
                      fill={
                        d.group === result.privilegedGroup
                          ? "var(--color-chart-2)"
                          : d.group === result.underprivilegedGroup
                            ? "var(--color-chart-4)"
                            : "var(--color-chart-1)"
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Dataset distribution</CardTitle>
            <CardDescription>Group representation across the dataset.</CardDescription>
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={280}>
              <PieChart>
                <Pie
                  data={chartData}
                  dataKey="Count"
                  nameKey="group"
                  innerRadius={50}
                  outerRadius={95}
                  paddingAngle={2}
                >
                  {chartData.map((_, i) => (
                    <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    background: "var(--color-popover)",
                    border: "1px solid var(--color-border)",
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>

      {/* Group table */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Group comparison</CardTitle>
          <CardDescription>Per-group counts and selection rates.</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Group</TableHead>
                <TableHead className="text-right">Count</TableHead>
                <TableHead className="text-right">Positives</TableHead>
                <TableHead className="text-right">Selection Rate</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.groupStats.map((g) => (
                <TableRow key={g.group}>
                  <TableCell className="font-medium">{g.group}</TableCell>
                  <TableCell className="text-right">{g.count}</TableCell>
                  <TableCell className="text-right">{g.positives}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {(g.selectionRate * 100).toFixed(1)}%
                  </TableCell>
                  <TableCell>
                    {g.group === result.privilegedGroup && (
                      <Badge className="bg-success text-success-foreground hover:bg-success">Most favored</Badge>
                    )}
                    {g.group === result.underprivilegedGroup && (
                      <Badge variant="destructive">Least favored</Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Multi-metric */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Fairness metrics</CardTitle>
          <CardDescription>
            Multiple definitions of fairness — consider all of them. A model can be accurate yet still biased against a
            group; accuracy alone does not guarantee fairness.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Metric
            label="Statistical parity diff"
            value={result.metrics.statisticalParityDifference.toFixed(3)}
            ideal="≈ 0"
          />
          <Metric
            label="Disparate impact ratio"
            value={result.metrics.disparateImpactRatio.toFixed(2)}
            ideal="≥ 0.80 (4/5 rule)"
            warn={result.metrics.disparateImpactRatio < 0.8}
          />
          <Metric label="Bias score" value={`${(result.metrics.biasScore * 100).toFixed(1)}pp`} ideal="< 10pp" warn={result.metrics.biasScore > 0.1} />
          <Metric
            label="Equal opportunity diff"
            value={result.metrics.equalOpportunityDifference?.toFixed(3) ?? "n/a"}
            ideal="≈ 0"
          />
        </CardContent>
      </Card>

      {/* Why + Recommendations */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Why this result?</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm leading-relaxed text-muted-foreground">{result.explanation}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Smart recommendations</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-3">
              {result.recommendations.map((r, i) => (
                <li key={i} className="flex items-start gap-2 text-sm">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <span>{r}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      {/* Health */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Dataset health</CardTitle>
          <CardDescription>Pre-flight checks on your raw data.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Metric label="Total rows" value={String(result.health.totalRows)} />
          <Metric label="Duplicates" value={String(result.health.duplicates)} warn={result.health.duplicates > 0} />
          <Metric label="Missing cells" value={String(result.health.missingCells)} warn={result.health.missingCells > 0} />
          <Metric
            label="Class balance"
            value={`${result.health.classBalance.positive} / ${result.health.classBalance.negative}`}
          />
          {result.health.warnings.length > 0 && (
            <div className="sm:col-span-2 lg:col-span-4">
              <ul className="space-y-1.5">
                {result.health.warnings.map((w, i) => (
                  <li key={i} className="flex items-start gap-2 text-xs text-warning-foreground">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 text-warning" />
                    <span className="text-foreground/80">{w}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Audit summary */}
      <Card className="border-primary/30 bg-gradient-to-br from-primary/5 to-transparent">
        <CardHeader>
          <CardTitle>Fairness audit summary</CardTitle>
          <CardDescription>The one-paragraph version for stakeholders.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p>
            <strong>Sensitive attribute:</strong> {result.sensitiveAttribute} ·{" "}
            <strong>Outcome:</strong> {result.outcomeColumn}
          </p>
          <p>
            <strong>Most favored:</strong> {result.privilegedGroup} ·{" "}
            <strong>Least favored:</strong> {result.underprivilegedGroup}
          </p>
          <p>
            <strong>Risk level:</strong>{" "}
            <span className={cn("rounded-md px-2 py-0.5 text-xs font-semibold", sevColor)}>
              {result.fairness.badge}
            </span>{" "}
            — {result.fairness.label}.
          </p>
          <p className="text-muted-foreground">
            Recommendation: {result.recommendations[0]}
          </p>
        </CardContent>
      </Card>
    </section>
  );
}

function Kpi({
  label,
  value,
  helper,
  accentClassName,
}: {
  label: string;
  value: string;
  helper?: string;
  accentClassName?: string;
}) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-1 p-5">
        <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
          {label}
        </span>
        <span
          className={cn(
            "text-2xl font-bold tabular-nums",
            accentClassName && "inline-block w-fit rounded-md px-2 py-0.5 text-xl",
            accentClassName,
          )}
        >
          {value}
        </span>
        {helper && <span className="text-xs text-muted-foreground">{helper}</span>}
      </CardContent>
    </Card>
  );
}

function Metric({
  label,
  value,
  ideal,
  warn,
}: {
  label: string;
  value: string;
  ideal?: string;
  warn?: boolean;
}) {
  return (
    <div className="rounded-md border border-border bg-card p-3">
      <div className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">{label}</div>
      <div className={cn("mt-1 text-lg font-bold tabular-nums", warn && "text-destructive")}>{value}</div>
      {ideal && <div className="text-[11px] text-muted-foreground">Ideal: {ideal}</div>}
    </div>
  );
}
