const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const { pathToFileURL } = require('node:url');

/**
 * Loads `functions/index.js` with mocked `firebase-admin` and `firebase-functions`
 * so we can test `updateUserEmail` and `onEvaluationWrite` behavior in isolation.
 */
function loadFunctionsWithMocks({ users = {}, evaluations = {}, failFirestoreUpdate = false } = {}) {
  const userStore = new Map(Object.entries(users).map(([k, v]) => [k, { ...v }]));
  const evalStore = new Map(Object.entries(evaluations).map(([k, v]) => [k, { ...v }]));
  const authUsers = new Map(
    Object.entries(users).map(([k, v]) => [k, { uid: k, email: v.email || `${k}@example.com` }])
  );
  const authUpdates = [];
  const revokedUids = [];

  class HttpsError extends Error {
    constructor(code, message) {
      super(message);
      this.code = code;
    }
  }

  const makeDocRef = (colName, id) => {
    const store = colName === 'users' ? userStore : evalStore;
    return {
      id,
      async get() {
        const data = store.get(id);
        return {
          id,
          exists: Boolean(data),
          data: () => (data ? { ...data } : undefined),
        };
      },
      async update(patch) {
        if (colName === 'users' && failFirestoreUpdate) {
          throw new Error('Simulated Firestore write failure');
        }
        const existing = store.get(id) || {};
        store.set(id, { ...existing, ...patch });
      },
      async set(data, opts) {
        const existing = opts?.merge ? store.get(id) || {} : {};
        store.set(id, { ...existing, ...data });
      },
    };
  };

  const makeQuery = (colName, filters = []) => {
    const store = colName === 'users' ? userStore : evalStore;
    const runFilter = () => {
      const matched = [];
      for (const [id, data] of store.entries()) {
        const ok = filters.every(([field, op, val]) => {
          if (op === '==') return data[field] === val;
          if (op === 'array-contains') return Array.isArray(data[field]) && data[field].includes(val);
          return false;
        });
        if (ok) matched.push({ id, data: () => ({ ...data }) });
      }
      return matched;
    };

    return {
      where(field, op, val) {
        return makeQuery(colName, [...filters, [field, op, val]]);
      },
      count() {
        return {
          async get() {
            return { data: () => ({ count: runFilter().length }) };
          },
        };
      },
      async get() {
        const docs = runFilter();
        return {
          size: docs.length,
          docs,
          forEach(cb) {
            docs.forEach(cb);
          },
        };
      },
    };
  };

  const mockDb = {
    collection(colName) {
      return {
        doc: (id) => makeDocRef(colName, id),
        where: (field, op, val) => makeQuery(colName, [[field, op, val]]),
        get: () => makeQuery(colName).get(),
      };
    },
    async runTransaction(fn) {
      const tx = {
        get: (target) => target.get(),
        update: (ref, patch) => ref.update(patch),
      };
      return fn(tx);
    },
  };

  const mockAuth = {
    async getUser(uid) {
      const u = authUsers.get(uid);
      if (!u) {
        const err = new Error('User not found');
        err.code = 'auth/user-not-found';
        throw err;
      }
      return { ...u };
    },
    async updateUser(uid, patch) {
      authUpdates.push({ uid, ...patch });
      const u = authUsers.get(uid);
      if (u && patch.email) u.email = patch.email;
    },
    async revokeRefreshTokens(uid) {
      revokedUids.push(uid);
    },
  };

  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'firebase-functions') {
      return { logger: { info() {}, warn() {}, error() {} } };
    }
    if (request === 'firebase-functions/v1') {
      return {
        https: { HttpsError, onCall: (handler) => handler },
        firestore: {
          document: () => ({ onWrite: (handler) => handler }),
        },
      };
    }
    if (request === 'firebase-admin/app') {
      return { initializeApp() {} };
    }
    if (request === 'firebase-admin/firestore') {
      return {
        getFirestore: () => mockDb,
        FieldValue: { serverTimestamp: () => 'SERVER_TIMESTAMP', delete: () => 'DELETE_FIELD' },
      };
    }
    if (request === 'firebase-admin/auth') {
      return { getAuth: () => mockAuth };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  const indexPath = path.resolve(__dirname, '../index.js');
  delete require.cache[indexPath];
  try {
    const fns = require(indexPath);
    return { fns, userStore, authUsers, authUpdates, revokedUids };
  } finally {
    Module._load = originalLoad;
  }
}

