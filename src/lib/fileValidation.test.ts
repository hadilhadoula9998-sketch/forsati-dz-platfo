import { describe, expect, it } from 'vitest';
import {
  ALLOWED_CV_MIME_TYPES,
  CVValidationError,
  MAX_CV_SIZE_BYTES,
  detectCVFormatFromBytes,
  sanitizeCvFileName,
  validateCVBuffer,
} from './fileValidation';

function makePdfBytes(extraLength = 32): Uint8Array {
  const header = new TextEncoder().encode('%PDF-1.7\n%FORSATI-DZ\n');
  const out = new Uint8Array(header.length + extraLength);
  out.set(header, 0);
  return out;
}

function makeDocBytes(extraLength = 32): Uint8Array {
  const header = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const out = new Uint8Array(header.length + extraLength);
  out.set(header, 0);
  return out;
}

function makeDocxBytes(): Uint8Array {
  const zipHeader = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]);
  const marker = new TextEncoder().encode('[Content_Types].xmlword/document.xml');
  const out = new Uint8Array(zipHeader.length + marker.length);
  out.set(zipHeader, 0);
  out.set(marker, zipHeader.length);
  return out;
}

describe('CV file content & magic-byte validation', () => {
  it('accepts valid PDF, DOC, and DOCX files with matching signatures and MIME types', () => {
    const pdf = validateCVBuffer({
      name: 'Ahmed_CV.PDF',
      mimeType: ALLOWED_CV_MIME_TYPES.pdf,
      bytes: makePdfBytes(),
    });
    expect(pdf.extension).toBe('pdf');
    expect(pdf.cleanName).toBe('Ahmed_CV.pdf');

    const doc = validateCVBuffer({
      name: 'cv_2026.doc',
      mimeType: ALLOWED_CV_MIME_TYPES.doc,
      bytes: makeDocBytes(),
    });
    expect(doc.extension).toBe('doc');

    const docx = validateCVBuffer({
      name: 'Mon CV (Alger).docx',
      mimeType: ALLOWED_CV_MIME_TYPES.docx,
      bytes: makeDocxBytes(),
    });
    expect(docx.extension).toBe('docx');
    expect(docx.cleanName).toBe('Mon_CV__Alger.docx');
  });

  it('rejects empty files', () => {
    expect(() =>
      validateCVBuffer({
        name: 'empty.pdf',
        mimeType: ALLOWED_CV_MIME_TYPES.pdf,
        bytes: new Uint8Array(0),
      })
    ).toThrowError(CVValidationError);

    try {
      validateCVBuffer({
        name: 'empty.pdf',
        mimeType: ALLOWED_CV_MIME_TYPES.pdf,
        bytes: new Uint8Array(0),
      });
    } catch (err) {
      expect((err as CVValidationError).code).toBe('EMPTY_FILE');
    }
  });

  it('rejects files exceeding 5 MB limit', () => {
    const oversized = new Uint8Array(MAX_CV_SIZE_BYTES + 1);
    oversized.set(makePdfBytes(0), 0);

    try {
      validateCVBuffer({
        name: 'huge.pdf',
        mimeType: ALLOWED_CV_MIME_TYPES.pdf,
        bytes: oversized,
      });
      expect.fail('Expected FILE_TOO_LARGE');
    } catch (err) {
      expect(err).toBeInstanceOf(CVValidationError);
      expect((err as CVValidationError).code).toBe('FILE_TOO_LARGE');
    }
  });

  it('rejects disallowed extensions and MIME types', () => {
    try {
      validateCVBuffer({
        name: 'script.html',
        mimeType: 'text/html',
        bytes: new TextEncoder().encode('<script>alert(1)</script>'),
      });
      expect.fail('Expected INVALID_FILE_TYPE');
    } catch (err) {
      expect((err as CVValidationError).code).toBe('INVALID_FILE_TYPE');
    }
  });

  it('rejects spoofed MIME + extension when file magic bytes do not match PDF/DOC/DOCX', () => {
    const htmlPayload = new TextEncoder().encode('<!DOCTYPE html><html><body>fake pdf</body></html>');
    try {
      validateCVBuffer({
        name: 'malware.pdf',
        mimeType: ALLOWED_CV_MIME_TYPES.pdf,
        bytes: htmlPayload,
      });
      expect.fail('Expected INVALID_FILE_SIGNATURE');
    } catch (err) {
      expect((err as CVValidationError).code).toBe('INVALID_FILE_SIGNATURE');
    }

    // Generic ZIP without OOXML markers disguised as .docx
    const plainZip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x01, 0x02, 0x03, 0x04]);
    expect(detectCVFormatFromBytes(plainZip)).toBeNull();
    try {
      validateCVBuffer({
        name: 'archive.docx',
        mimeType: ALLOWED_CV_MIME_TYPES.docx,
        bytes: plainZip,
      });
      expect.fail('Expected INVALID_FILE_SIGNATURE');
    } catch (err) {
      expect((err as CVValidationError).code).toBe('INVALID_FILE_SIGNATURE');
    }

    // DOC bytes disguised as PDF
    try {
      validateCVBuffer({
        name: 'renamed.pdf',
        mimeType: ALLOWED_CV_MIME_TYPES.pdf,
        bytes: makeDocBytes(),
      });
      expect.fail('Expected INVALID_FILE_SIGNATURE');
    } catch (err) {
      expect((err as CVValidationError).code).toBe('INVALID_FILE_SIGNATURE');
    }
  });

  it('sanitizes traversal segments and unsafe characters in filenames', () => {
    expect(sanitizeCvFileName('../../etc/passwd/..my cv?.pdf', 'pdf')).toBe('my_cv.pdf');
    expect(sanitizeCvFileName('....pdf', 'pdf')).toBe('cv.pdf');
  });
});
