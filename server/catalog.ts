import type { PdfProduct } from '../src/types.ts';

export const TRUSTED_PDF_CATALOG: PdfProduct[] = [
  {
    id: 'hsc-physics-1st-master',
    title: 'HSC Physics 1st Paper Master Guide (2026)',
    titleBn: 'এইচএসসি পদার্থবিজ্ঞান ১ম পত্র মাস্টার গাইড (২০২৬)',
    subject: 'Physics 1st Paper',
    pages: 148,
    price: 250,
    descriptionBn:
      'ভেক্টর, গতিবিদ্যা, নিউটোনিয়ান বলবিদ্যা, কাজ-ক্ষমতা-শক্তি ও মহাকর্ষ অধ্যায়ের পূর্ণাঙ্গ সূত্র, সৃজনশীল ও গাণিতিক সমাধান।',
    sampleTopics: [
      'Chapter 2: Vector Calculus & River-Boat Problems',
      'Chapter 4: Rotational Dynamics & Moment of Inertia',
      'Chapter 5: Work, Energy & Conservation Laws',
      'Chapter 6: Gravitation & Escape Velocity',
    ],
  },
  {
    id: 'hsc-higher-math-calculus',
    title: 'HSC Higher Math Calculus & Trigonometry Pack',
    titleBn: 'এইচএসসি উচ্চতর গণিত ক্যালকুলাস ও ত্রিকোণমিতি প্যাক',
    subject: 'Higher Math',
    pages: 192,
    price: 350,
    descriptionBn:
      'বোর্ড পরীক্ষার বিগত ১০ বছরের সৃজনশীল ও MCQ বিশ্লেষণসহ অন্তরীকরণ, যোগজীকরণ এবং বিপরীত ত্রিকোণমিতির পূর্ণাঙ্গ বই।',
    sampleTopics: [
      'Limits, Continuity & L’Hopital Shortcut Techniques',
      'Maxima, Minima & Tangent Geometry',
      'Definite Integrals & Area Under Curves',
      'Inverse Trigonometric Identities & Equations',
    ],
  },
  {
    id: 'ssc-chemistry-formula-vault',
    title: 'SSC Chemistry Complete Reaction & Formula Book',
    titleBn: 'এসএসসি রসায়ন সম্পূর্ণ বিক্রিয়া ও সূত্র সংগ্রহ',
    subject: 'Chemistry',
    pages: 96,
    price: 150,
    descriptionBn:
      'রাসায়নিক বন্ধন, মোলের ধারণা, তড়িৎ রসায়ন ও জৈব রসায়নের প্রতিটি বিক্রিয়া সহজ ব্যাখ্যা ও বোর্ড সাজেশনসহ।',
    sampleTopics: [
      'Periodic Table Trends & Ionization Energy',
      'Stoichiometry & Molarity Numerical Bank',
      'Hydrocarbons, Alcohols & Organic Mechanisms',
      'Electrolysis & Galvanic Cell Summaries',
    ],
  },
  {
    id: 'english-grammar-admission-notes',
    title: 'University Admission English Grammar & Vocabulary Vault',
    titleBn: 'ভার্সিটি এডমিশন ইংলিশ গ্রামার ও ভোকাবুলারি ভল্ট',
    subject: 'English & Admission',
    pages: 120,
    price: 490,
    descriptionBn:
      'ঢাকা বিশ্ববিদ্যালয়, বুয়েট ও মেডিকেল ভর্তি পরীক্ষার প্রশ্নের আলোকে গ্রামার রুলস, রাইট ফর্ম অব ভার্বস ও প্রিপোজিশন মাস্টার শিট।',
    sampleTopics: [
      'Subject-Verb Agreement & Subjunctive Mood',
      'Conditional Clauses & Dangling Modifiers',
      '500 High-Frequency Admission Synonyms & Idioms',
      'Appropriate Prepositions Quick Matrix',
    ],
  },
];

export function getTrustedProductById(productId: string): PdfProduct | null {
  return TRUSTED_PDF_CATALOG.find((p) => p.id === productId) || null;
}

