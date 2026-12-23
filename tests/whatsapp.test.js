'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../lib/app');

const TEST_VERIFY_TOKEN = 'test_verify_token_123';
const TEST_APP_SECRET = 'test_app_secret_456';
const OMRAN_PHONE_ID = '111000111';
const NILE_PHONE_ID = '222000222';
const UNMAPPED_PHONE_ID = '999888777';

const OMRAN_USER = 'admin';
const OMRAN_PASS = 'omran_test_pass';
const NILE_USER = 'nile_admin';
const NILE_PASS = 'nile_test_pass';
const PLATFORM_USER = 'superadmin';
const PLATFORM_PASS = 'platform_test_pass';

function signPayload(rawBody, secret = TEST_APP_SECRET) {
  const hmac = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return `sha256=${hmac}`;
}

function makeTextWebhook({
  phoneNumberId = OMRAN_PHONE_ID,
  from = '201000000001',
  profileName = 'عميل تجريبي',
  messageId = `wamid.${crypto.randomUUID()}`,
  text = 'مرحبا',
  timestamp = String(Math.floor(Date.now() / 1000)),
  type = 'text'
}) {
  const message = {
    from,
    id: messageId,
    timestamp: String(timestamp),
    type
  };
  if (type === 'text') {
    message.text = { body: text };
  }
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'WABA_123',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '201555000000',
                phone_number_id: phoneNumberId
              },
              contacts: [
                {
                  profile: { name: profileName },
                  wa_id: from
                }
              ],
              messages: [message]
            }
          }
        ]
      }
    ]
  };
}

function makeStatusWebhook(phoneNumberId = OMRAN_PHONE_ID) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'WABA_123',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '201555000000',
                phone_number_id: phoneNumberId
              },
              statuses: [
                {
                  id: 'wamid.status.1',
                  status: 'delivered',
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  recipient_id: '201000000001'
                }
              ]
            }
          }
        ]
      }
    ]
  };
}

