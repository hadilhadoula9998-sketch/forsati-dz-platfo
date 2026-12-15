import fs from 'node:fs';
import path from 'node:path';
import firebase from 'firebase/compat/app';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const PROJECT_ID = 'demo-forsati-dz-rules';

function readRuleFile(relativePath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');
}

async function seedUserDoc(
  db: firebase.firestore.Firestore,
  uid: string,
  displayName: string
): Promise<void> {
  await db.collection('users').doc(uid).set({
    uid,
    displayName,
    capabilities: ['job_seeker', 'employer', 'freelancer', 'craftsperson', 'customer'],
    wilayaCode: '16',
    visibility: 'public',
    accountStatus: 'active',
    isAdultConfirmed: true,
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  });
}

describe('Isolated Two-User Messaging Flow (Firebase Emulator: demo-forsati-dz-rules)', () => {
  let testEnv: RulesTestEnvironment;

  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: readRuleFile('firestore.rules'),
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  afterEach(async () => {
    await testEnv.clearFirestore();
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  it('verifies two-user conversation creation, ordering, unreadBy updates, spoofing rejection, and non-participant isolation', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await seedUserDoc(db, 'msg_user_1', 'Karim Test');
      await seedUserDoc(db, 'msg_user_2', 'Nadia Test');
      await seedUserDoc(db, 'msg_outsider', 'Outsider Test');
    });

    const user1Db = testEnv
      .authenticatedContext('msg_user_1', { email: 'karim.test@example.dz', email_verified: true })
      .firestore();
    const user2Db = testEnv
      .authenticatedContext('msg_user_2', { email: 'nadia.test@example.dz', email_verified: true })
      .firestore();
    const outsiderDb = testEnv
      .authenticatedContext('msg_outsider', { email: 'outsider.test@example.dz', email_verified: true })
      .firestore();

    const convId = 'msg_user_1_msg_user_2_direct';
    const convRef1 = user1Db.collection('conversations').doc(convId);
    const convRef2 = user2Db.collection('conversations').doc(convId);
    const convRefOutsider = outsiderDb.collection('conversations').doc(convId);

    // Reject conversation creation by non-participant or self-conversation
    await assertFails(
      outsiderDb.collection('conversations').doc('spoof_conv_12').set({
        participantIds: ['msg_user_1', 'msg_user_2'],
        participantNames: ['Karim Test', 'Nadia Test'],
        contextType: 'direct',
        lastMessage: '',
        unreadBy: [],
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );
    await assertFails(
      user1Db.collection('conversations').doc('self_conv_1').set({
        participantIds: ['msg_user_1', 'msg_user_1'],
        participantNames: ['Karim Test', 'Karim Test'],
        contextType: 'direct',
        lastMessage: '',
        unreadBy: [],
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );

    // User 1 creates valid conversation with User 2
    await assertSucceeds(
      convRef1.set({
        participantIds: ['msg_user_1', 'msg_user_2'],
        participantNames: ['Karim Test', 'Nadia Test'],
        contextType: 'direct',
        lastMessage: '',
        unreadBy: [],
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );

    // User 1 sends first message and sets unreadBy: ['msg_user_2']
    await assertSucceeds(
      convRef1.collection('messages').doc('msg_1').set({
        senderId: 'msg_user_1',
        senderName: 'Karim Test',
        body: 'Salam Nadia, test message 1.',
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );
    await assertSucceeds(
      convRef1.update({
        lastMessage: 'Salam Nadia, test message 1.',
        unreadBy: ['msg_user_2'],
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );

    // Reject unreadBy entries that are not participants or contain duplicates.
    await assertFails(
      convRef1.update({
        unreadBy: ['msg_outsider'],
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );
    await assertFails(
      convRef1.update({
        unreadBy: ['msg_user_2', 'msg_user_2'],
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );

    // User 2 reads message and marks conversation read (unreadBy -> [])
    const snapForUser2 = await assertSucceeds(
      convRef2.collection('messages').orderBy('createdAt', 'asc').get()
    );
    expect(snapForUser2.docs.map((doc) => doc.id)).toEqual(['msg_1']);
    await assertSucceeds(
      convRef2.update({
        lastMessage: 'Salam Nadia, test message 1.',
        unreadBy: [],
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );

    // Reject spoofed senderId even from a valid participant, and reject participantIds tampering
    await assertFails(
      convRef2.collection('messages').doc('msg_spoof_sender').set({
        senderId: 'msg_user_1',
        senderName: 'Karim Test',
        body: 'Impersonated message',
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );
    await assertFails(
      convRef2.update({
        participantIds: ['msg_user_1', 'msg_outsider'],
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );

    // User 2 sends reply to User 1 and sets unreadBy: ['msg_user_1']
    await assertSucceeds(
      convRef2.collection('messages').doc('msg_2').set({
        senderId: 'msg_user_2',
        senderName: 'Nadia Test',
        body: 'Wa alaykoum salam Karim, reply 2.',
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );
    await assertSucceeds(
      convRef2.update({
        lastMessage: 'Wa alaykoum salam Karim, reply 2.',
        unreadBy: ['msg_user_1'],
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );

    // User 1 reads full thread ordered by createdAt ascending and clears unreadBy
    const snapForUser1 = await assertSucceeds(
      convRef1.collection('messages').orderBy('createdAt', 'asc').get()
    );
    expect(snapForUser1.docs.map((doc) => doc.id)).toEqual(['msg_1', 'msg_2']);
    await assertSucceeds(
      convRef1.update({
        lastMessage: 'Wa alaykoum salam Karim, reply 2.',
        unreadBy: [],
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );
    const updatedConvSnap = await assertSucceeds(convRef1.get());
    expect(updatedConvSnap.data()?.unreadBy).toEqual([]);

    // Outsider cannot read, send, update conversation, or modify existing messages
    await assertFails(convRefOutsider.get());
    await assertFails(convRefOutsider.collection('messages').get());
    await assertFails(
      convRefOutsider.collection('messages').doc('msg_outsider').set({
        senderId: 'msg_outsider',
        senderName: 'Outsider Test',
        body: 'Unauthorized message',
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );
    await assertFails(
      convRefOutsider.update({
        lastMessage: 'Tampered',
        unreadBy: [],
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      })
    );
    await assertFails(
      convRefOutsider.collection('messages').doc('msg_1').update({
        senderName: 'حساب محذوف / Compte supprimé',
      })
    );
  });
});