function escapePdfText(input: string): string {
  return input
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/**
 * Generates a valid multi-page %PDF-1.4 binary document server-side.
 * When `accessType === 'preview_50'`, strictly truncates to the first 50% of preview sections
 * and adds a clear Rashed Academy locked-preview notice on the final page.
 */
export function buildProtectedPdfBuffer(
  product: PdfProduct,
  accessType: 'preview_50' | 'full',
  recipientLabel: string
): Buffer {
  const allChapters = [
    ...product.sampleTopics,
    'Solved Board Examination Creative Questions (Set A)',
    'Solved Board Examination Creative Questions (Set B)',
    'MCQ Shortcut Bank & Timed Practice Drill',
    'Final Answer Key & Teacher Verification Notes',
  ];

  const halfCount = Math.max(2, Math.ceil(allChapters.length * 0.5));
  const includedSections =
    accessType === 'full' ? allChapters : allChapters.slice(0, halfCount);

  const pageStreams: string[] = [];

  // Cover page
  const coverLines = [
    `BT`,
    `/F1 20 Tf 54 740 Td (${escapePdfText('RASHED ACADEMY - OFFICIAL STUDY PDF')}) Tj`,
    `/F1 15 Tf 0 -34 Td (${escapePdfText(product.title)}) Tj`,
    `/F1 11 Tf 0 -24 Td (${escapePdfText(`Subject: ${product.subject}  |  Catalog Pages: ${product.pages}  |  Price: Tk ${product.price}`)}) Tj`,
    `/F1 11 Tf 0 -20 Td (${escapePdfText(`Access Level: ${accessType === 'full' ? 'FULL AUTHORIZED EDITION' : '50% PREVIEW EDITION (LOCKED AFTER HALFWAY)'}`)}) Tj`,
    `/F1 10 Tf 0 -20 Td (${escapePdfText(`Licensed To: ${recipientLabel}`)}) Tj`,
    `/F1 11 Tf 0 -36 Td (${escapePdfText('Table of Contents Included in This File:')}) Tj`,
  ];

  includedSections.forEach((sec, idx) => {
    coverLines.push(
      `/F1 10 Tf 0 -18 Td (${escapePdfText(`${idx + 1}. ${sec}`)}) Tj`
    );
  });

  if (accessType === 'preview_50') {
    coverLines.push(
      `/F1 11 Tf 0 -32 Td (${escapePdfText('NOTE: Remaining 50% chapters are locked on the server until payment is confirmed.')}) Tj`
    );
  }
  coverLines.push(`ET`);
  pageStreams.push(coverLines.join('\n'));

  // Content pages
  includedSections.forEach((topic, idx) => {
    const lines = [
      `BT`,
      `/F1 16 Tf 54 740 Td (${escapePdfText(`Section ${idx + 1}: ${topic}`)}) Tj`,
      `/F1 10 Tf 0 -24 Td (${escapePdfText(`Rashed Academy | ${product.title} | ${accessType === 'full' ? 'Full Copy' : 'Preview 50%'}`)}) Tj`,
      `/F1 11 Tf 0 -34 Td (${escapePdfText('Key Concept Summary:')}) Tj`,
      `/F1 10 Tf 0 -20 Td (${escapePdfText(`1. Core definitions, derivations, and exam formulas for ${topic}.`)}) Tj`,
      `/F1 10 Tf 0 -18 Td (${escapePdfText('2. Worked step-by-step problem solving methodology for board & admission exams.')}) Tj`,
      `/F1 10 Tf 0 -18 Td (${escapePdfText('3. Common student calculation traps and unit conversion checks.')}) Tj`,
      `/F1 10 Tf 0 -28 Td (${escapePdfText(`Watermark / License ID: ${recipientLabel}`)}) Tj`,
      `ET`,
    ];
    pageStreams.push(lines.join('\n'));
  });

  // Build valid PDF 1.4 objects
  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: Font
  const pageCount = pageStreams.length;
  const pageObjNumbers: number[] = [];
  let nextObjNum = 4;

  const pageObjects: Array<{ pageNum: number; contentNum: number; stream: string }> = [];
  for (const stream of pageStreams) {
    const pageNum = nextObjNum++;
    const contentNum = nextObjNum++;
    pageObjNumbers.push(pageNum);
    pageObjects.push({ pageNum, contentNum, stream });
  }

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNumbers.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageCount} >>\nendobj\n`
  );
  objects.push(
    `3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`
  );

  for (const item of pageObjects) {
    objects.push(
      `${item.pageNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${item.contentNum} 0 R >>\nendobj\n`
    );
    const streamLen = Buffer.byteLength(item.stream, 'utf8');
    objects.push(
      `${item.contentNum} 0 obj\n<< /Length ${streamLen} >>\nstream\n${item.stream}\nendstream\nendobj\n`
    );
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];

  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += `0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'utf8');
}
