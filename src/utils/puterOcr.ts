export interface PuterOcrClientResult {
  attempted: boolean;
  status: 'success' | 'unavailable' | 'error' | 'skipped';
  rawText: string;
  error: string | null;
  durationMs: number;
}

interface PuterGlobal {
  auth?: {
    isSignedIn?: () => boolean;
  };
  ai?: {
    img2txt?: (image: Blob | File | string, testMode?: boolean) => Promise<string>;
  };
}

function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  const mimeMatch = parts[0].match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const binary = atob(parts[1] || '');
  const array = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    array[i] = binary.charCodeAt(i);
  }
  return new Blob([array], { type: mime });
}

/**
 * OCR Stage 3 (Puter.js `puter.ai.img2txt()`) — Tertiary Fallback ONLY.
 * Billing & Privacy Rule:
 * - Never forces students to sign in to Puter or pay for OCR.
 * - Never silently consumes a student's quota without them already being signed into Puter.
 * - If Puter is unavailable or unauthenticated, returns `status: 'unavailable'` so backend
 *   routes the order cleanly to Admin Manual Review.
 */
export async function tryPuterOcrFallback(
  imageDataUrl: string
): Promise<PuterOcrClientResult> {
  const started = Date.now();
  const puter = (window as unknown as { puter?: PuterGlobal }).puter;

  if (!puter || !puter.ai || typeof puter.ai.img2txt !== 'function') {
    return {
      attempted: true,
      status: 'unavailable',
      rawText: '',
      error: 'Puter.js SDK not loaded or puter.ai.img2txt() unavailable.',
      durationMs: Date.now() - started,
    };
  }

  // Strictly avoid triggering login/payment popups for students
  let signedIn = false;
  try {
    signedIn = typeof puter.auth?.isSignedIn === 'function' ? Boolean(puter.auth.isSignedIn()) : false;
  } catch {
    signedIn = false;
  }

  if (!signedIn) {
    return {
      attempted: true,
      status: 'unavailable',
      rawText: '',
      error:
        'Puter.js uses User-Pays billing; student is not signed in (auth not forced per policy). Routed safely to Manual Review.',
      durationMs: Date.now() - started,
    };
  }

  try {
    const blob = dataUrlToBlob(imageDataUrl);
    const timeoutPromise = new Promise<never>((_resolve, reject) =>
      setTimeout(() => reject(new Error('Puter.js img2txt timeout after 10000ms')), 10000)
    );
    const extracted = await Promise.race([puter.ai.img2txt(blob), timeoutPromise]);
    const cleanText = typeof extracted === 'string' ? extracted.trim() : '';

    if (!cleanText) {
      return {
        attempted: true,
        status: 'error',
        rawText: '',
        error: 'Puter.js returned empty text.',
        durationMs: Date.now() - started,
      };
    }

    return {
      attempted: true,
      status: 'success',
      rawText: cleanText,
      error: null,
      durationMs: Date.now() - started,
    };
  } catch (err) {
    return {
      attempted: true,
      status: 'error',
      rawText: '',
      error: err instanceof Error ? err.message : 'Puter.js OCR failed',
      durationMs: Date.now() - started,
    };
  }
}
