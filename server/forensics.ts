import crypto from 'crypto';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import type { ExifForensicReport, TransactionType } from '../src/types.ts';

export function generateOrderRef(): string {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let suffix = '';
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i++) {
    suffix += chars[bytes[i] % chars.length];
  }
  return `RA-2026-${suffix}`;
}

export function normalizePhone(raw: string | null | undefined): string {
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('880') && digits.length === 13) {
    return digits.slice(2);
  }
  if (digits.startsWith('01') && digits.length === 11) {
    return digits;
  }
  return digits;
}

export function normalizeTxType(raw: string | null | undefined): TransactionType {
  if (!raw) return 'Unknown';
  const lower = raw.toLowerCase();
  if (lower.includes('payment')) return 'Payment';
  if (lower.includes('send')) return 'Send Money';
  if (lower.includes('cash')) return 'Cash Out';
  if (lower.includes('recharge')) return 'Mobile Recharge';
  if (lower.includes('bill')) return 'Pay Bill';
  return 'Unknown';
}

export function phonesMatchWithMasking(
  expectedRaw: string,
  extractedRaw: string | null | undefined
): 'exact' | 'masked_match' | 'mismatch' | 'missing' {
  if (!extractedRaw || !extractedRaw.trim()) return 'missing';
  const expected = normalizePhone(expectedRaw);
  if (!expected) return 'mismatch';

  const cleanExtracted = extractedRaw.replace(/[\s\-()]/g, '');
  if (/^\+?88?01\d{9}$/.test(cleanExtracted)) {
    return normalizePhone(cleanExtracted) === expected ? 'exact' : 'mismatch';
  }

  const maskedMatch = cleanExtracted.match(/^(?:\+?88)?(01\d{1,5})[*xX]+(\d{2,4})$/);
  if (maskedMatch) {
    const [, prefix, suffix] = maskedMatch;
    return expected.startsWith(prefix) && expected.endsWith(suffix) ? 'masked_match' : 'mismatch';
  }

  const normalized = normalizePhone(extractedRaw);
  if (!normalized) return 'missing';
  return normalized === expected ? 'exact' : 'mismatch';
}

