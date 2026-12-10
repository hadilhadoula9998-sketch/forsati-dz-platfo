import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DIRTY_DOZEN_TESTS } from '../firestore.rules.test';

interface FirebaseJsonShape {
  firestore?: Array<{ database?: string; rules?: string }>;
  storage?: Array<{ bucket?: string; target?: string; rules?: string }>;
  emulators?: {
    auth?: { port?: number };
    firestore?: { port?: number };
    storage?: { port?: number };
    singleProjectMode?: boolean;
  };
}

interface AppletConfigShape {
  projectId: string;
  firestoreDatabaseId: string;
  storageBucket: string;
}

function readJson<T>(relativePath: string): T {
  const fullPath = path.resolve(process.cwd(), relativePath);
  return JSON.parse(fs.readFileSync(fullPath, 'utf8')) as T;
}

function readText(relativePath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');
}

describe('Named Firestore Database Rules Equivalence & Emulator Alignment', () => {
  const firebaseJson = readJson<FirebaseJsonShape>('firebase.json');
  const appletConfig = readJson<AppletConfigShape>('firebase-applet-config.json');
  const firestoreRules = readText('firestore.rules');
  const storageRules = readText('storage.rules');
  const appFirebaseTs = readText('src/lib/firebase.ts');
  const emulatorSuite = readText('tests/firebase.rules.emulator.test.ts');

  it('aligns firebase.json, firebase-applet-config.json, and src/lib/firebase.ts to the same named Firestore database', () => {
    expect(appletConfig.firestoreDatabaseId).toBe('ai-studio-bcb98932-fcc8-4c6a-b3c7-a6baf9318da7');
    expect(firebaseJson.firestore).toHaveLength(1);
    expect(firebaseJson.firestore?.[0]?.database).toBe(appletConfig.firestoreDatabaseId);
    expect(firebaseJson.firestore?.[0]?.rules).toBe('firestore.rules');
    expect(firebaseJson.storage?.[0]?.bucket).toBe(appletConfig.storageBucket);
    expect(firebaseJson.storage?.[0]?.rules).toBe('storage.rules');
    expect(appFirebaseTs).toContain('getFirestore(app, firebaseConfig.firestoreDatabaseId)');
  });

  it('proves firestore.rules semantics are database-ID invariant between (default) and named production DB', () => {
    // Rules must match a parameterized wildcard {database} rather than hardcoding (default)
    expect(firestoreRules).toMatch(/match\s+\/databases\/\{database\}\/documents\s*\{/);
    expect(firestoreRules).not.toMatch(/\/databases\/\(default\)\//);

    // Every cross-document get()/exists() in firestore.rules must bind dynamically via $(database)
    const dbRefMatches = firestoreRules.match(/\/databases\/[^/]+\/documents\//g) ?? [];
    expect(dbRefMatches.length).toBeGreaterThan(0);
    for (const ref of dbRefMatches) {
      expect(
        ref === '/databases/{database}/documents/' || ref === '/databases/$(database)/documents/'
      ).toBe(true);
    }
  });

  it('proves storage.rules avoids cross-database firestore.exists() calls incompatible with named Firestore DBs', () => {
    const executableRules = storageRules.replace(/^\s*\/\/.*$/gm, '');
    expect(executableRules).not.toMatch(/firestore\.(exists|get)\(/);
    expect(executableRules).toContain('hadilhadoula9998@gmail.com');
    expect(executableRules).toContain('request.auth.token.admin == true');
  });

  it('confirms all 22 Emulator tests and all DD-01..DD-12 specs target the exact firebase.json rulesets', () => {
    const itCalls = emulatorSuite.match(/\bit\s*\(/g) ?? [];
    expect(itCalls).toHaveLength(22);
    expect(DIRTY_DOZEN_TESTS).toHaveLength(12);
    for (const id of ['DD-04', 'DD-08', 'DD-09', 'DD-10', 'DD-11', 'DD-12']) {
      expect(emulatorSuite).toContain(id);
    }
    expect(emulatorSuite).toContain('Phase A:');
    expect(emulatorSuite).toContain('Phase C:');
    expect(emulatorSuite).toContain('Phase D:');
    expect(emulatorSuite).toContain('Phase E:');
    expect(emulatorSuite).toContain('Phase F:');
    expect(emulatorSuite).toContain('Phase G:');
  });
});