test('updateUserEmail allows referee and evaluator to update their own email while preserving UID', async () => {
  const { fns, userStore, authUsers, revokedUids } = loadFunctionsWithMocks({
    users: {
      eval_1: { uid: 'eval_1', role: 'evaluator', status: 'Active', email: 'old-eval@example.com' },
      ref_1: { uid: 'ref_1', role: 'referee', status: 'Active', email: 'old-ref@example.com' },
    },
  });

  const evalRes = await fns.updateUserEmail(
    { uid: 'eval_1', newEmail: 'New-Eval@Example.com ' },
    { auth: { uid: 'eval_1' } }
  );
  assert.equal(evalRes.status, 'success');
  assert.equal(evalRes.email, 'new-eval@example.com');
  assert.equal(authUsers.get('eval_1').email, 'new-eval@example.com');
  assert.equal(userStore.get('eval_1').email, 'new-eval@example.com');
  assert.equal(userStore.get('eval_1').uid, 'eval_1');
  assert.ok(revokedUids.includes('eval_1'));

  const refRes = await fns.updateUserEmail(
    { uid: 'ref_1', newEmail: 'new-ref@example.com' },
    { auth: { uid: 'ref_1' } }
  );
  assert.equal(refRes.status, 'success');
  assert.equal(userStore.get('ref_1').email, 'new-ref@example.com');
});

test('updateUserEmail blocks cross-user updates and disabled callers', async () => {
  const { fns } = loadFunctionsWithMocks({
    users: {
      eval_1: { uid: 'eval_1', role: 'evaluator', status: 'Active', email: 'eval1@example.com' },
      ref_1: { uid: 'ref_1', role: 'referee', status: 'Active', email: 'ref1@example.com' },
      admin_disabled: { uid: 'admin_disabled', role: 'admin', status: 'Disabled', email: 'adm@example.com' },
    },
  });

  await assert.rejects(
    () => fns.updateUserEmail({ uid: 'ref_1', newEmail: 'hack@example.com' }, { auth: { uid: 'eval_1' } }),
    { code: 'permission-denied' }
  );

  await assert.rejects(
    () => fns.updateUserEmail({ uid: 'ref_1', newEmail: 'hack@example.com' }, { auth: { uid: 'admin_disabled' } }),
    { code: 'permission-denied' }
  );
});

test('updateUserEmail rolls back Auth email if Firestore update fails', async () => {
  const { fns, authUsers, authUpdates } = loadFunctionsWithMocks({
    users: {
      ref_1: { uid: 'ref_1', role: 'referee', status: 'Active', email: 'original@example.com' },
    },
    failFirestoreUpdate: true,
  });

  await assert.rejects(
    () => fns.updateUserEmail({ uid: 'ref_1', newEmail: 'updated@example.com' }, { auth: { uid: 'ref_1' } }),
    { code: 'internal' }
  );

  assert.equal(authUsers.get('ref_1').email, 'original@example.com');
  assert.deepEqual(authUpdates, [
    { uid: 'ref_1', email: 'updated@example.com' },
    { uid: 'ref_1', email: 'original@example.com' },
  ]);
});