async function withTestApp(fn, extraOpts = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omran-mt-test-'));
  const sentMessages = [];
  const logs = [];

  if (typeof extraOpts.seedTmpDir === 'function') {
    extraOpts.seedTmpDir(tmpDir);
  }

  const app = createApp({
    dataDir: tmpDir,
    staffUser: OMRAN_USER,
    staffPass: OMRAN_PASS,
    nileStaffUser: NILE_USER,
    nileStaffPass: NILE_PASS,
    platformAdminUser: PLATFORM_USER,
    platformAdminPass: PLATFORM_PASS,
    omranPhoneNumberId: OMRAN_PHONE_ID,
    nilePhoneNumberId: NILE_PHONE_ID,
    whatsappVerifyToken: TEST_VERIFY_TOKEN,
    whatsappAppSecret: TEST_APP_SECRET,
    whatsappAccessToken: '',
    whatsappDryRun: false,
    sendWhatsAppMessage: async (msg) => {
      sentMessages.push(msg);
      return { ok: true, messageId: `mock_${sentMessages.length}` };
    },
    logger: {
      log: (m) => logs.push(String(m)),
      error: (m) => logs.push(`ERROR: ${String(m)}`)
    }
  });

  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  await new Promise((resolve) => app.webhookOnlyServer.listen(0, '127.0.0.1', resolve));

  const mainAddr = app.server.address();
  const webhookAddr = app.webhookOnlyServer.address();
  const baseUrl = `http://127.0.0.1:${mainAddr.port}`;
  const webhookOnlyUrl = `http://127.0.0.1:${webhookAddr.port}`;

  async function postSignedWebhook(payload, { url = baseUrl, secret = TEST_APP_SECRET, signature } = {}) {
    const rawBody = JSON.stringify(payload);
    const headers = { 'Content-Type': 'application/json' };
    if (signature !== null) {
      headers['X-Hub-Signature-256'] = signature ?? signPayload(rawBody, secret);
    }
    return fetch(`${url}/webhooks/whatsapp`, {
      method: 'POST',
      headers,
      body: rawBody
    });
  }

  async function loginAs(username, password) {
    const res = await fetch(`${baseUrl}/api/staff/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    assert.equal(res.status, 200, `Login failed for ${username}`);
    const cookie = res.headers.get('set-cookie').split(';')[0];
    const body = await res.json();
    return { cookie, user: body };
  }

  try {
    await fn({ app, baseUrl, webhookOnlyUrl, sentMessages, logs, postSignedWebhook, loginAs });
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
    await new Promise((resolve) => app.webhookOnlyServer.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

test('GET /webhooks/whatsapp verifies challenge token and rejects invalid tokens', async () => {
  await withTestApp(async ({ baseUrl }) => {
    const okRes = await fetch(
      `${baseUrl}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${TEST_VERIFY_TOKEN}&hub.challenge=987654`
    );
    assert.equal(okRes.status, 200);
    assert.equal(await okRes.text(), '987654');

    const badRes = await fetch(
      `${baseUrl}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=987654`
    );
    assert.equal(badRes.status, 403);
  });
});

test('POST /webhooks/whatsapp rejects missing or invalid HMAC signature', async () => {
  await withTestApp(async ({ sentMessages, postSignedWebhook }) => {
    const payload = makeTextWebhook({ text: 'فين روابي زايد؟' });

    const missingSig = await postSignedWebhook(payload, { signature: null });
    assert.equal(missingSig.status, 401);

    const wrongSig = await postSignedWebhook(payload, { secret: 'wrong_secret' });
    assert.equal(wrongSig.status, 401);

    assert.equal(sentMessages.length, 0);
  });
});

test('Unmapped WhatsApp phone_number_id is ignored and logged without customer PII', async () => {
  await withTestApp(async ({ app, sentMessages, logs, postSignedWebhook }) => {
    const secretCustomerPhone = '201999888777';
    const secretCustomerName = 'اسم عميل سري';
    const secretMessageText = 'رسالة خاصة لا يجب أن تظهر في اللوج';

    const res = await postSignedWebhook(
      makeTextWebhook({
        phoneNumberId: UNMAPPED_PHONE_ID,
        from: secretCustomerPhone,
        profileName: secretCustomerName,
        text: secretMessageText
      })
    );
    assert.equal(res.status, 200);
    assert.equal(sentMessages.length, 0);
    assert.equal(app.readLeads().length, 0);
    assert.equal(app.db.listConversations().length, 0);

    const joinedLogs = logs.join('\n');
    assert.match(joinedLogs, /unmapped_business_number/);
    assert.doesNotMatch(joinedLogs, new RegExp(secretCustomerPhone));
    assert.doesNotMatch(joinedLogs, new RegExp(secretCustomerName));
    assert.doesNotMatch(joinedLogs, new RegExp(secretMessageText));
  });
});

test('Same customer asking two companies gets isolated data, replies, and context per business number', async () => {
  await withTestApp(async ({ sentMessages, postSignedWebhook }) => {
    const sameCustomer = '201055556666';

    // Same question "معايا ٥ مليون" sent to both companies -> different projects & brands!
    // Wait: Omran has Verda (4.8M -> 10%) & Rawabi (8.7M -> 15%).
    // Nile has Nile View (5.5M -> 5%) & Lagoon (6.2M -> 20%).
    await postSignedWebhook(
      makeTextWebhook({ phoneNumberId: OMRAN_PHONE_ID, from: sameCustomer, text: 'معايا ٥ مليون' })
    );
    await postSignedWebhook(
      makeTextWebhook({ phoneNumberId: NILE_PHONE_ID, from: sameCustomer, text: 'معايا ٥ مليون' })
    );

    assert.equal(sentMessages.length, 2);
    // Omran reply came from Omran's number & mentions Verda (4.8M)
    assert.equal(sentMessages[0].companyId, 'omran');
    assert.equal(sentMessages[0].phoneNumberId, OMRAN_PHONE_ID);
    assert.match(sentMessages[0].text, /ڤيردا ريزيدنس/);
    assert.doesNotMatch(sentMessages[0].text, /نيل ڤيو/);

    // Nile reply came from Nile's number & mentions Nile View (5.5M, higher than 5M)
    assert.equal(sentMessages[1].companyId, 'nile');
    assert.equal(sentMessages[1].phoneNumberId, NILE_PHONE_ID);
    assert.match(sentMessages[1].text, /نيل ڤيو أكتوبر/);
    assert.doesNotMatch(sentMessages[1].text, /ڤيردا/);

    // Follow-up: customer asks Rawabi on Omran (15%), then Lagoon on Nile (20%), then "والمقدم كام؟" to BOTH!
    await postSignedWebhook(
      makeTextWebhook({ phoneNumberId: OMRAN_PHONE_ID, from: sameCustomer, text: 'فين روابي زايد؟' })
    );
    await postSignedWebhook(
      makeTextWebhook({ phoneNumberId: NILE_PHONE_ID, from: sameCustomer, text: 'فين لاڨون الساحل؟' })
    );
    await postSignedWebhook(
      makeTextWebhook({ phoneNumberId: OMRAN_PHONE_ID, from: sameCustomer, text: 'والمقدم كام؟' })
    );
    await postSignedWebhook(
      makeTextWebhook({ phoneNumberId: NILE_PHONE_ID, from: sameCustomer, text: 'والمقدم كام؟' })
    );

    assert.equal(sentMessages[4].phoneNumberId, OMRAN_PHONE_ID);
    assert.match(sentMessages[4].text, /روابي زايد/);
    assert.match(sentMessages[4].text, /١٥٪/);
    assert.doesNotMatch(sentMessages[4].text, /٢٠٪/);

    assert.equal(sentMessages[5].phoneNumberId, NILE_PHONE_ID);
    assert.match(sentMessages[5].text, /لاڨون الساحل/);
    assert.match(sentMessages[5].text, /٢٠٪/);
    assert.doesNotMatch(sentMessages[5].text, /١٥٪/);
  });
});

test('Deduplication prevents duplicate replies and duplicate leads for retried message IDs', async () => {
  await withTestApp(async ({ app, sentMessages, postSignedWebhook }) => {
    const dupId = 'wamid.duplicate.001';
    const payload = makeTextWebhook({
      phoneNumberId: OMRAN_PHONE_ID,
      from: '201022222222',
      messageId: dupId,
      text: 'فين روابي زايد؟'
    });

    await postSignedWebhook(payload);
    await postSignedWebhook(payload);
    assert.equal(sentMessages.length, 1);

    await postSignedWebhook(
      makeTextWebhook({
        phoneNumberId: OMRAN_PHONE_ID,
        from: '201022222222',
        messageId: 'wamid.view.001',
        text: 'عايز أحجز معاينة'
      })
    );
    assert.equal(app.readLeads('omran').length, 0);

    const consentPayload = makeTextWebhook({
      phoneNumberId: OMRAN_PHONE_ID,
      from: '201022222222',
      messageId: 'wamid.consent.001',
      text: 'موافق',
      profileName: 'منى سعيد'
    });
    await postSignedWebhook(consentPayload);
    await postSignedWebhook(consentPayload);

    const leads = app.readLeads('omran');
    assert.equal(leads.length, 1);
    assert.equal(leads[0].companyId, 'omran');
    assert.equal(leads[0].source, 'whatsapp');
    assert.equal(leads[0].projectName, 'روابي زايد');
    assert.equal(leads[0].phone, '+201022222222');
    assert.equal(leads[0].consent, true);
    assert.equal(sentMessages.length, 3);
  });
});

test('Strict server-side tenant isolation on leads, conversations, projects, and admin APIs', async () => {
  await withTestApp(async ({ baseUrl, postSignedWebhook, loginAs }) => {
    // Create a WhatsApp lead & conversation under Omran
    await postSignedWebhook(
      makeTextWebhook({ phoneNumberId: OMRAN_PHONE_ID, from: '201077770001', text: 'روابي زايد' })
    );
    await postSignedWebhook(
      makeTextWebhook({ phoneNumberId: OMRAN_PHONE_ID, from: '201077770001', text: 'عايز أحجز معاينة' })
    );
    await postSignedWebhook(
      makeTextWebhook({ phoneNumberId: OMRAN_PHONE_ID, from: '201077770001', text: 'موافق', profileName: 'عميل عمران' })
    );

    const omran = await loginAs(OMRAN_USER, OMRAN_PASS);
    const nile = await loginAs(NILE_USER, NILE_PASS);

    // Omran staff sees its lead
    const omranLeadsRes = await fetch(`${baseUrl}/api/leads`, { headers: { Cookie: omran.cookie } });
    const omranLeads = (await omranLeadsRes.json()).leads;
    assert.equal(omranLeads.length, 1);
    assert.equal(omranLeads[0].companyId, 'omran');
    const omranLeadId = omranLeads[0].id;

    // Nile staff sees ZERO leads, even when trying ?companyId=omran directly!
    const nileLeadsRes = await fetch(`${baseUrl}/api/leads?companyId=omran`, {
      headers: { Cookie: nile.cookie }
    });
    assert.equal(nileLeadsRes.status, 200);
    assert.equal((await nileLeadsRes.json()).leads.length, 0);

    // Nile staff CANNOT PATCH or DELETE Omran's lead directly by ID
    const patchAttempt = await fetch(`${baseUrl}/api/leads/${omranLeadId}`, {
      method: 'PATCH',
      headers: { Cookie: nile.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'contacted' })
    });
    assert.equal(patchAttempt.status, 404);

    const deleteAttempt = await fetch(`${baseUrl}/api/leads/${omranLeadId}`, {
      method: 'DELETE',
      headers: { Cookie: nile.cookie }
    });
    assert.equal(deleteAttempt.status, 404);

    // Nile staff CANNOT read Omran's conversations even with ?companyId=omran
    const nileConvRes = await fetch(`${baseUrl}/api/conversations?companyId=omran`, {
      headers: { Cookie: nile.cookie }
    });
    assert.equal((await nileConvRes.json()).conversations.length, 0);

    // Omran staff sees its conversation
    const omranConvRes = await fetch(`${baseUrl}/api/conversations`, {
      headers: { Cookie: omran.cookie }
    });
    assert.equal((await omranConvRes.json()).conversations.length, 1);

    // Nile staff CANNOT read or modify Omran's projects even with direct ID/query
    const nileProjRes = await fetch(`${baseUrl}/api/projects?companyId=omran`, {
      headers: { Cookie: nile.cookie }
    });
    const nileProjects = (await nileProjRes.json()).projects;
    assert.ok(nileProjects.every((p) => p.companyId === 'nile'));

    const editOmranProj = await fetch(`${baseUrl}/api/projects/rawabi`, {
      method: 'PATCH',
      headers: { Cookie: nile.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ startingPriceMillion: 1, companyId: 'omran' })
    });
    assert.equal(editOmranProj.status, 404);

    const delOmranProj = await fetch(`${baseUrl}/api/projects/rawabi?companyId=omran`, {
      method: 'DELETE',
      headers: { Cookie: nile.cookie }
    });
    assert.equal(delOmranProj.status, 404);

    // Company staff CANNOT access platform admin endpoints
    const adminAttempt = await fetch(`${baseUrl}/api/admin/companies`, {
      headers: { Cookie: nile.cookie }
    });
    assert.equal(adminAttempt.status, 403);
  });
});

test('Legacy leads.json migrates safely to omran company account', async () => {
  await withTestApp(
    async ({ app, loginAs, baseUrl }) => {
      const omranLeads = app.readLeads('omran');
      assert.equal(omranLeads.length, 1);
      assert.equal(omranLeads[0].id, 'legacy-lead-1');
      assert.equal(omranLeads[0].companyId, 'omran');
      assert.equal(omranLeads[0].name, 'عميل قديم');

      const nile = await loginAs(NILE_USER, NILE_PASS);
      const nileRes = await fetch(`${baseUrl}/api/leads`, { headers: { Cookie: nile.cookie } });
      assert.equal((await nileRes.json()).leads.length, 0);
    },
    {
      seedTmpDir: (tmpDir) => {
        fs.writeFileSync(
          path.join(tmpDir, 'leads.json'),
          JSON.stringify([
            {
              id: 'legacy-lead-1',
              createdAt: '2026-12-20T10:00:00.000Z',
              status: 'new',
              source: 'web',
              name: 'عميل قديم',
              phone: '01012345678',
              consent: true,
              projectId: 'verda',
              projectName: 'ڤيردا ريزيدنس',
              lastQuestion: 'السعر كام؟',
              summary: 'طلب سابق قبل التحويل لمنصة متعددة الشركات'
            }
          ]),
          'utf8'
        );
      }
    }
  );
});

test('Company-specific chat URLs, cross-company isolation, and platform admin onboarding work', async () => {
  await withTestApp(async ({ baseUrl, loginAs }) => {
    // Existing Omran `/` and `/c/omran` and `/c/nile` all return 200; unknown returns 404
    assert.equal((await fetch(`${baseUrl}/`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/c/omran`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/c/nile`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/c/does-not-exist`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/privacy`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/admin`)).status, 200);

    // Server resolves Nile data from slug and ignores cross-company lastProjectId
    const nileChatRes = await fetch(`${baseUrl}/api/c/nile/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'والمقدم كام؟',
        lastProjectId: 'rawabi', // belongs to Omran, MUST be ignored for Nile!
        sessionId: 'web_sess_1'
      })
    });
    assert.equal(nileChatRes.status, 200);
    const nileChatData = await nileChatRes.json();
    assert.doesNotMatch(nileChatData.reply, /روابي زايد/);
    assert.match(nileChatData.reply, /نيل ڤيو أكتوبر/);
    assert.match(nileChatData.reply, /لاڨون الساحل/);

    // Lead posted to /api/c/nile/leads always belongs to Nile even if body passes companyId: 'omran'
    const leadRes = await fetch(`${baseUrl}/api/c/nile/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        companyId: 'omran',
        name: 'سارة محمد',
        phone: '01099998888',
        consent: true,
        projectId: 'nile-view',
        lastQuestion: 'المقدم كام؟',
        summary: 'استفسار من موقع النيل'
      })
    });
    assert.equal(leadRes.status, 201);
    assert.equal((await leadRes.json()).companyId, 'nile');

    // Platform admin can create a 3rd company, reject duplicate phone_number_id, add project & staff
    const superAdmin = await loginAs(PLATFORM_USER, PLATFORM_PASS);

    const dupPhoneRes = await fetch(`${baseUrl}/api/admin/companies`, {
      method: 'POST',
      headers: { Cookie: superAdmin.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'مدار العقارية',
        slug: 'madar',
        whatsappPhoneNumberId: OMRAN_PHONE_ID
      })
    });
    assert.equal(dupPhoneRes.status, 400);

    const createCoRes = await fetch(`${baseUrl}/api/admin/companies`, {
      method: 'POST',
      headers: { Cookie: superAdmin.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'مدار للتطوير العقاري',
        slug: 'madar',
        shortName: 'مدار',
        whatsappPhoneNumberId: '333000333'
      })
    });
    assert.equal(createCoRes.status, 201);
    assert.equal((await fetch(`${baseUrl}/c/madar`)).status, 200);
  });
});

