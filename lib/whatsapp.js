'use strict';

const crypto = require('crypto');
const { generateReply, normalizeArabic } = require('./bot');

const DEFAULT_GRAPH_VERSION = 'v27.0';
const DEFAULT_MAX_MESSAGE_AGE_SECONDS = 120; // Ignore queued/retried messages older than 2 minutes
const SILENT_MESSAGE_TYPES = new Set([
  'reaction',
  'system',
  'unsupported',
  'request_welcome',
  'ephemeral',
  'errors',
  'revoke'
]);
const MAX_HISTORY_ITEMS = 12;

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies Meta webhook subscription challenge (GET /webhooks/whatsapp).
 */
function verifyWebhookChallenge(query, verifyToken) {
  const mode = query.get('hub.mode');
  const token = query.get('hub.verify_token');
  const challenge = query.get('hub.challenge');

  if (!verifyToken) {
    return { ok: false, status: 503, error: 'WHATSAPP_VERIFY_TOKEN is not configured.' };
  }

  if (mode === 'subscribe' && token && safeEqual(token, verifyToken) && challenge !== null) {
    return { ok: true, challenge };
  }

  return { ok: false, status: 403, error: 'Webhook verification failed.' };
}

/**
 * Verifies X-Hub-Signature-256 HMAC-SHA256 signature against the exact raw request body.
 */
function verifySignature(rawBody, signatureHeader, appSecret) {
  if (!appSecret || !signatureHeader || !Buffer.isBuffer(rawBody)) {
    return false;
  }

  const header = String(signatureHeader).trim();
  if (!header.startsWith('sha256=')) {
    return false;
  }

  const expectedHex = crypto
    .createHmac('sha256', appSecret)
    .update(rawBody)
    .digest('hex');

  const receivedHex = header.slice('sha256='.length).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(receivedHex)) {
    return false;
  }

  return crypto.timingSafeEqual(
    Buffer.from(expectedHex, 'hex'),
    Buffer.from(receivedHex, 'hex')
  );
}

/**
 * Extracts incoming customer messages from a Meta WhatsApp Cloud API webhook payload.
 * Delivery/read status events are intentionally ignored.
 */
function extractIncomingMessages(payload) {
  if (!payload || payload.object !== 'whatsapp_business_account') {
    return [];
  }

  const extracted = [];
  const entries = Array.isArray(payload.entry) ? payload.entry : [];

  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      if (change?.field !== 'messages') continue;
      const value = change?.value;
      if (!value || !Array.isArray(value.messages)) continue;

      const phoneNumberId = value.metadata?.phone_number_id
        ? String(value.metadata.phone_number_id).trim()
        : '';

      const contactsById = new Map();
      for (const contact of Array.isArray(value.contacts) ? value.contacts : []) {
        if (contact?.wa_id) {
          contactsById.set(
            String(contact.wa_id),
            contact.profile?.name ? String(contact.profile.name).trim() : ''
          );
        }
      }

      for (const msg of value.messages) {
        if (!msg?.id || !msg?.from) continue;
        const from = String(msg.from);
        extracted.push({
          messageId: String(msg.id),
          phoneNumberId,
          from,
          profileName: contactsById.get(from) || '',
          type: String(msg.type || 'unknown'),
          text: msg.type === 'text' ? String(msg.text?.body || '').trim() : '',
          timestamp: msg.timestamp ? String(msg.timestamp) : null
        });
      }
    }
  }

  return extracted;
}

function isConsentReply(text) {
  const norm = normalizeArabic(text);
  if (!norm || norm.length > 40) return false;
  const exactPhrases = new Set([
    'موافق',
    'موافقه',
    'اوافق',
    'انا موافق',
    'ايوه',
    'ايوة',
    'اه',
    'نعم',
    'تمام',
    'ماشي',
    'اوكي',
    'اوك',
    'ok',
    'okay',
    'yes',
    'اكد',
    'اكد الطلب',
    'موافق على المتابعه',
    'موافق علي المتابعه',
    'تمام موافق',
    'ايوه موافق'
  ]);
  return exactPhrases.has(norm);
}

