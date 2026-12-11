import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRANSLATIONS } from '../data/i18n';
import type { ConversationDoc, MessageDoc, PublicUserDoc } from '../types/marketplace';
import {
  assertConversationParticipant,
  buildConversationId,
  classifyMessagingError,
  getOtherParticipantName,
  normalizeMessagingName,
  resolveSelectedConversation,
  validateMessageBody,
} from './messaging';

interface MockTimestamp {
  _ms: number;
  toMillis: () => number;
  toDate: () => Date;
}

function makeTimestamp(ms: number): MockTimestamp {
  return {
    _ms: ms,
    toMillis: () => ms,
    toDate: () => new Date(ms),
  };
}

interface MockStoreState {
  docs: Map<string, Record<string, unknown>>;
  listeners: Set<() => void>;
  tick: number;
  failMode: {
    getDoc?: Error | null;
    setDocOnPathPrefix?: { prefix: string; error: Error } | null;
    updateDocOnPathPrefix?: { prefix: string; error: Error } | null;
    subscribeConversations?: Error | null;
    subscribeMessages?: Error | null;
  };
}

const mockStore: MockStoreState = {
  docs: new Map(),
  listeners: new Set(),
  tick: 1_760_000_000_000,
  failMode: {},
};

function resetMockStore() {
  mockStore.docs.clear();
  mockStore.listeners.clear();
  mockStore.tick = 1_760_000_000_000;
  mockStore.failMode = {};
}

function nextTimestamp(): MockTimestamp {
  mockStore.tick += 1000;
  return makeTimestamp(mockStore.tick);
}

function resolveTimestamps(value: unknown): unknown {
  if (value && typeof value === 'object' && '__serverTimestamp' in (value as Record<string, unknown>)) {
    return nextTimestamp();
  }
  if (Array.isArray(value)) {
    return value.map(resolveTimestamps);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = resolveTimestamps(v);
    }
    return out;
  }
  return value;
}

interface MockConstraint {
  kind: 'where' | 'orderBy' | 'limit';
  field?: string;
  op?: string;
  val?: unknown;
  dir?: 'asc' | 'desc';
  n?: number;
}

function runMockQuery(queryRef: { path: string; constraints?: MockConstraint[] }) {
  const prefix = `${queryRef.path}/`;
  const matching: Array<{ id: string; data: () => Record<string, unknown> }> = [];
  for (const [docPath, raw] of mockStore.docs.entries()) {
    if (!docPath.startsWith(prefix)) continue;
    const remainder = docPath.slice(prefix.length);
    if (remainder.includes('/')) continue; // direct children only
    let passes = true;
    for (const c of queryRef.constraints || []) {
      if (c.kind === 'where' && c.field) {
        const fieldVal = raw[c.field];
        if (c.op === 'array-contains') {
          if (!Array.isArray(fieldVal) || !fieldVal.includes(c.val)) passes = false;
        } else if (c.op === '==') {
          if (fieldVal !== c.val) passes = false;
        }
      }
    }
    if (passes) {
      matching.push({
        id: remainder,
        data: () => ({ ...raw }),
      });
    }
  }

  for (const c of queryRef.constraints || []) {
    if (c.kind === 'orderBy' && c.field) {
      const field = c.field;
      const dir = c.dir === 'desc' ? -1 : 1;
      matching.sort((a, b) => {
        const av = a.data()[field] as { toMillis?: () => number } | undefined;
        const bv = b.data()[field] as { toMillis?: () => number } | undefined;
        const am = av?.toMillis ? av.toMillis() : 0;
        const bm = bv?.toMillis ? bv.toMillis() : 0;
        return (am - bm) * dir;
      });
    }
  }

  const limitConstraint = (queryRef.constraints || []).find((c) => c.kind === 'limit');
  const docs = limitConstraint?.n ? matching.slice(0, limitConstraint.n) : matching;
  return { docs };
}

vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  doc: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/'), id: segments[segments.length - 1] }),
  query: (coll: { path: string }, ...constraints: MockConstraint[]) => ({ path: coll.path, constraints }),
  where: (field: string, op: string, val: unknown): MockConstraint => ({ kind: 'where', field, op, val }),
  orderBy: (field: string, dir: 'asc' | 'desc' = 'asc'): MockConstraint => ({ kind: 'orderBy', field, dir }),
  limit: (n: number): MockConstraint => ({ kind: 'limit', n }),
  serverTimestamp: () => ({ __serverTimestamp: true }),
  getDoc: async (docRef: { path: string; id: string }) => {
    if (mockStore.failMode.getDoc) throw mockStore.failMode.getDoc;
    const found = mockStore.docs.get(docRef.path);
    return {
      id: docRef.id,
      exists: () => Boolean(found),
      data: () => (found ? { ...found } : undefined),
    };
  },
  setDoc: async (docRef: { path: string }, data: Record<string, unknown>) => {
    const failCfg = mockStore.failMode.setDocOnPathPrefix;
    if (failCfg && docRef.path.startsWith(failCfg.prefix)) {
      throw failCfg.error;
    }
    mockStore.docs.set(docRef.path, resolveTimestamps(data) as Record<string, unknown>);
    for (const notify of mockStore.listeners) notify();
  },
  updateDoc: async (docRef: { path: string }, patch: Record<string, unknown>) => {
    const failCfg = mockStore.failMode.updateDocOnPathPrefix;
    if (failCfg && docRef.path.startsWith(failCfg.prefix)) {
      throw failCfg.error;
    }
    const existing = mockStore.docs.get(docRef.path);
    if (!existing) throw new Error('NOT_FOUND');
    mockStore.docs.set(docRef.path, {
      ...existing,
      ...(resolveTimestamps(patch) as Record<string, unknown>),
    });
    for (const notify of mockStore.listeners) notify();
  },
  onSnapshot: (
    queryRef: { path: string; constraints?: MockConstraint[] },
    onNext: (snap: { docs: Array<{ id: string; data: () => Record<string, unknown> }> }) => void,
    onError?: (err: Error) => void
  ) => {
    const isMessagesSub = queryRef.path.endsWith('/messages');
    const isConvsSub = queryRef.path === 'conversations';
    if (isConvsSub && mockStore.failMode.subscribeConversations) {
      onError?.(mockStore.failMode.subscribeConversations);
      return () => {};
    }
    if (isMessagesSub && mockStore.failMode.subscribeMessages) {
      onError?.(mockStore.failMode.subscribeMessages);
      return () => {};
    }
    const emit = () => {
      onNext(runMockQuery(queryRef));
    };
    mockStore.listeners.add(emit);
    emit();
    return () => {
      mockStore.listeners.delete(emit);
    };
  },
  getDocs: async () => ({ docs: [] }),
  deleteDoc: async () => {},
  startAfter: () => ({}),
  writeBatch: () => ({ delete: () => {}, commit: async () => {} }),
}));

vi.mock('firebase/storage', () => ({
  deleteObject: async () => {},
  getBlob: async () => new Blob(),
  ref: () => ({}),
  uploadBytes: async () => {},
}));

vi.mock('./firebase', () => ({
  auth: {
    currentUser: {
      uid: 'user_karim',
      email: 'karim@example.dz',
      emailVerified: true,
      isAnonymous: false,
      tenantId: null,
      providerData: [],
    },
  },
  db: { __mock: true },
  storage: { __mock: true },
  signOut: async () => {},
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  },
  handleFirestoreError: (error: unknown, operationType: string, pathStr: string | null) => {
    const errText = error instanceof Error ? error.message : String(error);
    throw new Error(JSON.stringify({ error: errText, operationType, path: pathStr }));
  },
}));

const mockedAppContext = {
  lang: 'ar' as 'ar' | 'fr',
  authReady: true,
  user: null as { uid: string; emailVerified: boolean; displayName?: string } | null,
  publicUser: null as PublicUserDoc | null,
  selectedConversationId: null as string | null,
  setSelectedConversationId: () => {},
  setActiveTab: () => {},
};

vi.mock('../context/AppContext', () => ({
  useApp: () => mockedAppContext,
}));

