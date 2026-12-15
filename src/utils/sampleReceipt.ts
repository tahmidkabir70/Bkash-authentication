export type SampleScenario = 'valid_payment' | 'wrong_trx_or_mismatch' | 'suspicious_tampered';

function formatCurrentBdtTimestamp(minutesAgo = 4): string {
  const dt = new Date(Date.now() - minutesAgo * 60 * 1000);
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Dhaka',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).formatToParts(dt);
    const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
    const dayPeriod = get('dayPeriod').toUpperCase() || 'AM';
    return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')} ${dayPeriod}`;
  } catch {
    const bdt = new Date(dt.getTime() + 6 * 60 * 60 * 1000);
    const dd = String(bdt.getUTCDate()).padStart(2, '0');
    const mm = String(bdt.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = bdt.getUTCFullYear();
    let h = bdt.getUTCHours();
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    const min = String(bdt.getUTCMinutes()).padStart(2, '0');
    return `${dd}/${mm}/${yyyy} ${String(h).padStart(2, '0')}:${min} ${ampm}`;
  }
}

export function generateSampleReceiptDataUrl(params: {
  scenario: SampleScenario;
  rashedBkashNumber: string;
  orderRef: string;
  amount: number;
  senderNumber?: string;
  trxId?: string;
}): string {
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 1120;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#F5F6F8';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#E2136E';
  ctx.fillRect(0, 0, canvas.width, 196);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 32px "Plus Jakarta Sans", Arial, sans-serif';
  ctx.fillText('Send Money Successful', 48, 86);

  ctx.font = '500 21px "DM Sans", Arial, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fillText('bKash Transaction Receipt', 48, 126);

  ctx.beginPath();
  ctx.arc(636, 98, 34, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.2)';
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(621, 98);
  ctx.lineTo(632, 110);
  ctx.lineTo(653, 86);
  ctx.stroke();

  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.roundRect(36, 160, 648, 860, 20);
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.stroke();

  const isTampered = params.scenario === 'suspicious_tampered';
  const isMismatch = params.scenario === 'wrong_trx_or_mismatch';

  const trxId = isTampered
    ? 'FAKE99'
    : isMismatch
      ? 'ZZ11MISMATCH'
      : (params.trxId || 'BL84K9X2QM');

  const receiptAmt = isTampered ? 9999 : isMismatch ? params.amount + 50 : params.amount;
  const amountStr = receiptAmt.toFixed(2);
  const chargeStr = '0.00';
  const totalStr = isTampered ? '5,900.00' : receiptAmt.toFixed(2);
  const receiverNum = params.rashedBkashNumber || '01700000000';
  const senderNum = params.senderNumber || '01911004422';
  const timestamp = formatCurrentBdtTimestamp(4);
  const ref = isMismatch ? 'RA-2026-WRONG9' : params.orderRef;

  ctx.fillStyle = '#64748B';
  ctx.font = '600 20px "DM Sans", Arial, sans-serif';
  ctx.fillText('Receiver (Rashed Academy)', 72, 224);

  ctx.fillStyle = '#0F172A';
  ctx.font = '700 30px "Plus Jakarta Sans", Arial, sans-serif';
  ctx.fillText('Rashed Sir', 72, 266);

  ctx.fillStyle = '#334155';
  ctx.font = '500 24px "JetBrains Mono", monospace';
  ctx.fillText(receiverNum, 72, 304);

  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(72, 344);
  ctx.lineTo(648, 344);
  ctx.stroke();

  ctx.fillStyle = '#64748B';
  ctx.font = '600 20px "DM Sans", Arial, sans-serif';
  ctx.fillText('Total Amount', 72, 396);

  if (isTampered) {
    ctx.fillStyle = '#E2136E';
    ctx.fillRect(68, 416, 260, 56);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 42px "Times New Roman", serif';
    ctx.fillText(`Tk ${totalStr}`, 80, 458);
  } else {
    ctx.fillStyle = '#E2136E';
    ctx.font = '800 46px "Plus Jakarta Sans", Arial, sans-serif';
    ctx.fillText(`Tk ${totalStr}`, 72, 454);
  }

  const rows: Array<[string, string, boolean?]> = [
    ['Transaction Type', 'Send Money'],
    ['Amount', `Tk ${amountStr}`],
    ['Charge', `Tk ${chargeStr}`],
    ['Total', `Tk ${totalStr}`],
    ['Sender Account', senderNum],
    ['Time', timestamp],
    ['Transaction ID (TrxID)', trxId, true],
    ['Reference', ref],
  ];

  let y = 524;
  rows.forEach(([label, value, highlight]) => {
    ctx.strokeStyle = '#F1F5F9';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(72, y - 34);
    ctx.lineTo(648, y - 34);
    ctx.stroke();

    ctx.fillStyle = '#64748B';
    ctx.font = '500 21px "DM Sans", Arial, sans-serif';
    ctx.fillText(label, 72, y);

    ctx.fillStyle = highlight ? '#E2136E' : '#0F172A';
    ctx.font = highlight
      ? '700 24px "JetBrains Mono", monospace'
      : '600 22px "JetBrains Mono", monospace';
    const textWidth = ctx.measureText(value).width;
    ctx.fillText(value, 648 - textWidth, y);
    y += 60;
  });

  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 18px "DM Sans", Arial, sans-serif';
  ctx.fillText('bKash Limited · Bangladesh Mobile Financial Services', 72, 990);

  return canvas.toDataURL('image/png');
}

export function generateSampleDocumentDataUrl(): string {
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 720;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.strokeRect(32, 32, canvas.width - 64, canvas.height - 64);

  ctx.fillStyle = '#0F172A';
  ctx.font = '700 32px "Plus Jakarta Sans", Arial, sans-serif';
  ctx.fillText('Physics Chapter 4: Work, Power and Energy', 64, 102);

  ctx.fillStyle = '#475569';
  ctx.font = '500 20px "DM Sans", Arial, sans-serif';
  ctx.fillText('Rashed Academy Revision Notes · Formula & Key Definitions', 64, 142);

  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(64, 170);
  ctx.lineTo(896, 170);
  ctx.stroke();

  const lines = [
    '1. Work (W): Work is done when a force moves an object through a displacement.',
    '   Formula: W = F * s * cos(theta)   |   SI Unit: Joule (J)',
    '',
    '2. Kinetic Energy (Ek): The energy possessed by a body due to its motion.',
    '   Formula: Ek = (1/2) * m * v^2',
    '   Example: If m = 4 kg and v = 5 m/s, then Ek = 0.5 * 4 * 25 = 50 Joules.',
    '',
    '3. Potential Energy (Ep): Stored energy due to height above ground.',
    '   Formula: Ep = m * g * h   (where g = 9.8 m/s^2)',
  ];

  ctx.fillStyle = '#1E293B';
  ctx.font = '400 22px "DM Sans", Arial, sans-serif';
  let y = 224;
  lines.forEach((line) => {
    if (line) ctx.fillText(line, 64, y);
    y += 36;
  });

  ctx.fillStyle = '#64748B';
  ctx.font = '500 18px "JetBrains Mono", monospace';
  ctx.fillText('Ref: SSC-PHY-CH04 · Page 12 of 24', 64, 650);

  return canvas.toDataURL('image/png');
}
