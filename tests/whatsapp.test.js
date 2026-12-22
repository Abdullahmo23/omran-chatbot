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
const TEST_STAFF_USER = 'admin';
const TEST_STAFF_PASS = 'testpass';

function signPayload(rawBody, secret = TEST_APP_SECRET) {
  const hmac = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return `sha256=${hmac}`;
}

function makeTextWebhook({
  phoneNumberId = '100001',
  from = '201000000001',
  profileName = 'أحمد علي',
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

function makeStatusWebhook(phoneNumberId = '100001') {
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

async function withTestApp(fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omran-wa-test-'));
  const sentMessages = [];

  const app = createApp({
    dataDir: tmpDir,
    staffUser: TEST_STAFF_USER,
    staffPass: TEST_STAFF_PASS,
    whatsappVerifyToken: TEST_VERIFY_TOKEN,
    whatsappAppSecret: TEST_APP_SECRET,
    whatsappAccessToken: '',
    whatsappDryRun: false,
    sendWhatsAppMessage: async (msg) => {
      sentMessages.push(msg);
      return { ok: true, messageId: `mock_${sentMessages.length}` };
    },
    logger: { error: () => {}, log: () => {} }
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

  try {
    await fn({ app, baseUrl, webhookOnlyUrl, sentMessages, postSignedWebhook });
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

test('WhatsApp remembers last project and answers ١٥٪ for Rawabi Zayed down payment', async () => {
  await withTestApp(async ({ sentMessages, postSignedWebhook }) => {
    const r1 = await postSignedWebhook(
      makeTextWebhook({ from: '201011111111', text: 'فين روابي زايد؟' })
    );
    assert.equal(r1.status, 200);
    assert.equal(sentMessages.length, 1);
    assert.match(sentMessages[0].text, /الشيخ زايد/);

    const r2 = await postSignedWebhook(
      makeTextWebhook({ from: '201011111111', text: 'والمقدم كام؟' })
    );
    assert.equal(r2.status, 200);
    assert.equal(sentMessages.length, 2);
    assert.match(sentMessages[1].text, /١٥٪/);
  });
});

test('Deduplication prevents duplicate replies and duplicate leads for retried message IDs', async () => {
  await withTestApp(async ({ app, sentMessages, postSignedWebhook }) => {
    const dupId = 'wamid.duplicate.001';
    const payload = makeTextWebhook({ from: '201022222222', messageId: dupId, text: 'فين روابي زايد؟' });

    const first = await postSignedWebhook(payload);
    const second = await postSignedWebhook(payload);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(sentMessages.length, 1);

    // Ask for viewing -> consent prompt
    await postSignedWebhook(
      makeTextWebhook({ from: '201022222222', messageId: 'wamid.view.001', text: 'عايز أحجز معاينة' })
    );
    assert.equal(app.readLeads().length, 0);

    // Consent message retried twice -> only 1 lead and 1 confirmation
    const consentPayload = makeTextWebhook({
      from: '201022222222',
      messageId: 'wamid.consent.001',
      text: 'موافق',
      profileName: 'منى سعيد'
    });
    await postSignedWebhook(consentPayload);
    await postSignedWebhook(consentPayload);

    const leads = app.readLeads();
    assert.equal(leads.length, 1);
    assert.equal(leads[0].source, 'whatsapp');
    assert.equal(leads[0].projectName, 'روابي زايد');
    assert.equal(leads[0].phone, '+201022222222');
    assert.equal(leads[0].name, 'منى سعيد');
    assert.equal(leads[0].consent, true);
    assert.match(leads[0].summary, /عايز أحجز معاينة/);
    assert.equal(sentMessages.length, 3);
  });
});

test('Conversation context is isolated by business phone_number_id and customer wa_id', async () => {
  await withTestApp(async ({ sentMessages, postSignedWebhook }) => {
    // Customer 1 on business number 111 asks about Rawabi Zayed (15%)
    await postSignedWebhook(
      makeTextWebhook({ phoneNumberId: '111', from: '201000000001', text: 'روابي زايد' })
    );
    // Customer 2 on business number 111 asks about Verda Residence (10%)
    await postSignedWebhook(
      makeTextWebhook({ phoneNumberId: '111', from: '201000000002', text: 'ڤيردا ريزيدنس' })
    );
    // Same Customer 1 on DIFFERENT business number 222 has no context yet
    await postSignedWebhook(
      makeTextWebhook({ phoneNumberId: '222', from: '201000000001', text: 'والمقدم كام؟' })
    );
    // Customer 1 on 111 still remembers Rawabi (15%)
    await postSignedWebhook(
      makeTextWebhook({ phoneNumberId: '111', from: '201000000001', text: 'والمقدم كام؟' })
    );
    // Customer 2 on 111 still remembers Verda (10%)
    await postSignedWebhook(
      makeTextWebhook({ phoneNumberId: '111', from: '201000000002', text: 'والمقدم كام؟' })
    );

    assert.match(sentMessages[2].text, /١٠٪/);
    assert.match(sentMessages[2].text, /١٥٪/); // both projects returned when no context
    assert.match(sentMessages[3].text, /روابي زايد/);
    assert.match(sentMessages[3].text, /١٥٪/);
    assert.doesNotMatch(sentMessages[3].text, /ڤيردا/);
    assert.match(sentMessages[4].text, /ڤيردا ريزيدنس/);
    assert.match(sentMessages[4].text, /١٠٪/);
    assert.doesNotMatch(sentMessages[4].text, /روابي/);
  });
});

test('Declining WhatsApp follow-up creates no lead and status webhooks are ignored', async () => {
  await withTestApp(async ({ app, sentMessages, postSignedWebhook }) => {
    await postSignedWebhook(makeStatusWebhook());
    assert.equal(sentMessages.length, 0);

    await postSignedWebhook(makeTextWebhook({ from: '201033333333', text: 'عايز أكلم موظف' }));
    await postSignedWebhook(makeTextWebhook({ from: '201033333333', text: 'إلغاء' }));

    assert.equal(app.readLeads().length, 0);
    assert.equal(sentMessages.length, 2);
    assert.match(sentMessages[1].text, /ألغينا/);
  });
});

test('Webhook-only server exposes /webhooks/whatsapp and blocks /staff and /api/leads', async () => {
  await withTestApp(async ({ webhookOnlyUrl, postSignedWebhook }) => {
    const okGet = await fetch(
      `${webhookOnlyUrl}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${TEST_VERIFY_TOKEN}&hub.challenge=abc`
    );
    assert.equal(okGet.status, 200);
    assert.equal(await okGet.text(), 'abc');

    const okPost = await postSignedWebhook(
      makeTextWebhook({ text: 'مرحبا' }),
      { url: webhookOnlyUrl }
    );
    assert.equal(okPost.status, 200);

    for (const blockedPath of ['/staff', '/api/leads', '/api/data', '/']) {
      const res = await fetch(`${webhookOnlyUrl}${blockedPath}`);
      assert.equal(res.status, 404, `Expected 404 for ${blockedPath} on webhook-only server`);
    }
  });
});

test('Existing web chat, web lead source, and /staff auth continue to work', async () => {
  await withTestApp(async ({ baseUrl }) => {
    const chatRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'فين روابي زايد؟' })
    });
    assert.equal(chatRes.status, 200);
    const chatData = await chatRes.json();
    assert.equal(chatData.lastProjectId, 'rawabi');

    const leadRes = await fetch(`${baseUrl}/api/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'سارة محمد',
        phone: '01099998888',
        consent: true,
        projectId: 'verda',
        lastQuestion: 'السعر كام؟',
        summary: 'استفسار عن ڤيردا ريزيدنس'
      })
    });
    assert.equal(leadRes.status, 201);

    // /api/leads requires staff login
    const unauthRes = await fetch(`${baseUrl}/api/leads`);
    assert.equal(unauthRes.status, 401);

    const loginRes = await fetch(`${baseUrl}/api/staff/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: TEST_STAFF_USER, password: TEST_STAFF_PASS })
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.get('set-cookie').split(';')[0];

    const staffLeadsRes = await fetch(`${baseUrl}/api/leads`, {
      headers: { Cookie: cookie }
    });
    assert.equal(staffLeadsRes.status, 200);
    const staffLeadsData = await staffLeadsRes.json();
    assert.equal(staffLeadsData.leads.length, 1);
    assert.equal(staffLeadsData.leads[0].source, 'web');

    const privacyRes = await fetch(`${baseUrl}/privacy`);
    assert.equal(privacyRes.status, 200);
    const privacyHtml = await privacyRes.text();
    assert.match(privacyHtml, /سياسة الخصوصية/);
  });
});

test('Stale delayed webhook retries and silent event types do not trigger replies', async () => {
  await withTestApp(async ({ app, sentMessages, postSignedWebhook }) => {
    const tenMinutesAgo = Math.floor(Date.now() / 1000) - 600;
    const staleRes = await postSignedWebhook(
      makeTextWebhook({
        messageId: 'wamid.stale.001',
        text: 'قارن بين المشروعين',
        timestamp: tenMinutesAgo
      })
    );
    assert.equal(staleRes.status, 200);
    assert.equal(sentMessages.length, 0);
    assert.equal(app.waHandler.hasProcessed('wamid.stale.001'), true);

    for (const silentType of ['reaction', 'system', 'unsupported', 'request_welcome']) {
      const res = await postSignedWebhook(
        makeTextWebhook({
          messageId: `wamid.silent.${silentType}`,
          type: silentType
        })
      );
      assert.equal(res.status, 200);
    }
    assert.equal(sentMessages.length, 0);

    // Fresh message still gets a normal reply
    const freshRes = await postSignedWebhook(
      makeTextWebhook({
        messageId: 'wamid.fresh.001',
        text: 'فين روابي زايد؟'
      })
    );
    assert.equal(freshRes.status, 200);
    assert.equal(sentMessages.length, 1);
    assert.match(sentMessages[0].text, /الشيخ زايد/);
  });
});