import {
  markConversationRead,
  sendMessage,
  startOrOpenConversation,
  subscribeConversations,
  subscribeMessages,
} from './marketplaceService';
import { MessagesView } from '../components/MessagesView';

function buildEligibleUser(uid: string, displayName: string, accountStatus: 'active' | 'suspended' = 'active'): PublicUserDoc {
  return {
    uid,
    displayName,
    capabilities: ['job_seeker', 'customer'],
    wilayaCode: '16',
    visibility: 'public',
    accountStatus,
    isAdultConfirmed: true,
    createdAt: makeTimestamp(1_760_000_000_000) as unknown as PublicUserDoc['createdAt'],
    updatedAt: makeTimestamp(1_760_000_000_000) as unknown as PublicUserDoc['updatedAt'],
  };
}

describe('FORSATI DZ Messaging System (Isolated Mock Suite)', () => {
  beforeEach(() => {
    resetMockStore();
    vi.restoreAllMocks();
    mockedAppContext.lang = 'ar';
    mockedAppContext.authReady = true;
    mockedAppContext.user = null;
    mockedAppContext.publicUser = null;
    mockedAppContext.selectedConversationId = null;
  });

  afterEach(() => {
    resetMockStore();
  });

  describe('1. Conversation creation, sending, receiving, and read tracking', () => {
    it('creates a deterministic conversation, reuses existing conversation, and blocks self-messaging', async () => {
      await expect(
        startOrOpenConversation({
          currentUid: 'user_karim',
          currentName: 'كريم بن علي',
          otherUid: 'user_karim',
          otherName: 'كريم بن علي',
          contextType: 'direct',
        })
      ).rejects.toThrow('SELF_CONVERSATION');

      await expect(
        startOrOpenConversation({
          currentUid: '',
          currentName: 'كريم',
          otherUid: 'user_nadia',
          otherName: 'نادية',
          contextType: 'job',
        })
      ).rejects.toThrow('INVALID_PARTICIPANTS');

      const convId = await startOrOpenConversation({
        currentUid: 'user_karim',
        currentName: 'كريم بن علي',
        otherUid: 'user_nadia',
        otherName: 'نادية للإلكترونيك',
        contextType: 'job',
        contextId: 'job_react_16',
        contextTitle: 'مهندس واجهات React',
      });

      expect(convId).toBe('user_karim_user_nadia_job');

      const stored = mockStore.docs.get(`conversations/${convId}`);
      expect(stored).toBeDefined();
      expect(stored?.participantIds).toEqual(['user_karim', 'user_nadia']);
      expect(stored?.participantNames).toEqual(['كريم بن علي', 'نادية للإلكترونيك']);
      expect(stored?.lastMessage).toBe('');
      expect(stored?.unreadBy).toEqual([]);

      // Re-opening returns the exact same conversation without overwriting it
      mockStore.docs.set(`conversations/${convId}`, {
        ...stored!,
        lastMessage: 'رسالة سابقة محفوظة',
      });
      const reopenedId = await startOrOpenConversation({
        currentUid: 'user_nadia',
        currentName: 'نادية للإلكترونيك',
        otherUid: 'user_karim',
        otherName: 'كريم بن علي',
        contextType: 'job',
        contextId: 'job_react_16',
        contextTitle: 'مهندس واجهات React',
      });
      expect(reopenedId).toBe(convId);
      expect(mockStore.docs.get(`conversations/${convId}`)?.lastMessage).toBe('رسالة سابقة محفوظة');
    });

    it('sends messages, updates conversation summary/unreadBy, notifies recipient, receives via subscription, and marks read', async () => {
      const convId = await startOrOpenConversation({
        currentUid: 'user_karim',
        currentName: 'كريم بن علي',
        otherUid: 'user_nadia',
        otherName: 'شركة الأطلس',
        contextType: 'job',
        contextId: 'job_16',
        contextTitle: 'مطور ويب كامل',
      });

      const karimConvsSnapshots: ConversationDoc[][] = [];
      const nadiaConvsSnapshots: ConversationDoc[][] = [];
      const messageSnapshots: MessageDoc[][] = [];

      const unsubKarimConvs = subscribeConversations('user_karim', (items) => {
        karimConvsSnapshots.push(items);
      });
      const unsubNadiaConvs = subscribeConversations('user_nadia', (items) => {
        nadiaConvsSnapshots.push(items);
      });

      const initialConv: ConversationDoc = {
        id: convId,
        ...(mockStore.docs.get(`conversations/${convId}`) as Omit<ConversationDoc, 'id'>),
      };

      const unsubMsgs = subscribeMessages(
        convId,
        (items) => messageSnapshots.push(items),
        undefined,
        'user_nadia',
        initialConv.participantIds
      );

      // Sending with single-char display name normalizes safely to satisfy Firestore rule (length >= 2)
      await sendMessage({
        conversation: initialConv,
        senderId: 'user_karim',
        senderName: 'ك',
        body: '  السلام عليكم، هل ما زالت الوظيفة متاحة؟  ',
      });

      const latestMessages = messageSnapshots[messageSnapshots.length - 1];
      expect(latestMessages).toHaveLength(1);
      expect(latestMessages[0].senderId).toBe('user_karim');
      expect(latestMessages[0].senderName).toBe('مستخدم');
      expect(latestMessages[0].body).toBe('السلام عليكم، هل ما زالت الوظيفة متاحة؟');

      const latestNadiaConvs = nadiaConvsSnapshots[nadiaConvsSnapshots.length - 1];
      expect(latestNadiaConvs).toHaveLength(1);
      expect(latestNadiaConvs[0].lastMessage).toBe('السلام عليكم، هل ما زالت الوظيفة متاحة؟');
      expect(latestNadiaConvs[0].unreadBy).toEqual(['user_nadia']);

      // Notification created for recipient
      const notifEntries = Array.from(mockStore.docs.entries()).filter(([k]) => k.startsWith('notifications/'));
      expect(notifEntries).toHaveLength(1);
      expect(notifEntries[0][1].recipientId).toBe('user_nadia');
      expect(notifEntries[0][1].type).toBe('message');

      // Recipient opens & marks read -> unreadBy cleared
      await markConversationRead(latestNadiaConvs[0], 'user_nadia');
      const afterRead = nadiaConvsSnapshots[nadiaConvsSnapshots.length - 1][0];
      expect(afterRead.unreadBy).toEqual([]);

      // Recipient replies
      await sendMessage({
        conversation: afterRead,
        senderId: 'user_nadia',
        senderName: 'شركة الأطلس',
        body: 'وعليكم السلام، نعم ما زلنا نستقبل الطلبات.',
      });

      const threadAfterReply = messageSnapshots[messageSnapshots.length - 1];
      expect(threadAfterReply.map((m) => [m.senderId, m.body])).toEqual([
        ['user_karim', 'السلام عليكم، هل ما زالت الوظيفة متاحة؟'],
        ['user_nadia', 'وعليكم السلام، نعم ما زلنا نستقبل الطلبات.'],
      ]);
      expect(threadAfterReply[0].createdAt.toMillis()).toBeLessThan(
        threadAfterReply[1].createdAt.toMillis()
      );
      const karimLatestConv = karimConvsSnapshots[karimConvsSnapshots.length - 1][0];
      expect(karimLatestConv.unreadBy).toEqual(['user_karim']);

      // First user marks reply as read -> unreadBy returns to []
      await markConversationRead(karimLatestConv, 'user_karim');
      expect(karimConvsSnapshots[karimConvsSnapshots.length - 1][0].unreadBy).toEqual([]);

      unsubKarimConvs();
      unsubNadiaConvs();
      unsubMsgs();
    });

    it('keeps sent message delivered if secondary notification creation fails transiently', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const convId = await startOrOpenConversation({
        currentUid: 'user_karim',
        currentName: 'كريم',
        otherUid: 'user_nadia',
        otherName: 'نادية',
        contextType: 'direct',
      });
      const conv = {
        id: convId,
        ...(mockStore.docs.get(`conversations/${convId}`) as Omit<ConversationDoc, 'id'>),
      };

      mockStore.failMode.setDocOnPathPrefix = {
        prefix: 'notifications/',
        error: new Error('unavailable: temporary notification failure'),
      };

      await expect(
        sendMessage({
          conversation: conv,
          senderId: 'user_karim',
          senderName: 'كريم بن علي',
          body: 'رسالة مهمة يجب أن تصل',
        })
      ).resolves.toBeUndefined();

      const savedMessages = Array.from(mockStore.docs.keys()).filter((k) =>
        k.startsWith(`conversations/${convId}/messages/`)
      );
      expect(savedMessages).toHaveLength(1);
      expect(mockStore.docs.get(`conversations/${convId}`)?.lastMessage).toBe('رسالة مهمة يجب أن تصل');
    });
  });

  describe('2. Access control & Firestore rules enforcement', () => {
    it('prevents non-participants from sending, subscribing/reading, or marking read in another conversation', async () => {
      const convId = await startOrOpenConversation({
        currentUid: 'user_karim',
        currentName: 'كريم',
        otherUid: 'user_nadia',
        otherName: 'نادية',
        contextType: 'service',
        contextId: 'svc_1',
        contextTitle: 'تركيب كهرباء منزلية',
      });
      const conv: ConversationDoc = {
        id: convId,
        ...(mockStore.docs.get(`conversations/${convId}`) as Omit<ConversationDoc, 'id'>),
      };

      await sendMessage({
        conversation: conv,
        senderId: 'user_karim',
        senderName: 'كريم',
        body: 'رسالة خاصة بين الطرفين',
      });

      const docCountBefore = mockStore.docs.size;

      // Outsider send is blocked before hitting Firestore
      await expect(
        sendMessage({
          conversation: conv,
          senderId: 'user_outsider',
          senderName: 'مستخدم متطفل',
          body: 'محاولة إرسال غير مصرح بها',
        })
      ).rejects.toThrow('UNAUTHORIZED_CONVERSATION_ACCESS');
      expect(mockStore.docs.size).toBe(docCountBefore);

      // Outsider subscribeMessages is blocked before opening listener
      let receivedByOutsider: MessageDoc[] = [];
      const outsiderErrors: Error[] = [];
      const unsubOutsider = subscribeMessages(
        convId,
        (items) => {
          receivedByOutsider = items;
        },
        (err) => {
          outsiderErrors.push(err);
        },
        'user_outsider',
        conv.participantIds
      );
      expect(receivedByOutsider).toEqual([]);
      expect(outsiderErrors[0]?.message).toBe('UNAUTHORIZED_CONVERSATION_ACCESS');
      unsubOutsider();

      // Outsider cannot see conversation via subscribeConversations
      let outsiderConversations: ConversationDoc[] = [];
      const unsubOutsiderConvs = subscribeConversations('user_outsider', (items) => {
        outsiderConversations = items;
      });
      expect(outsiderConversations).toEqual([]);
      unsubOutsiderConvs();

      // Outsider markConversationRead is a no-op
      const updatedConv = {
        ...conv,
        unreadBy: ['user_nadia'],
      };
      await markConversationRead(updatedConv, 'user_outsider');
      expect(mockStore.docs.get(`conversations/${convId}`)?.unreadBy).toEqual(['user_nadia']);
    });

    it('verifies firestore.rules strictly restricts conversations and messages to participants (read-only audit)', () => {
      const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
      const convSection = rules.slice(rules.indexOf('match /conversations/{conversationId}'), rules.indexOf('// 11. Notifications'));

      expect(convSection).toContain('request.auth.uid in existing().participantIds');
      expect(convSection).toContain('request.auth.uid in incoming().participantIds');
      expect(convSection).toContain('incoming().participantIds == existing().participantIds');
      expect(convSection).toContain('match /messages/{messageId}');
      expect(convSection).toContain(
        'request.auth.uid in get(/databases/$(database)/documents/conversations/$(conversationId)).data.participantIds'
      );
      expect(convSection).toContain('incoming().senderId == request.auth.uid');
      expect(convSection).toContain('isValidMessage(incoming())');
    });
  });

  describe('3. Conversation list UI, empty states, and user gates (MessagesView)', () => {
    it('renders sign-in gate when unauthenticated and eligibility gate when unverified', () => {
      mockedAppContext.user = null;
      const guestHtml = renderToStaticMarkup(React.createElement(MessagesView));
      expect(guestHtml).toContain(TRANSLATIONS.ar.empty.signInRequired);

      mockedAppContext.user = { uid: 'u1', emailVerified: false };
      mockedAppContext.publicUser = null;
      const unverifiedHtml = renderToStaticMarkup(React.createElement(MessagesView));
      expect(unverifiedHtml).toContain('تأكيد البريد الإلكتروني والأهلية القانونية');
    });

    it('renders empty conversations state cleanly in Arabic and French', () => {
      mockedAppContext.user = { uid: 'user_karim', emailVerified: true };
      mockedAppContext.publicUser = buildEligibleUser('user_karim', 'كريم');

      mockedAppContext.lang = 'ar';
      const arEmptyHtml = renderToStaticMarkup(React.createElement(MessagesView));
      expect(arEmptyHtml).toContain(`${TRANSLATIONS.ar.nav.messages} (0)`);
      expect(arEmptyHtml).toContain(TRANSLATIONS.ar.empty.noMessages);

      mockedAppContext.lang = 'fr';
      const frEmptyHtml = renderToStaticMarkup(React.createElement(MessagesView));
      expect(frEmptyHtml).toContain(`${TRANSLATIONS.fr.nav.messages} (0)`);
      expect(frEmptyHtml).toContain(TRANSLATIONS.fr.empty.noMessages);
    });

    it('renders conversation list, unread badge, active message thread, and suspended block notice', () => {
      mockedAppContext.user = { uid: 'user_karim', emailVerified: true };
      mockedAppContext.publicUser = buildEligibleUser('user_karim', 'كريم');
      mockedAppContext.selectedConversationId = 'conv_1';

      const ts = makeTimestamp(1_760_000_000_000) as unknown as ConversationDoc['createdAt'];
      const convs: ConversationDoc[] = [
        {
          id: 'conv_1',
          participantIds: ['user_karim', 'user_nadia'],
          participantNames: ['كريم', 'نادية للإلكترونيك'],
          contextType: 'job',
          contextId: 'job_1',
          contextTitle: 'مهندس React',
          lastMessage: 'مرحباً، متى موعد المقابلة؟',
          unreadBy: ['user_karim'],
          createdAt: ts,
          updatedAt: ts,
        },
        {
          id: 'conv_2',
          participantIds: ['user_karim', 'user_sami'],
          participantNames: ['كريم', 'سامي سباكة'],
          contextType: 'service',
          contextId: 'svc_1',
          contextTitle: 'إصلاح تسرب مياه',
          lastMessage: 'تم الاتفاق على الموعد.',
          unreadBy: [],
          createdAt: ts,
          updatedAt: ts,
        },
      ];
      const msgs: MessageDoc[] = [
        {
          id: 'm1',
          senderId: 'user_nadia',
          senderName: 'نادية للإلكترونيك',
          body: 'مرحباً، متى موعد المقابلة؟',
          createdAt: ts,
        },
        {
          id: 'm2',
          senderId: 'user_karim',
          senderName: 'كريم',
          body: 'أنا متاح غداً صباحاً.',
          createdAt: ts,
        },
      ];

      const activeHtml = renderToStaticMarkup(
        React.createElement(MessagesView, {
          initialConversations: convs,
          initialMessages: msgs,
        })
      );
      expect(activeHtml).toContain('الرسائل (2)');
      expect(activeHtml).toContain('نادية للإلكترونيك');
      expect(activeHtml).toContain('سامي سباكة');
      expect(activeHtml).toContain('جديد');
      expect(activeHtml).toContain('مهندس React');
      expect(activeHtml).toContain('مرحباً، متى موعد المقابلة؟');
      expect(activeHtml).toContain('أنا متاح غداً صباحاً.');

      // Suspended user view disables compose & shows warning
      mockedAppContext.publicUser = buildEligibleUser('user_karim', 'كريم', 'suspended');
      const suspendedHtml = renderToStaticMarkup(
        React.createElement(MessagesView, {
          initialConversations: convs,
          initialMessages: msgs,
        })
      );
      expect(suspendedHtml).toContain('حسابك موقوف مؤقتاً — المراسلة معطلة.');
    });
  });

  describe('4. Network, subscription, and send error handling', () => {
    it('classifies permission, network, validation, and raw JSON Firestore errors clearly in Arabic and French', () => {
      const permErr = classifyMessagingError(
        new Error(JSON.stringify({ error: 'permission-denied: Missing or insufficient permissions.' })),
        'ar'
      );
      expect(permErr.kind).toBe('permission');
      expect(permErr.message).toContain('ليست لديك صلاحية الوصول');

      const netErrAr = classifyMessagingError(new Error('unavailable: Failed to fetch / client is offline'), 'ar');
      expect(netErrAr.kind).toBe('network');
      expect(netErrAr.message).toContain('تعذّر الاتصال بالخادم');

      const netErrFr = classifyMessagingError(new Error('network timeout'), 'fr');
      expect(netErrFr.kind).toBe('network');
      expect(netErrFr.message).toContain('Connexion au serveur impossible');

      const emptyErr = classifyMessagingError(new Error('EMPTY_MESSAGE'), 'ar');
      expect(emptyErr.kind).toBe('validation');
    });

    it('surfaces snapshot network errors via onError instead of crashing and recovers when connection returns', async () => {
      const convId = await startOrOpenConversation({
        currentUid: 'user_karim',
        currentName: 'كريم',
        otherUid: 'user_nadia',
        otherName: 'نادية',
        contextType: 'direct',
      });
      const conv: ConversationDoc = {
        id: convId,
        ...(mockStore.docs.get(`conversations/${convId}`) as Omit<ConversationDoc, 'id'>),
      };

      // Subscription network failure calls onError cleanly
      mockStore.failMode.subscribeConversations = new Error('unavailable: client is offline');
      const capturedSubErrors: Error[] = [];
      const unsubErr = subscribeConversations(
        'user_karim',
        () => {},
        (err) => {
          capturedSubErrors.push(err);
        }
      );
      expect(capturedSubErrors[0]?.message).toContain('offline');
      unsubErr();

      // Send failure does not corrupt conversation or store
      vi.spyOn(console, 'error').mockImplementation(() => {});
      mockStore.failMode.setDocOnPathPrefix = {
        prefix: `conversations/${convId}/messages/`,
        error: new Error('network error: failed to reach Firestore'),
      };
      await expect(
        sendMessage({
          conversation: conv,
          senderId: 'user_karim',
          senderName: 'كريم',
          body: 'رسالة أثناء انقطاع الشبكة',
        })
      ).rejects.toThrow();

      const savedMessagesAfterFail = Array.from(mockStore.docs.keys()).filter((k) =>
        k.startsWith(`conversations/${convId}/messages/`)
      );
      expect(savedMessagesAfterFail).toHaveLength(0);

      // Network recovers -> retry succeeds
      mockStore.failMode.setDocOnPathPrefix = null;
      await expect(
        sendMessage({
          conversation: conv,
          senderId: 'user_karim',
          senderName: 'كريم',
          body: 'رسالة بعد عودة الشبكة',
        })
      ).resolves.toBeUndefined();

      const savedMessagesAfterRetry = Array.from(mockStore.docs.keys()).filter((k) =>
        k.startsWith(`conversations/${convId}/messages/`)
      );
      expect(savedMessagesAfterRetry).toHaveLength(1);

      // Message thread subscription error calls onError and succeeds on retry
      mockStore.failMode.subscribeMessages = new Error('network timeout');
      const threadSubErrors: Error[] = [];
      const unsubThreadFail = subscribeMessages(
        convId,
        () => {},
        (err) => {
          threadSubErrors.push(err);
        },
        'user_karim',
        conv.participantIds
      );
      expect(threadSubErrors[0]?.message).toContain('timeout');
      unsubThreadFail();

      mockStore.failMode.subscribeMessages = null;
      let recoveredMessages: MessageDoc[] = [];
      const unsubThreadRecover = subscribeMessages(
        convId,
        (items) => {
          recoveredMessages = items;
        },
        undefined,
        'user_karim',
        conv.participantIds
      );
      expect(recoveredMessages).toHaveLength(1);
      expect(recoveredMessages[0].body).toBe('رسالة بعد عودة الشبكة');
      unsubThreadRecover();
    });

    it('renders loading indicator, conversation/message network alerts, and send error alert in MessagesView', () => {
      mockedAppContext.user = { uid: 'user_karim', emailVerified: true };
      mockedAppContext.publicUser = buildEligibleUser('user_karim', 'كريم');

      const loadingHtml = renderToStaticMarkup(
        React.createElement(MessagesView, {
          initialLoadingConversations: true,
        })
      );
      expect(loadingHtml).toContain('جاري تحميل المحادثات...');

      const convErrHtml = renderToStaticMarkup(
        React.createElement(MessagesView, {
          initialConversationsError: 'تعذّر الاتصال بالخادم حالياً. تحقق من اتصال الإنترنت وحاول مجدداً.',
        })
      );
      expect(convErrHtml).toContain('role="alert"');
      expect(convErrHtml).toContain('إعادة المحاولة');

      const ts = makeTimestamp(1_760_000_000_000) as unknown as ConversationDoc['createdAt'];
      const sampleConv: ConversationDoc = {
        id: 'conv_err',
        participantIds: ['user_karim', 'user_nadia'],
        participantNames: ['كريم', 'نادية'],
        contextType: 'direct',
        lastMessage: '',
        unreadBy: [],
        createdAt: ts,
        updatedAt: ts,
      };
      const sendErrHtml = renderToStaticMarkup(
        React.createElement(MessagesView, {
          initialConversations: [sampleConv],
          initialSendError: 'تعذّر الاتصال بالخادم حالياً. تحقق من اتصال الإنترنت وحاول مجدداً.',
        })
      );
      expect(sendErrHtml).toContain('role="alert"');
      expect(sendErrHtml).toContain('تعذّر الاتصال بالخادم حالياً');
    });

    it('verifies helper edge cases (empty body, participant assertion, selection resolution, display name normalization)', () => {
      expect(() => validateMessageBody('   \n\t  ')).toThrow('EMPTY_MESSAGE');
      expect(validateMessageBody(' مرحباً ').length).toBe(6);
      expect(normalizeMessagingName('أ', 'مستخدم')).toBe('مستخدم');
      expect(normalizeMessagingName(' أمين ', 'مستخدم')).toBe('أمين');
      expect(buildConversationId('u_b', 'u_a', 'direct')).toBe('u_a_u_b_direct');
      expect(() => assertConversationParticipant({ id: 'c1', participantIds: ['u_a', 'u_b'] }, 'u_c')).toThrow(
        'UNAUTHORIZED_CONVERSATION_ACCESS'
      );

      const ts = makeTimestamp(1_760_000_000_000) as unknown as ConversationDoc['createdAt'];
      const convA: ConversationDoc = {
        id: 'c_a',
        participantIds: ['u1', 'u2'],
        participantNames: ['أحمد', 'سارة'],
        contextType: 'direct',
        lastMessage: '',
        unreadBy: [],
        createdAt: ts,
        updatedAt: ts,
      };
      const convB: ConversationDoc = { ...convA, id: 'c_b' };
      expect(resolveSelectedConversation([convA, convB], 'missing_id')?.id).toBe('c_a');
      expect(resolveSelectedConversation([convA, convB], 'c_b')?.id).toBe('c_b');
      expect(getOtherParticipantName(convA, 'u1')).toBe('سارة');
      expect(getOtherParticipantName(convA, 'u2')).toBe('أحمد');
    });
  });
});