function isDeclineReply(text) {
  const norm = normalizeArabic(text);
  if (!norm || norm.length > 40) return false;
  const declinePhrases = new Set([
    'لا',
    'الغاء',
    'الغي',
    'الغي الطلب',
    'مش عايز',
    'مش موافق',
    'غير موافق',
    'بلاش',
    'كنسل',
    'cancel',
    'no'
  ]);
  return declinePhrases.has(norm);
}

function maskIdentifier(val) {
  const str = String(val || '');
  if (str.length <= 4) return '****';
  return `***${str.slice(-4)}`;
}

function formatSenderPhone(waId) {
  const digits = String(waId || '').replace(/\D/g, '');
  if (!digits) return '';
  return `+${digits}`;
}

function buildConversationSummary(history, companyShortName = 'الشركة') {
  if (!Array.isArray(history) || history.length === 0) {
    return 'العميل طلب متابعة عبر واتساب.';
  }
  return history
    .slice(-8)
    .map((item) => `${item.role === 'user' ? 'العميل' : companyShortName}: ${item.text}`)
    .join('\n')
    .slice(0, 1200);
}

function formatProjectListLabel(projects) {
  if (!Array.isArray(projects) || projects.length === 0) return 'مشاريعنا';
  return projects.map((p) => `«${p.name}»`).join(' أو ');
}

/**
 * Sends a plain-text reply via Meta WhatsApp Cloud API (customer service window only).
 * Never logs access tokens or sensitive values.
 */
async function sendTextMessage({
  phoneNumberId,
  to,
  text,
  accessToken,
  graphVersion = DEFAULT_GRAPH_VERSION,
  dryRun = false,
  fetchImpl = globalThis.fetch
}) {
  if (dryRun) {
    return { ok: true, dryRun: true, messageId: `dry_${crypto.randomUUID()}` };
  }

  if (!accessToken) {
    throw new Error('WHATSAPP_ACCESS_TOKEN is not configured.');
  }
  if (!phoneNumberId) {
    throw new Error('Missing WhatsApp phone_number_id.');
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('Global fetch is unavailable. Use Node.js 18+.');
  }

  const version = String(graphVersion || DEFAULT_GRAPH_VERSION).trim();
  const endpoint = `https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(phoneNumberId)}/messages`;

  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: String(to),
      type: 'text',
      text: {
        preview_url: false,
        body: String(text)
      }
    })
  });

  let payload = {};
  try {
    payload = await response.json();
  } catch {
    payload = {};
  }

  if (!response.ok) {
    const code = payload?.error?.code ?? response.status;
    const message = payload?.error?.message || `HTTP ${response.status}`;
    const err = new Error(`WhatsApp API error (${code}): ${message}`);
    err.status = response.status;
    err.code = code;
    throw err;
  }

  return {
    ok: true,
    messageId: payload?.messages?.[0]?.id || null
  };
}

/**
 * Resolves the server-side access token for a company without storing plaintext tokens in the DB.
 */
function resolveCompanyAccessToken(company, defaultAccessToken) {
  const envName = company?.whatsappAccessTokenEnv ? String(company.whatsappAccessTokenEnv).trim() : '';
  if (envName && Object.prototype.hasOwnProperty.call(process.env, envName) && process.env[envName]) {
    return process.env[envName];
  }
  return defaultAccessToken || '';
}

/**
 * Multi-tenant WhatsApp conversation & webhook processor:
 * - Resolves the tenant company strictly from incoming metadata.phone_number_id
 * - Ignores unmapped business numbers without logging customer data
 * - Deduplicates by (phoneNumberId, messageId) persisted in local DB
 * - Isolates conversation context by (companyId, channel='whatsapp', phoneNumberId, customerWaId)
 * - Uses only that company's projects & replies from that company's phoneNumberId
 * - Requires explicit consent before creating a tenant-scoped lead
 */
