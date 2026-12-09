import crypto from 'node:crypto';
import fs from 'node:fs';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI, Type } from '@google/genai';
import {
  computeDeterministicMatch,
  evaluateListingRisk,
  type CandidateMatchProfile,
  type OpportunityCandidateInput,
  type MatchExplanation,
} from './src/lib/matching.ts';
import {
  CVValidationError,
  MAX_CV_SIZE_BYTES,
  validateCVBuffer,
} from './src/lib/fileValidation.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const firebaseConfigRaw = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8')
) as { projectId?: string };
const FIREBASE_PROJECT_ID = firebaseConfigRaw.projectId || 'gen-lang-client-0135957083';
const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> = {};
let cachedCertsExpiresAt = 0;

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && now < cachedCertsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(GOOGLE_SECURETOKEN_CERTS_URL);
  if (!resp.ok) {
    throw new Error(`CERT_FETCH_FAILED:${resp.status}`);
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSeconds = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  cachedCertsExpiresAt = now + Math.max(60, maxAgeSeconds) * 1000;
  return cachedCerts;
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const padded = segment.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((segment.length + 3) % 4);
    const json = Buffer.from(padded, 'base64').toString('utf8');
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

async function verifyFirebaseBearerToken(req: Request): Promise<
  | { ok: true; uid: string; email: string }
  | { ok: false; status: number; error: string }
> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'AUTH_REQUIRED' };
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { ok: false, status: 401, error: 'INVALID_TOKEN_FORMAT' };
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  }>(payloadB64);

  if (!header || !payload) {
    return { ok: false, status: 401, error: 'INVALID_TOKEN_PAYLOAD' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (
    payload.aud !== FIREBASE_PROJECT_ID ||
    payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}` ||
    typeof payload.sub !== 'string' ||
    payload.sub.length === 0 ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec ||
    typeof payload.iat !== 'number' ||
    payload.iat > nowSec + 300 ||
    payload.email_verified !== true
  ) {
    return { ok: false, status: 401, error: 'INVALID_OR_UNVERIFIED_TOKEN' };
  }

  if (process.env.FIREBASE_AUTH_EMULATOR_HOST && header.alg === 'none') {
    return { ok: true, uid: payload.sub, email: String(payload.email || '') };
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return { ok: false, status: 401, error: 'INVALID_TOKEN_SIGNATURE_ALG' };
  }

  let certs: Record<string, string>;
  try {
    certs = await fetchGooglePublicCerts(false);
    if (!certs[header.kid]) {
      certs = await fetchGooglePublicCerts(true);
    }
  } catch {
    return { ok: false, status: 503, error: 'AUTH_VERIFICATION_UNAVAILABLE' };
  }

  const certPem = certs[header.kid];
  if (!certPem) {
    return { ok: false, status: 401, error: 'UNKNOWN_TOKEN_KEY' };
  }

  const sigPadded = signatureB64.replace(/-/g, '+').replace(/_/g, '/');
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signatureValid = verifier.verify(certPem, Buffer.from(sigPadded, 'base64'));
  if (!signatureValid) {
    return { ok: false, status: 401, error: 'INVALID_TOKEN_SIGNATURE' };
  }

  return { ok: true, uid: payload.sub, email: String(payload.email || '') };
}

export const app = express();
app.use(express.json({ limit: '512kb' }));

// Security headers for iframe-compatible operation
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const geminiApiKey = process.env.GEMINI_API_KEY?.trim() || '';
const ai = geminiApiKey
  ? new GoogleGenAI({
      apiKey: geminiApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'FORSATI DZ API',
    aiMatchingEnabled: Boolean(ai),
  });
});

app.post('/api/match', async (req, res) => {
  try {
    const body = req.body as {
      profile?: CandidateMatchProfile;
      opportunities?: OpportunityCandidateInput[];
      useAI?: boolean;
    };

    if (!body?.profile || !Array.isArray(body?.opportunities)) {
      res.status(400).json({ error: 'Invalid profile or opportunities payload.' });
      return;
    }

    const profile: CandidateMatchProfile = {
      skills: Array.isArray(body.profile.skills) ? body.profile.skills.slice(0, 30).map(String) : [],
      qualifications: String(body.profile.qualifications || '').slice(0, 600),
      experienceYears: Math.max(0, Math.min(60, Number(body.profile.experienceYears || 0))),
      wilayaCode: String(body.profile.wilayaCode || '16').slice(0, 2),
      preferredWilayas: Array.isArray(body.profile.preferredWilayas)
        ? body.profile.preferredWilayas.slice(0, 58).map(String)
        : [],
      preferredTypes: Array.isArray(body.profile.preferredTypes)
        ? body.profile.preferredTypes.slice(0, 4).map(String)
        : [],
      availability: String(body.profile.availability || 'immediate').slice(0, 32),
    };

    const opportunities: OpportunityCandidateInput[] = body.opportunities
      .slice(0, 20)
      .map((item) => ({
        id: String(item.id || '').slice(0, 128),
        kind: (item.kind === 'service' ? 'service' : 'job') as 'job' | 'service',
        title: String(item.title || '').slice(0, 140),
        category: String(item.category || '').slice(0, 60),
        employmentType: item.employmentType ? String(item.employmentType).slice(0, 32) : undefined,
        requiredSkills: Array.isArray(item.requiredSkills)
          ? item.requiredSkills.slice(0, 15).map(String)
          : [],
        qualifications: item.qualifications ? String(item.qualifications).slice(0, 600) : '',
        wilayaCode: String(item.wilayaCode || '16').slice(0, 2),
        description: String(item.description || '').slice(0, 1000),
      }))
      .filter((item) => item.id.length > 0 && item.title.length > 0);

    const deterministicResults: MatchExplanation[] = opportunities.map((opp) =>
      computeDeterministicMatch(profile, opp)
    );

    if (!ai || body.useAI === false || opportunities.length === 0) {
      deterministicResults.sort((a, b) => b.score - a.score);
      res.json({
        mode: 'deterministic',
        matches: deterministicResults,
      });
      return;
    }

    try {
      const prompt = JSON.stringify({
        instruction:
          'Evaluate career and service compatibility in the Algerian labor market. Return truthful scores (0-99) and concise bilingual reasons in Arabic and French based strictly on provided profile and opportunity data. Never invent approvals or new vacancies.',
        profile,
        opportunities: opportunities.map((o, idx) => ({
          id: o.id,
          title: o.title,
          category: o.category,
          employmentType: o.employmentType,
          requiredSkills: o.requiredSkills,
          wilayaCode: o.wilayaCode,
          baselineScore: deterministicResults[idx].score,
        })),
      });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'You are an objective Algerian labor-market matching assistant for FORSATI DZ. Score compatibility strictly from skills, qualifications, experience, wilaya location, and contract type. Do not invent employers or approvals.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                opportunityId: { type: Type.STRING },
                score: { type: Type.INTEGER },
                reasonAr: { type: Type.STRING },
                reasonFr: { type: Type.STRING },
              },
              required: ['opportunityId', 'score', 'reasonAr', 'reasonFr'],
            },
          },
        },
      });

      const rawText = (response.text ?? '[]').trim();
      const parsed = JSON.parse(rawText) as Array<{
        opportunityId: string;
        score: number;
        reasonAr: string;
        reasonFr: string;
      }>;

      const aiMap = new Map(parsed.map((p) => [p.opportunityId, p]));
      const merged: MatchExplanation[] = deterministicResults.map((base) => {
        const enhancement = aiMap.get(base.opportunityId);
        if (!enhancement) return base;
        const clampedScore = Math.max(5, Math.min(99, Math.round(Number(enhancement.score) || base.score)));
        return {
          ...base,
          score: clampedScore,
          reasonsAr: [enhancement.reasonAr, ...base.reasonsAr].slice(0, 3),
          reasonsFr: [enhancement.reasonFr, ...base.reasonsFr].slice(0, 3),
          source: 'ai_enhanced',
        };
      });

      merged.sort((a, b) => b.score - a.score);
      res.json({
        mode: 'ai_enhanced',
        matches: merged,
      });
    } catch {
      deterministicResults.sort((a, b) => b.score - a.score);
      res.json({
        mode: 'deterministic',
        matches: deterministicResults,
      });
    }
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Matching error',
    });
  }
});

async function requireVerifiedFirebaseUser(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authResult = await verifyFirebaseBearerToken(req);
  if (!authResult.ok) {
    res.status(authResult.status).json({ error: authResult.error });
    return;
  }
  next();
}

app.post(
  '/api/cv/validate',
  requireVerifiedFirebaseUser,
  express.raw({ type: 'application/octet-stream', limit: MAX_CV_SIZE_BYTES + 1024 }),
  (req, res) => {

    const rawHeaderName = req.headers['x-cv-filename'];
    const rawHeaderMime = req.headers['x-cv-mimetype'];
    const rawName = typeof rawHeaderName === 'string' ? rawHeaderName : '';
    const mimeType = typeof rawHeaderMime === 'string' ? rawHeaderMime.trim() : '';

    let fileName = '';
    try {
      fileName = decodeURIComponent(rawName);
    } catch {
      res.status(400).json({ error: 'INVALID_FILE_TYPE' });
      return;
    }

    if (!Buffer.isBuffer(req.body)) {
      res.status(400).json({ error: 'EMPTY_FILE' });
      return;
    }

    const bytes = new Uint8Array(req.body.buffer, req.body.byteOffset, req.body.byteLength);
    try {
      const validated = validateCVBuffer({
        name: fileName,
        mimeType,
        bytes,
      });
      const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
      res.json({
        valid: true,
        cleanName: validated.cleanName,
        extension: validated.extension,
        mimeType: validated.mimeType,
        size: validated.size,
        sha256,
      });
    } catch (err) {
      if (err instanceof CVValidationError) {
        res.status(err.code === 'FILE_TOO_LARGE' ? 413 : 400).json({ error: err.code });
        return;
      }
      res.status(400).json({ error: 'INVALID_FILE_SIGNATURE' });
    }
  }
);

app.post('/api/fraud-check', (req, res) => {
  const body = req.body as {
    kind?: 'job' | 'service';
    title?: string;
    description?: string;
    existingTitles?: string[];
    salaryMinDzd?: number;
    salaryMaxDzd?: number;
    priceDzd?: number;
  };
  if (typeof body?.title !== 'string' || typeof body?.description !== 'string') {
    res.status(400).json({ error: 'Invalid input' });
    return;
  }
  const result = evaluateListingRisk(
    body.title.slice(0, 140),
    body.description.slice(0, 4000),
    Array.isArray(body.existingTitles) ? body.existingTitles.slice(0, 50).map(String) : [],
    typeof body.salaryMaxDzd === 'number' && !Number.isNaN(body.salaryMaxDzd) ? body.salaryMaxDzd : undefined,
    {
      kind: body.kind === 'service' ? 'service' : 'job',
      salaryMinDzd:
        typeof body.salaryMinDzd === 'number' && !Number.isNaN(body.salaryMinDzd)
          ? body.salaryMinDzd
          : undefined,
      priceDzd:
        typeof body.priceDzd === 'number' && !Number.isNaN(body.priceDzd) ? body.priceDzd : undefined,
    }
  );
  res.json(result);
});

app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (
    typeof err === 'object' &&
    err !== null &&
    'type' in err &&
    (err as { type?: string }).type === 'entity.too.large'
  ) {
    res.status(413).json({ error: 'FILE_TOO_LARGE' });
    return;
  }
  next(err);
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`FORSATI DZ server listening on http://0.0.0.0:${port}`);
  });
}

if (!process.env.VITEST) {
  startServer();
}
