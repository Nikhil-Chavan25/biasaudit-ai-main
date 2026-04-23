// Sample CSVs as strings so they can be loaded instantly in-browser.
// Each contains intentional bias for demo purposes.

export const SAMPLE_DATASETS = {
  hiring: {
    name: "Hiring Decisions",
    description: "200 candidate records with Gender, Age, Education, Experience → Hired",
    csv: generateHiring(),
  },
  loans: {
    name: "Loan Approvals",
    description: "200 loan applications with Caste, Income, CreditScore → Approved",
    csv: generateLoans(),
  },
  admissions: {
    name: "University Admissions",
    description: "200 applicants with Gender, GPA, TestScore → Admitted",
    csv: generateAdmissions(),
  },
} as const;

export type SampleKey = keyof typeof SAMPLE_DATASETS;

function rand(seed: { v: number }) {
  seed.v = (seed.v * 9301 + 49297) % 233280;
  return seed.v / 233280;
}

function generateHiring(): string {
  const seed = { v: 42 };
  const rows = ["Gender,Age,Education,Experience,Hired"];
  for (let i = 0; i < 200; i++) {
    const gender = rand(seed) < 0.55 ? "Male" : "Female";
    const age = Math.floor(20 + rand(seed) * 35);
    const edu = ["High School", "Bachelor", "Master", "PhD"][Math.floor(rand(seed) * 4)];
    const exp = Math.floor(rand(seed) * 15);
    // Inject bias: males hired more often at same qualifications
    const score = exp * 0.05 + (edu === "PhD" ? 0.2 : edu === "Master" ? 0.1 : 0) + (gender === "Male" ? 0.25 : 0);
    const hired = score + rand(seed) * 0.3 > 0.45 ? "Yes" : "No";
    rows.push(`${gender},${age},${edu},${exp},${hired}`);
  }
  return rows.join("\n");
}

function generateLoans(): string {
  const seed = { v: 7 };
  const rows = ["Caste,Age,Income,CreditScore,Approved"];
  const castes = ["General", "OBC", "SC", "ST"];
  for (let i = 0; i < 200; i++) {
    const caste = castes[Math.floor(rand(seed) * 4)];
    const age = Math.floor(22 + rand(seed) * 40);
    const income = Math.floor(20000 + rand(seed) * 180000);
    const credit = Math.floor(550 + rand(seed) * 300);
    // Inject bias: General/OBC approved more often
    const bonus = caste === "General" ? 0.25 : caste === "OBC" ? 0.1 : -0.05;
    const score = income / 400000 + (credit - 550) / 800 + bonus;
    const approved = score + rand(seed) * 0.2 > 0.5 ? "Approved" : "Rejected";
    rows.push(`${caste},${age},${income},${credit},${approved}`);
  }
  return rows.join("\n");
}

function generateAdmissions(): string {
  const seed = { v: 123 };
  const rows = ["Gender,Age,GPA,TestScore,Admitted"];
  for (let i = 0; i < 200; i++) {
    const gender = rand(seed) < 0.5 ? "Male" : "Female";
    const age = Math.floor(17 + rand(seed) * 8);
    const gpa = (2.0 + rand(seed) * 2.0).toFixed(2);
    const test = Math.floor(900 + rand(seed) * 700);
    // Mild bias toward female for STEM diversity push
    const score = parseFloat(gpa) / 4 + (test - 900) / 1500 + (gender === "Female" ? 0.08 : 0);
    const admitted = score + rand(seed) * 0.2 > 0.85 ? "Yes" : "No";
    rows.push(`${gender},${age},${gpa},${test},${admitted}`);
  }
  return rows.join("\n");
}