function createWhatsAppHandler(options) {
  const {
    db,
    sendMessage = null,
    graphVersion = DEFAULT_GRAPH_VERSION,
    accessToken = '',
    dryRun = false,
    maxMessageAgeSeconds = DEFAULT_MAX_MESSAGE_AGE_SECONDS,
    now = () => Date.now(),
    logger = console
  } = options;

  function pushHistory(conv, role, text) {
    if (!text) return;
    conv.history.push({ role, text: String(text).slice(0, 300) });
    if (conv.history.length > MAX_HISTORY_ITEMS) {
      conv.history = conv.history.slice(-MAX_HISTORY_ITEMS);
    }
    conv.updatedAt = new Date().toISOString();
  }

  async function dispatchReply({ company, phoneNumberId, to, text }) {
    const token = resolveCompanyAccessToken(company, accessToken);
    if (typeof sendMessage === 'function') {
      return sendMessage({ companyId: company.id, phoneNumberId, to, text });
    }
    return sendTextMessage({
      phoneNumberId,
      to,
      text,
      accessToken: token,
      graphVersion,
      dryRun
    });
  }

  async function processMessage(msg) {
    if (!msg?.messageId || !msg?.from) {
      return { status: 'ignored', reason: 'missing_fields' };
    }

    // 1. Identify tenant strictly from receiving business phone_number_id
    const company = db.findCompanyByPhoneNumberId(msg.phoneNumberId);
    if (!company) {
      // Log reason WITHOUT any customer PII (no sender phone, no profile name, no text)
      logger.log?.(
        `[WhatsApp] Ignored event: unmapped_business_number (phone_number_id: ${maskIdentifier(msg.phoneNumberId)})`
      );
      return { status: 'ignored_unmapped_number', reason: 'unmapped_business_number' };
    }

    // 2. Deduplication check scoped to business number + message ID
    const dedupKey = `${msg.phoneNumberId}::${msg.messageId}`;
    if (db.hasProcessedMessage(dedupKey) || db.hasProcessedMessage(msg.messageId)) {
      return { status: 'duplicate', companyId: company.id, messageId: msg.messageId };
    }
    db.markMessageProcessed(dedupKey);

    // 3. Ignore stale / delayed backlog messages (e.g. Meta webhook retries for earlier messages)
    if (msg.timestamp !== null && maxMessageAgeSeconds > 0) {
      const msgTimestampSec = Number(msg.timestamp);
      if (Number.isFinite(msgTimestampSec) && msgTimestampSec > 0) {
        const ageSeconds = Math.floor(now() / 1000) - msgTimestampSec;
        if (ageSeconds > maxMessageAgeSeconds) {
          logger.log?.(
            `[WhatsApp] Ignored stale message for company=${company.id} (age: ${ageSeconds}s > ${maxMessageAgeSeconds}s)`
          );
          return { status: 'ignored_stale', companyId: company.id, messageId: msg.messageId, ageSeconds };
        }
      }
    }

    // 4. Ignore non-conversational events so they never trigger automated replies
    if (SILENT_MESSAGE_TYPES.has(msg.type)) {
      logger.log?.(
        `[WhatsApp] Ignored non-conversational event for company=${company.id} (type: ${msg.type})`
      );
      return { status: 'ignored_type', companyId: company.id, messageId: msg.messageId, type: msg.type };
    }

    const companyData = db.getCompanyPublicData(company.id);
    const { key: conversationKey, conv } = db.getOrCreateConversation({
      companyId: company.id,
      channel: 'whatsapp',
      phoneNumberId: msg.phoneNumberId,
      customerId: msg.from
    });

    if (msg.type !== 'text' || !msg.text) {
      const projectsHint = formatProjectListLabel(companyData.projects);
      const reply = `أهلاً بيك في ${company.name}! حالياً أقدر أرد على الرسائل النصية فقط. اكتب سؤالك عن مشاريعنا (${projectsHint}) وهرد عليك فوراً.`;
      await dispatchReply({ company, phoneNumberId: msg.phoneNumberId, to: msg.from, text: reply });
      return { status: 'replied', type: 'non_text', companyId: company.id, conversationKey, reply };
    }

    const userText = msg.text;
    const companyShort = company.shortName || company.name;

    // 5. Handle explicit consent or cancellation if a follow-up request is pending
    if (conv.pendingLead) {
      if (isConsentReply(userText)) {
        const pending = conv.pendingLead;
        pushHistory(conv, 'user', userText);

        const lead = db.createLead({
          companyId: company.id,
          source: 'whatsapp',
          name: msg.profileName || 'عميل واتساب',
          phone: formatSenderPhone(msg.from),
          consent: true,
          projectId: pending.projectId,
          projectName: pending.projectName,
          lastQuestion: pending.lastQuestion,
          summary: buildConversationSummary(conv.history, companyShort),
          conversationKey
        });

        conv.pendingLead = null;
        const confirmReply = `تم تسجيل طلب المتابعة بنجاح يا ${msg.profileName || 'فندم'} بخصوص «${lead.projectName}».\nفريق خدمة العملاء في ${company.name} هيتواصل معاك على رقمك ده في واتساب في أقرب وقت.`;
        pushHistory(conv, 'bot', confirmReply);
        db.saveConversation(conversationKey, conv);

        await dispatchReply({ company, phoneNumberId: msg.phoneNumberId, to: msg.from, text: confirmReply });
        return {
          status: 'lead_created',
          companyId: company.id,
          conversationKey,
          leadId: lead.id,
          reply: confirmReply
        };
      }

      if (isDeclineReply(userText)) {
        pushHistory(conv, 'user', userText);
        conv.pendingLead = null;
        const cancelReply = `ولا يهمك، ألغينا طلب المتابعة ومش هنتواصل معاك غير لو طلبت. لو احتجت تسأل عن أي حاجة في مشاريع ${companyShort} أنا موجود!`;
        pushHistory(conv, 'bot', cancelReply);
        db.saveConversation(conversationKey, conv);

        await dispatchReply({ company, phoneNumberId: msg.phoneNumberId, to: msg.from, text: cancelReply });
        return { status: 'lead_cancelled', companyId: company.id, conversationKey, reply: cancelReply };
      }

      // User moved on to a different question; clear stale pending consent
      conv.pendingLead = null;
    }

    pushHistory(conv, 'user', userText);
    const botResult = generateReply(userText, conv.lastProjectId, companyData);
    conv.lastProjectId = botResult.lastProjectId || conv.lastProjectId;

    const project = conv.lastProjectId
      ? companyData.projects.find((p) => p.id === conv.lastProjectId)
      : null;
    const projectName = project ? project.name : 'غير محدد';

    let finalReply = botResult.reply;
    if (botResult.openLeadForm) {
      conv.pendingLead = {
        projectId: project ? project.id : null,
        projectName,
        lastQuestion: userText,
        requestedAt: new Date().toISOString()
      };
      const projectPhrase = project ? ` بخصوص «${project.name}»` : '';
      finalReply = `أكيد طبعاً! عشان أسجلك طلب متابعة أو معاينة${projectPhrase} ويتواصل معاك فريق المبيعات في ${company.name} على رقمك ده في واتساب، من فضلك ابعت كلمة «موافق» للتأكيد.\nولو غيّرت رأيك ابعت «إلغاء».`;
    }

    pushHistory(conv, 'bot', finalReply);
    db.saveConversation(conversationKey, conv);

    await dispatchReply({ company, phoneNumberId: msg.phoneNumberId, to: msg.from, text: finalReply });
    return {
      status: botResult.openLeadForm ? 'awaiting_consent' : 'replied',
      companyId: company.id,
      phoneNumberId: msg.phoneNumberId,
      conversationKey,
      lastProjectId: conv.lastProjectId,
      reply: finalReply
    };
  }

  async function handleWebhookPayload(payload) {
    const messages = extractIncomingMessages(payload);
    const results = [];

    for (const msg of messages) {
      try {
        const res = await processMessage(msg);
        results.push(res);
      } catch (err) {
        logger.error(
          `[WhatsApp] Failed processing message ${maskIdentifier(msg.messageId)} for business ${maskIdentifier(msg.phoneNumberId)}: ${err.message}`
        );
        results.push({ status: 'error', messageId: msg.messageId, error: err.message });
      }
    }

    return results;
  }

  return {
    handleWebhookPayload,
    processMessage,
    getConversationState: (companyId, phoneNumberId, from) =>
      db.getConversation(db.buildConversationKey(companyId, 'whatsapp', phoneNumberId, from)),
    hasProcessed: (phoneNumberId, messageId) =>
      db.hasProcessedMessage(`${phoneNumberId}::${messageId}`) || db.hasProcessedMessage(messageId)
  };
}

module.exports = {
  DEFAULT_GRAPH_VERSION,
  DEFAULT_MAX_MESSAGE_AGE_SECONDS,
  verifyWebhookChallenge,
  verifySignature,
  extractIncomingMessages,
  isConsentReply,
  isDeclineReply,
  sendTextMessage,
  createWhatsAppHandler
};