export function computeSha256(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

interface RawBitmap {
  width: number;
  height: number;
  rgba: Uint8Array;
}

function decodeWebpMinimal(_buffer: Buffer): RawBitmap | null {
  return null;
}

function decodeBitmapForHash(buffer: Buffer, mimeType: string): RawBitmap | null {
  try {
    if (mimeType.includes('png') || (buffer[0] === 0x89 && buffer[1] === 0x50)) {
      const parsed = PNG.sync.read(buffer);
      return { width: parsed.width, height: parsed.height, rgba: parsed.data };
    }
    if (
      mimeType.includes('jpeg') ||
      mimeType.includes('jpg') ||
      (buffer[0] === 0xff && buffer[1] === 0xd8)
    ) {
      const parsed = jpeg.decode(buffer, { useTArray: true });
      return { width: parsed.width, height: parsed.height, rgba: parsed.data };
    }
    if (mimeType.includes('webp')) {
      return decodeWebpMinimal(buffer);
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Computes a 64-bit Difference Hash (dHash) over a 9x8 grayscale downsample.
 * Resilient to light JPEG recompression/resizing, so cropped/re-saved duplicates trigger similarity warnings.
 * Never rejects a payment by itself.
 */
export function computePerceptualDHash(buffer: Buffer, mimeType: string): string {
  const bmp = decodeBitmapForHash(buffer, mimeType);
  if (!bmp || bmp.width < 9 || bmp.height < 8) {
    // Deterministic byte-sampling fallback for WebP/unusual images
    const sampleSize = 72;
    const vals: number[] = [];
    const step = Math.max(1, Math.floor(buffer.length / sampleSize));
    for (let i = 0; i < sampleSize; i++) {
      vals.push(buffer[(i * step) % buffer.length] || 0);
    }
    let hex = '';
    for (let row = 0; row < 8; row++) {
      let byte = 0;
      for (let col = 0; col < 8; col++) {
        const left = vals[row * 9 + col];
        const right = vals[row * 9 + col + 1];
        if (left > right) byte |= 1 << (7 - col);
      }
      hex += byte.toString(16).padStart(2, '0');
    }
    return `fb_${hex}`;
  }

  const gridW = 9;
  const gridH = 8;
  const gray = new Float64Array(gridW * gridH);

  for (let gy = 0; gy < gridH; gy++) {
    const syStart = Math.floor((gy / gridH) * bmp.height);
    const syEnd = Math.max(syStart + 1, Math.floor(((gy + 1) / gridH) * bmp.height));
    for (let gx = 0; gx < gridW; gx++) {
      const sxStart = Math.floor((gx / gridW) * bmp.width);
      const sxEnd = Math.max(sxStart + 1, Math.floor(((gx + 1) / gridW) * bmp.width));
      let sum = 0;
      let count = 0;
      const stepY = Math.max(1, Math.floor((syEnd - syStart) / 6));
      const stepX = Math.max(1, Math.floor((sxEnd - sxStart) / 6));

      for (let y = syStart; y < syEnd; y += stepY) {
        for (let x = sxStart; x < sxEnd; x += stepX) {
          const idx = (y * bmp.width + x) * 4;
          const lum =
            0.299 * bmp.rgba[idx] +
            0.587 * bmp.rgba[idx + 1] +
            0.114 * bmp.rgba[idx + 2];
          sum += lum;
          count++;
        }
      }
      gray[gy * gridW + gx] = count > 0 ? sum / count : 0;
    }
  }

  let hex = '';
  for (let gy = 0; gy < gridH; gy++) {
    let byteVal = 0;
    for (let gx = 0; gx < 8; gx++) {
      if (gray[gy * gridW + gx] > gray[gy * gridW + gx + 1]) {
        byteVal |= 1 << (7 - gx);
      }
    }
    hex += byteVal.toString(16).padStart(2, '0');
  }
  return hex;
}

export function hammingDistanceHex(a: string, b: string): number {
  const cleanA = a.replace(/^fb_/, '');
  const cleanB = b.replace(/^fb_/, '');
  if (!cleanA || !cleanB || cleanA.length !== cleanB.length) return 64;
  let dist = 0;
  for (let i = 0; i < cleanA.length; i += 2) {
    const x = parseInt(cleanA.slice(i, i + 2), 16) ^ parseInt(cleanB.slice(i, i + 2), 16);
    let n = x;
    while (n) {
      dist += n & 1;
      n >>= 1;
    }
  }
  return dist;
}

const EDITING_SIGNATURES: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /adobe\s*photoshop/i, label: 'Adobe Photoshop' },
  { pattern: /\bcanva\b/i, label: 'Canva' },
  { pattern: /\bpicsart\b/i, label: 'PicsArt' },
  { pattern: /\bgimp\b/i, label: 'GIMP' },
  { pattern: /\bsnapseed\b/i, label: 'Snapseed' },
  { pattern: /\bfigma\b/i, label: 'Figma' },
  { pattern: /\bphotopea\b/i, label: 'Photopea' },
  { pattern: /\bpixellab\b/i, label: 'PixelLab' },
  { pattern: /\blightroom\b/i, label: 'Adobe Lightroom' },
  { pattern: /\bmidjourney\b|\bdall[- ]?e\b|\bstable\s*diffusion\b/i, label: 'AI Image Generator' },
];

/**
 * Inspects EXIF/XMP/PNG tEXt/iTXt chunks for editing software or AI generator signatures.
 */
export function inspectImageMetadata(buffer: Buffer, mimeType: string): ExifForensicReport {
  const headerSlice = buffer.subarray(0, Math.min(buffer.length, 256 * 1024));
  const asciiText = headerSlice.toString('latin1');
  const detectedTools: string[] = [];

  for (const sig of EDITING_SIGNATURES) {
    if (sig.pattern.test(asciiText) && !detectedTools.includes(sig.label)) {
      detectedTools.push(sig.label);
    }
  }

  const hasExif = asciiText.includes('Exif\x00\x00') || asciiText.includes('eXIf');
  const hasXmp = asciiText.includes('http://ns.adobe.com/xap');
  const suspicious = detectedTools.length > 0;

  const format = mimeType.replace('image/', '').toUpperCase();
  if (suspicious) {
    return {
      suspicious: true,
      format,
      detectedTools,
      metadataSummary: `Detected editing software metadata (${detectedTools.join(', ')}) inside ${format} headers.`,
      metadataSummaryBn: `ছবির মেটাডেটায় এডিটিং টুলের চিহ্ন পাওয়া গেছে (${detectedTools.join(', ')})।`,
    };
  }

  return {
    suspicious: false,
    format,
    detectedTools: [],
    metadataSummary: hasExif || hasXmp
      ? `${format} EXIF/XMP inspected cleanly with no known image editor signature.`
      : `Clean ${format} file structure (no editing-tool software tag detected).`,
    metadataSummaryBn: hasExif || hasXmp
      ? `${format} EXIF/XMP মেটাডেটা যাচাই করা হয়েছে—কোনো এডিটিং সফটওয়্যারের চিহ্ন পাওয়া যায়নি।`
      : `সাধারণ ${format} স্ক্রিনশট ফরম্যাট (এডিটিং টুলের ট্যাগ পাওয়া যায়নি)।`,
  };
}

export function deterministicExtractReceiptFields(text: string): {
  trxId: string | null;
  amount: number | null;
  senderNumber: string | null;
  receiverNumber: string | null;
  reference: string | null;
  transactionTime: string | null;
  transactionType: TransactionType | null;
} {
  const trxMatch =
    text.match(
      /(?:Transaction\s*ID\s*(?:\(\s*Trx\s*ID\s*\))?|Trx\s*ID|TrxID|ট্রানজেকশন\s*আইডি)\s*[:#\-]?\s*([A-Z0-9]{5,14})/i
    ) ||
    text.match(/\b(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*\d)[A-Z0-9]{8,12}\b/);

  const amountMatch =
    text.match(/(?:^|\n)\s*(?:Amount|পরিমাণ|টাকা)\s*[:\-]?\s*(?:৳|Tk\.?|BDT)?\s*([\d,]+(?:\.\d{1,2})?)/i) ||
    text.match(/(?:Total\s*Amount|Total|সর্বমোট)\s*[:\-]?\s*(?:৳|Tk\.?|BDT)?\s*([\d,]+(?:\.\d{1,2})?)/i) ||
    text.match(/(?:৳|Tk\.?|BDT)\s*([\d,]+(?:\.\d{1,2})?)/i);

  const senderTagged = text.match(
    /(?:Sender(?:\s*Account|\s*Number)?|From|প্রেরক)\s*[:\-]?\s*((?:\+?88)?01[3-9\d*xX]{6,10}\d{2})/i
  );
  const receiverTagged = text.match(
    /(?:Receiver(?:\s*Number)?|Merchant(?:\s*Number)?|To|প্রাপক)\s*[:\-]?\s*((?:\+?88)?01[3-9\d*xX]{6,10}\d{2})/i
  );

  const phones = text.match(/(?:\+?88)?01[3-9][\d*xX]{7,9}/g) || [];
  const refMatch =
    text.match(/\b(RA-2026-[A-Z0-9]{4,10})\b/i) ||
    text.match(/(?:Reference|Ref|রেফারেন্স)\s*[:\-]?\s*([^\n\r]{2,40})/i);
  const timeMatch = text.match(
    /\d{1,2}:\d{2}\s*(?:AM|PM)?\s*(?:[-–•,]\s*)?\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}\s+\d{1,2}:\d{2}(?:\s*(?:AM|PM))?/i
  );

  const amount = amountMatch ? Number(amountMatch[1].replace(/,/g, '')) : null;
  const rawReceiver = receiverTagged ? receiverTagged[1] : phones[0] || null;
  const rawSender = senderTagged ? senderTagged[1] : phones[1] || null;

  return {
    trxId: trxMatch ? trxMatch[1].toUpperCase() : null,
    amount: Number.isFinite(amount) ? amount : null,
    senderNumber: rawSender ? rawSender.trim() : null,
    receiverNumber: rawReceiver ? rawReceiver.trim() : null,
    reference: refMatch ? refMatch[1].trim() : null,
    transactionTime: timeMatch ? timeMatch[0].trim() : null,
    transactionType: normalizeTxType(text),
  };
}

export function parseReceiptTimestampBdt(raw: string | null | undefined): Date | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/\s+/g, ' ');

  const dmy = cleaned.match(
    /(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})[\s,•\-–]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i
  );
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    let year = Number(dmy[3]);
    if (year < 100) year += 2000;
    let hour = Number(dmy[4]);
    const minute = Number(dmy[5]);
    const second = dmy[6] ? Number(dmy[6]) : 0;
    const ampm = dmy[7]?.toUpperCase();
    if (ampm === 'PM' && hour < 12) hour += 12;
    if (ampm === 'AM' && hour === 12) hour = 0;
    const utcMs = Date.UTC(year, month - 1, day, hour - 6, minute, second);
    const dt = new Date(utcMs);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }

  const timeFirst = cleaned.match(
    /(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?[\s,•\-–]+(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/i
  );
  if (timeFirst) {
    let hour = Number(timeFirst[1]);
    const minute = Number(timeFirst[2]);
    const second = timeFirst[3] ? Number(timeFirst[3]) : 0;
    const ampm = timeFirst[4]?.toUpperCase();
    if (ampm === 'PM' && hour < 12) hour += 12;
    if (ampm === 'AM' && hour === 12) hour = 0;
    const day = Number(timeFirst[5]);
    const month = Number(timeFirst[6]);
    let year = Number(timeFirst[7]);
    if (year < 100) year += 2000;
    const utcMs = Date.UTC(year, month - 1, day, hour - 6, minute, second);
    const dt = new Date(utcMs);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }

  return null;
}
