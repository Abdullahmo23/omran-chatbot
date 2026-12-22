'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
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
const MAX_HISTORY_ITEMS = 10;
const MAX_DEDUP_IDS = 5000;
const DEDUP_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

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
        ? String(value.metadata.phone_number_id)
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

function readJsonFile(filePath, fallback) {
  if (!filePath || !fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonFileAtomic(filePath, data) {
  if (!filePath) return;
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmpFile = `${filePath}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpFile, filePath);
}

function buildConversationSummary(history) {
  if (!Array.isArray(history) || history.length === 0) {
    return 'العميل طلب متابعة عبر واتساب.';
  }
  return history
    .slice(-8)
    .map((item) => `${item.role === 'user' ? 'العميل' : 'عُمران'}: ${item.text}`)
    .join('\n')
    .slice(0, 1200);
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
 * Creates a WhatsApp conversation & webhook processor with:
 * - Message ID deduplication (optional JSON persistence)
 * - Per-(phoneNumberId, customerWaId) context isolation
 * - Explicit consent flow before creating a lead in /staff
 */
function createWhatsAppHandler(options) {
  const {
    getProjectsData,
    createLead,
    dedupFile = null,
    sessionsFile = null,
    sendMessage = null,
    graphVersion = DEFAULT_GRAPH_VERSION,
    accessToken = '',
    dryRun = false,
    maxMessageAgeSeconds = DEFAULT_MAX_MESSAGE_AGE_SECONDS,
    now = () => Date.now(),
    logger = console
  } = options;

  // Map<messageId, timestampMs>
  const processedIds = new Map();
  const initialDedup = readJsonFile(dedupFile, {});
  if (initialDedup && typeof initialDedup === 'object') {
    for (const [id, ts] of Object.entries(initialDedup)) {
      if (typeof ts === 'number') processedIds.set(id, ts);
    }
  }

  // Map<"phoneNumberId::from", { lastProjectId, history, pendingLead, updatedAt }>
  const conversations = new Map();
  const initialSessions = readJsonFile(sessionsFile, {});
  if (initialSessions && typeof initialSessions === 'object') {
    for (const [key, val] of Object.entries(initialSessions)) {
      if (val && typeof val === 'object') conversations.set(key, val);
    }
  }

  function pruneAndPersistDedup() {
    const now = Date.now();
    for (const [id, ts] of processedIds.entries()) {
      if (now - ts > DEDUP_TTL_MS) processedIds.delete(id);
    }
    while (processedIds.size > MAX_DEDUP_IDS) {
      const oldestKey = processedIds.keys().next().value;
      processedIds.delete(oldestKey);
    }
    if (dedupFile) {
      writeJsonFileAtomic(dedupFile, Object.fromEntries(processedIds));
    }
  }

  function persistSessions() {
    if (sessionsFile) {
      writeJsonFileAtomic(sessionsFile, Object.fromEntries(conversations));
    }
  }

  function getConversation(key) {
    let conv = conversations.get(key);
    if (!conv) {
      conv = {
        lastProjectId: null,
        history: [],
        pendingLead: null,
        updatedAt: new Date().toISOString()
      };
      conversations.set(key, conv);
    }
    return conv;
  }

  function pushHistory(conv, role, text) {
    if (!text) return;
    conv.history.push({ role, text: String(text).slice(0, 300) });
    if (conv.history.length > MAX_HISTORY_ITEMS) {
      conv.history = conv.history.slice(-MAX_HISTORY_ITEMS);
    }
    conv.updatedAt = new Date().toISOString();
  }

  async function dispatchReply(phoneNumberId, to, text) {
    if (typeof sendMessage === 'function') {
      return sendMessage({ phoneNumberId, to, text });
    }
    return sendTextMessage({
      phoneNumberId,
      to,
      text,
      accessToken,
      graphVersion,
      dryRun
    });
  }

  async function processMessage(msg) {
    if (!msg?.messageId || !msg?.from) {
      return { status: 'ignored', reason: 'missing_fields' };
    }

    // Deduplication check (reserve ID immediately to prevent race duplicates)
    if (processedIds.has(msg.messageId)) {
      return { status: 'duplicate', messageId: msg.messageId };
    }
    processedIds.set(msg.messageId, Date.now());
    pruneAndPersistDedup();

    const conversationKey = `${msg.phoneNumberId || 'default'}::${msg.from}`;
    const conv = getConversation(conversationKey);

    // Ignore stale / delayed backlog messages (e.g. Meta webhook retries for earlier messages)
    if (msg.timestamp !== null && maxMessageAgeSeconds > 0) {
      const msgTimestampSec = Number(msg.timestamp);
      if (Number.isFinite(msgTimestampSec) && msgTimestampSec > 0) {
        const ageSeconds = Math.floor(now() / 1000) - msgTimestampSec;
        if (ageSeconds > maxMessageAgeSeconds) {
          logger.log?.(
            `[WhatsApp] Ignored stale message ${maskIdentifier(msg.messageId)} (age: ${ageSeconds}s > ${maxMessageAgeSeconds}s)`
          );
          return { status: 'ignored_stale', messageId: msg.messageId, ageSeconds };
        }
      }
    }

    // Ignore non-conversational events so they never trigger automated replies
    if (SILENT_MESSAGE_TYPES.has(msg.type)) {
      logger.log?.(
        `[WhatsApp] Ignored non-conversational event ${maskIdentifier(msg.messageId)} (type: ${msg.type})`
      );
      return { status: 'ignored_type', messageId: msg.messageId, type: msg.type };
    }

    if (msg.type !== 'text' || !msg.text) {
      const reply = 'أهلاً بيك في عُمران للتطوير العقاري! حالياً أقدر أرد على الرسائل النصية فقط. اكتب سؤالك عن مشاريعنا («ڤيردا ريزيدنس» أو «روابي زايد») وهرد عليك فوراً.';
      await dispatchReply(msg.phoneNumberId, msg.from, reply);
      return { status: 'replied', type: 'non_text', conversationKey, reply };
    }

    const userText = msg.text;
    const data = getProjectsData();

    // Handle explicit consent or cancellation if a follow-up request is pending
    if (conv.pendingLead) {
      if (isConsentReply(userText)) {
        const pending = conv.pendingLead;
        pushHistory(conv, 'user', userText);

        const lead = createLead({
          source: 'whatsapp',
          name: msg.profileName || 'عميل واتساب',
          phone: formatSenderPhone(msg.from),
          consent: true,
          projectId: pending.projectId,
          projectName: pending.projectName,
          lastQuestion: pending.lastQuestion,
          summary: buildConversationSummary(conv.history)
        });

        conv.pendingLead = null;
        const confirmReply = `تم تسجيل طلب المتابعة بنجاح يا ${msg.profileName || 'فندم'} بخصوص «${lead.projectName}».\nفريق خدمة العملاء هيتواصل معاك على رقمك ده في واتساب في أقرب وقت.`;
        pushHistory(conv, 'bot', confirmReply);
        persistSessions();

        await dispatchReply(msg.phoneNumberId, msg.from, confirmReply);
        return { status: 'lead_created', conversationKey, leadId: lead.id, reply: confirmReply };
      }

      if (isDeclineReply(userText)) {
        pushHistory(conv, 'user', userText);
        conv.pendingLead = null;
        const cancelReply = 'ولا يهمك، ألغينا طلب المتابعة ومش هنتواصل معاك غير لو طلبت. لو احتجت تسأل عن أي حاجة في مشاريعنا أنا موجود!';
        pushHistory(conv, 'bot', cancelReply);
        persistSessions();

        await dispatchReply(msg.phoneNumberId, msg.from, cancelReply);
        return { status: 'lead_cancelled', conversationKey, reply: cancelReply };
      }

      // User moved on to a different question; clear stale pending consent
      conv.pendingLead = null;
    }

    pushHistory(conv, 'user', userText);
    const botResult = generateReply(userText, conv.lastProjectId, data);
    conv.lastProjectId = botResult.lastProjectId || conv.lastProjectId;

    const project = conv.lastProjectId
      ? (data.projects || []).find((p) => p.id === conv.lastProjectId)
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
      finalReply = `أكيد طبعاً! عشان أسجلك طلب متابعة أو معاينة${projectPhrase} ويتواصل معاك فريق المبيعات على رقمك ده في واتساب، من فضلك ابعت كلمة «موافق» للتأكيد.\nولو غيّرت رأيك ابعت «إلغاء».`;
    }

    pushHistory(conv, 'bot', finalReply);
    persistSessions();

    await dispatchReply(msg.phoneNumberId, msg.from, finalReply);
    return {
      status: botResult.openLeadForm ? 'awaiting_consent' : 'replied',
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
          `[WhatsApp] Failed processing message ${maskIdentifier(msg.messageId)} for ${maskIdentifier(msg.from)}: ${err.message}`
        );
        results.push({ status: 'error', messageId: msg.messageId, error: err.message });
      }
    }

    return results;
  }

  return {
    handleWebhookPayload,
    processMessage,
    getConversationState: (phoneNumberId, from) => conversations.get(`${phoneNumberId || 'default'}::${from}`) || null,
    hasProcessed: (messageId) => processedIds.has(messageId)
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