test('Declining follow-up, status webhooks, stale retries, silent events, and webhook-only port', async () => {
  await withTestApp(async ({ app, webhookOnlyUrl, sentMessages, postSignedWebhook }) => {
    await postSignedWebhook(makeStatusWebhook());
    assert.equal(sentMessages.length, 0);

    const tenMinutesAgo = Math.floor(Date.now() / 1000) - 600;
    await postSignedWebhook(
      makeTextWebhook({
        messageId: 'wamid.stale.001',
        text: 'قارن بين المشروعين',
        timestamp: tenMinutesAgo
      })
    );
    assert.equal(sentMessages.length, 0);
    assert.equal(app.waHandler.hasProcessed(OMRAN_PHONE_ID, 'wamid.stale.001'), true);

    for (const silentType of ['reaction', 'system', 'unsupported', 'request_welcome']) {
      await postSignedWebhook(makeTextWebhook({ type: silentType }));
    }
    assert.equal(sentMessages.length, 0);

    await postSignedWebhook(makeTextWebhook({ from: '201033333333', text: 'عايز أكلم موظف' }));
    await postSignedWebhook(makeTextWebhook({ from: '201033333333', text: 'إلغاء' }));
    assert.equal(app.readLeads('omran').length, 0);
    assert.equal(sentMessages.length, 2);
    assert.match(sentMessages[1].text, /ألغينا/);

    for (const blockedPath of ['/staff', '/admin', '/api/leads', '/api/data', '/']) {
      const res = await fetch(`${webhookOnlyUrl}${blockedPath}`);
      assert.equal(res.status, 404, `Expected 404 for ${blockedPath} on webhook-only server`);
    }
  });
});
