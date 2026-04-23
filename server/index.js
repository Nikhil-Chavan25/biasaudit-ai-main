/**
 * API: multer CSV upload → Python bias_audit.py → JSON for the frontend.
 */
import cors from "cors";
import express from "express";
import multer from "multer";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.join(__dirname, "..");
const uploadDir = path.join(os.tmpdir(), "fairlens-uploads");

await fs.mkdir(uploadDir, { recursive: true }).catch(() => {});

const upload = multer({
  dest: uploadDir,
  limits: { fileSize: 15 * 1024 * 1024 },
});

const app = express();
app.use(cors());
app.use(express.json());

const PORT = Number(process.env.API_PORT) || 3001;

function resolvePython() {
  if (process.env.PYTHON_PATH) return process.env.PYTHON_PATH;
  return process.platform === "win32" ? "python" : "python3";
}

app.post("/api/analyze", upload.single("file"), (req, res) => {
  const sensitive = req.body?.sensitive?.trim();
  const outcome = req.body?.outcome?.trim();
  if (!req.file?.path) {
    return res.status(400).json({ error: "No CSV file uploaded." });
  }
  if (!sensitive || !outcome) {
    void fs.unlink(req.file.path).catch(() => {});
    return res.status(400).json({ error: "Missing sensitive or outcome column name." });
  }

  const script = path.join(projectRoot, "python", "bias_audit.py");
  const py = resolvePython();
  const args = [script, "--csv", req.file.path, "--sensitive", sensitive, "--outcome", outcome];

  const child = spawn(py, args, {
    cwd: projectRoot,
    windowsHide: true,
  });
  let out = "";
  let err = "";
  child.stdout.on("data", (d) => {
    out += d.toString();
  });
  child.stderr.on("data", (d) => {
    err += d.toString();
  });
  child.on("error", async (e) => {
    await fs.unlink(req.file.path).catch(() => {});
    return res.status(500).json({
      error: `Could not start Python (${py}). Install Python 3 and pandas/scikit-learn, or set PYTHON_PATH.`,
      detail: String(e.message ?? e),
    });
  });
  child.on("close", async (code) => {
    await fs.unlink(req.file.path).catch(() => {});
    if (code !== 0) {
      return res.status(500).json({
        error: "Python analysis failed.",
        detail: err.trim() || `Exit code ${code}`,
      });
    }
    try {
      const data = JSON.parse(out);
      return res.json(data);
    } catch {
      return res.status(500).json({
        error: "Invalid JSON from Python.",
        detail: (out + err).slice(0, 2000),
      });
    }
  });
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "fairlens-api" });
});

app.listen(PORT, () => {
  console.log(`FairLens API listening on http://127.0.0.1:${PORT}`);
});
