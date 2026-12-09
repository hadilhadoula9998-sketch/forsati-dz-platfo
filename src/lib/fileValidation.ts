export const MAX_CV_SIZE_BYTES = 5 * 1024 * 1024;

export const ALLOWED_CV_MIME_TYPES = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
} as const;

export type CVFileExtension = keyof typeof ALLOWED_CV_MIME_TYPES;

export type CVValidationErrorCode =
  | 'EMPTY_FILE'
  | 'FILE_TOO_LARGE'
  | 'INVALID_FILE_TYPE'
  | 'INVALID_FILE_SIGNATURE';

export class CVValidationError extends Error {
  public readonly code: CVValidationErrorCode;

  constructor(code: CVValidationErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.code = code;
    this.name = 'CVValidationError';
  }
}

export interface ValidatedCVInfo {
  cleanName: string;
  extension: CVFileExtension;
  mimeType: string;
  size: number;
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const DOC_OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]; // OLE2 compound document
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]; // PK..

function startsWithBytes(bytes: Uint8Array, signature: number[]): boolean {
  if (bytes.length < signature.length) return false;
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[i] !== signature[i]) return false;
  }
  return true;
}

function containsAsciiMarker(bytes: Uint8Array, marker: string): boolean {
  const limit = Math.min(bytes.length, 65536);
  const decoder = new TextDecoder('latin1');
  const head = decoder.decode(bytes.subarray(0, limit));
  if (head.includes(marker)) return true;
  if (bytes.length > limit) {
    const tailStart = Math.max(0, bytes.length - 65536);
    const tail = decoder.decode(bytes.subarray(tailStart));
    return tail.includes(marker);
  }
  return false;
}

export function sanitizeCvFileName(originalName: string, expectedExt: CVFileExtension): string {
  const baseWithoutDirs = originalName.split(/[/\\]/).pop() || `cv.${expectedExt}`;
  const withoutExt = baseWithoutDirs.replace(/\.[^.]+$/, '');
  const cleanBase = withoutExt
    .replace(/\.{2,}/g, '.')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/^[._]+|[._]+$/g, '') || 'cv';
  const maxBaseLen = 100 - expectedExt.length - 1;
  return `${cleanBase.slice(0, maxBaseLen)}.${expectedExt}`;
}

export function detectCVFormatFromBytes(bytes: Uint8Array): CVFileExtension | null {
  if (bytes.length === 0) return null;

  // PDF signature: allow optional UTF-8 BOM or leading whitespace within first 16 bytes
  let pdfOffset = 0;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    pdfOffset = 3;
  }
  while (pdfOffset < 16 && pdfOffset < bytes.length && (bytes[pdfOffset] === 0x20 || bytes[pdfOffset] === 0x0a || bytes[pdfOffset] === 0x0d || bytes[pdfOffset] === 0x09)) {
    pdfOffset += 1;
  }
  if (startsWithBytes(bytes.subarray(pdfOffset), PDF_MAGIC)) {
    return 'pdf';
  }

  // Legacy Word (.doc) OLE2 Compound File Binary Format
  if (startsWithBytes(bytes, DOC_OLE2_MAGIC)) {
    return 'doc';
  }

  // Modern Word (.docx) OOXML ZIP archive: must be PK\x03\x04 AND contain OOXML/Word markers
  if (
    startsWithBytes(bytes, ZIP_MAGIC) &&
    (containsAsciiMarker(bytes, '[Content_Types].xml') || containsAsciiMarker(bytes, 'word/'))
  ) {
    return 'docx';
  }

  return null;
}

export function extractAllowedExtension(fileName: string): CVFileExtension | null {
  const match = fileName.trim().toLowerCase().match(/\.([a-z0-9]+)$/);
  if (!match) return null;
  const ext = match[1];
  if (ext === 'pdf' || ext === 'doc' || ext === 'docx') {
    return ext;
  }
  return null;
}

export function validateCVBuffer(input: {
  name: string;
  mimeType: string;
  bytes: Uint8Array;
}): ValidatedCVInfo {
  const { name, mimeType, bytes } = input;

  if (bytes.length === 0) {
    throw new CVValidationError('EMPTY_FILE');
  }
  if (bytes.length > MAX_CV_SIZE_BYTES) {
    throw new CVValidationError('FILE_TOO_LARGE');
  }

  const ext = extractAllowedExtension(name);
  if (!ext) {
    throw new CVValidationError('INVALID_FILE_TYPE');
  }

  const expectedMime = ALLOWED_CV_MIME_TYPES[ext];
  if (mimeType !== expectedMime) {
    throw new CVValidationError('INVALID_FILE_TYPE');
  }

  const detected = detectCVFormatFromBytes(bytes);
  if (detected !== ext) {
    throw new CVValidationError('INVALID_FILE_SIGNATURE');
  }

  return {
    cleanName: sanitizeCvFileName(name, ext),
    extension: ext,
    mimeType: expectedMime,
    size: bytes.length,
  };
}

export async function validateCVFile(file: File): Promise<ValidatedCVInfo> {
  if (file.size === 0) {
    throw new CVValidationError('EMPTY_FILE');
  }
  if (file.size > MAX_CV_SIZE_BYTES) {
    throw new CVValidationError('FILE_TOO_LARGE');
  }

  const ext = extractAllowedExtension(file.name);
  if (!ext || file.type !== ALLOWED_CV_MIME_TYPES[ext]) {
    throw new CVValidationError('INVALID_FILE_TYPE');
  }

  const buffer = await file.arrayBuffer();
  return validateCVBuffer({
    name: file.name,
    mimeType: file.type,
    bytes: new Uint8Array(buffer),
  });
}