test('onEvaluationWrite rolls up referee stats for canBeEvaluated evaluators and skips non-evaluatable evaluators', async () => {
  const evalDoc = {
    evaluatorId: 'eval_author',
    refereeIds: ['eval_ref', 'eval_plain'],
    isGroup: true,
    officials: [
      { id: 'eval_ref', name: 'Eval Ref', suggestedTier: 'Tier 300' },
      { id: 'eval_plain', name: 'Plain Eval', suggestedTier: 'Tier 200' },
    ],
    rawScores: {
      official_0: { positioning: 4, gameManagement: 4, rulesKnowledge: 4, mechanics: 4, consistency: 4, demeanor: 4, decisionSpeed: 4, collaboration: 4 },
      official_1: { positioning: 5, gameManagement: 5, rulesKnowledge: 5, mechanics: 5, consistency: 5, demeanor: 5, decisionSpeed: 5, collaboration: 5 },
    },
    totalScore: 72,
    createdAt: { toMillis: () => 1700000000000 },
  };

  const { fns, userStore } = loadFunctionsWithMocks({
    users: {
      eval_author: { uid: 'eval_author', role: 'evaluator', status: 'Active', evaluationsMade: 0 },
      eval_ref: { uid: 'eval_ref', role: 'evaluator', canBeEvaluated: true, status: 'Active', evaluationsMade: 2 },
      eval_plain: { uid: 'eval_plain', role: 'evaluator', canBeEvaluated: false, status: 'Active' },
    },
    evaluations: {
      ev_1: evalDoc,
    },
  });

  await fns.onEvaluationWrite(
    {
      before: { exists: false, data: () => null },
      after: { exists: true, data: () => evalDoc },
    },
    { params: { evaluationId: 'ev_1' } }
  );

  // Author's evaluationsMade updated
  assert.equal(userStore.get('eval_author').evaluationsMade, 1);

  // canBeEvaluated evaluator received referee stats rollup while keeping evaluator role & evaluationsMade
  const evalRef = userStore.get('eval_ref');
  assert.equal(evalRef.role, 'evaluator');
  assert.equal(evalRef.evaluationsMade, 2);
  assert.equal(evalRef.evaluationsCount, 1);
  assert.equal(evalRef.avgScore, 32);
  assert.equal(evalRef.suggestedTier, 'Tier 300');

  // Non-evaluatable evaluator did not receive referee rollup
  const evalPlain = userStore.get('eval_plain');
  assert.equal(evalPlain.evaluationsCount, undefined);
});

test('evaluationUtils extracts individual score for official #2 in a group evaluation', async () => {
  const utilsUrl = pathToFileURL(path.resolve(__dirname, '../../src/lib/evaluationUtils.js')).href;
  const {
    getOfficialIndexForReferee,
    getScoresForReferee,
    getOfficialTotalScore,
    resolveActiveCategories,
  } = await import(utilsUrl);

  const groupEval = {
    isGroup: true,
    refereeIds: ['ref_0', 'eval_1', 'ref_2'],
    officials: [
      { id: 'ref_0', name: 'Official One', suggestedTier: 'Tier 150' },
      { id: 'eval_1', name: 'Official Two', suggestedTier: 'Tier 300' },
      { id: 'ref_2', name: 'Official Three', suggestedTier: 'Tier 100' },
    ],
    rawScores: {
      official_0: { positioning: 5, gameManagement: 5, rulesKnowledge: 5, mechanics: 5, consistency: 4, demeanor: 4, decisionSpeed: 4, collaboration: 4 },
      official_1: { positioning: 4, gameManagement: 4, rulesKnowledge: 4, mechanics: 4, consistency: 4, demeanor: 4, decisionSpeed: 4, collaboration: 4 },
      official_2: { positioning: 5, gameManagement: 5, rulesKnowledge: 5, mechanics: 5, consistency: 5, demeanor: 5, decisionSpeed: 4, collaboration: 4 },
    },
    totalScore: 106,
  };

  const idx = getOfficialIndexForReferee(groupEval, 'eval_1');
  assert.equal(idx, 1);

  const scores = getScoresForReferee(groupEval, 'eval_1');
  const total = getOfficialTotalScore(scores);
  const max = resolveActiveCategories(scores).length * 5;

  assert.equal(total, 32);
  assert.equal(max, 40);
});
