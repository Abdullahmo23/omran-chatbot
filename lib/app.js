'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadEnvFile } = require('./env');
const { generateReply } = require('./bot');
const { createDatabase } = require('./db');
const {
  DEFAULT_GRAPH_VERSION,
  DEFAULT_MAX_MESSAGE_AGE_SECONDS,
  verifyWebhookChallenge,
  verifySignature,
  createWhatsAppHandler
} = require('./whatsapp');

const ROOT_DIR = path.join(__dirname, '..');
loadEnvFile(path.join(ROOT_DIR, '.env'));

const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DEFAULT_DATA_DIR = path.join(ROOT_DIR, 'data');

// Existing Meta sandbox test Phone Number ID for Omran Sandbox Bot (non-secret Meta sandbox asset)
const DEFAULT_OMRAN_SANDBOX_PHONE_NUMBER_ID = '1548730084988182';

const SESSION_COOKIE = 'omran_staff_session';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    ...extraHeaders
  });
  res.end(body);
}

function sendText(res, statusCode, text, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  });
  res.end(String(text));
}

function readRawBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readBody(req, maxBytes = 100 * 1024) {
  const rawBuffer = await readRawBody(req, maxBytes);
  const raw = rawBuffer.toString('utf8');
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('INVALID_JSON');
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    cookies[key] = val;
  }
  return cookies;
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function serveStaticFile(res, filePath) {
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(path.resolve(PUBLIC_DIR))) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(resolved, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin'
    });
    res.end(content);
  });
}

function normalizePhone(phone) {
  const arabicDigits = {
    '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
    '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9'
  };
  return String(phone || '')
    .replace(/[٠-٩]/g, (d) => arabicDigits[d] ?? d)
    .replace(/[^\d+]/g, '');
}

function createApp(options = {}) {
  const dataDir = options.dataDir || DEFAULT_DATA_DIR;
  const legacyProjectsFile = options.projectsFile || path.join(DEFAULT_DATA_DIR, 'projects.json');
  const legacyLeadsFile = options.leadsFile || path.join(dataDir, 'leads.json');
  const legacyDedupFile = options.waDedupFile !== undefined
    ? options.waDedupFile
    : path.join(dataDir, 'wa-dedup.json');
  const legacySessionsFile = options.waSessionsFile !== undefined
    ? options.waSessionsFile
    : path.join(dataDir, 'wa-sessions.json');

  const staffUser = options.staffUser ?? process.env.STAFF_USER ?? 'admin';
  const staffPass = options.staffPass ?? process.env.STAFF_PASS ?? 'omran2026';
  const platformAdminUser = options.platformAdminUser ?? process.env.PLATFORM_ADMIN_USER ?? 'superadmin';
  const platformAdminPass = options.platformAdminPass ?? process.env.PLATFORM_ADMIN_PASS ?? 'platform2026';

  const omranPhoneNumberId = options.omranPhoneNumberId
    ?? process.env.WHATSAPP_OMRAN_PHONE_NUMBER_ID
    ?? DEFAULT_OMRAN_SANDBOX_PHONE_NUMBER_ID;
  const nilePhoneNumberId = options.nilePhoneNumberId
    ?? process.env.WHATSAPP_NILE_PHONE_NUMBER_ID
    ?? '';

  const whatsappVerifyToken = options.whatsappVerifyToken ?? process.env.WHATSAPP_VERIFY_TOKEN ?? '';
  const whatsappAppSecret = options.whatsappAppSecret ?? process.env.WHATSAPP_APP_SECRET ?? '';
  const whatsappAccessToken = options.whatsappAccessToken ?? process.env.WHATSAPP_ACCESS_TOKEN ?? '';
  const whatsappGraphVersion = options.whatsappGraphVersion ?? process.env.WHATSAPP_GRAPH_VERSION ?? DEFAULT_GRAPH_VERSION;
  const whatsappDryRun = options.whatsappDryRun ?? (String(process.env.WHATSAPP_DRY_RUN || '').toLowerCase() === 'true');
  const rawMaxAge = options.whatsappMaxMessageAgeSeconds ?? process.env.WHATSAPP_MAX_MESSAGE_AGE_SECONDS;
  const parsedMaxAge = rawMaxAge !== undefined && rawMaxAge !== '' ? Number(rawMaxAge) : DEFAULT_MAX_MESSAGE_AGE_SECONDS;
  const whatsappMaxMessageAgeSeconds = Number.isFinite(parsedMaxAge) && parsedMaxAge >= 0
    ? parsedMaxAge
    : DEFAULT_MAX_MESSAGE_AGE_SECONDS;
  const logger = options.logger || console;

  const db = createDatabase({
    dataDir,
    dbFile: options.dbFile,
    legacyProjectsFile,
    legacyLeadsFile,
    legacyDedupFile,
    legacySessionsFile,
    seedSecondCompany: options.seedSecondCompany,
    omranPhoneNumberId,
    nilePhoneNumberId,
    nileStaffUser: options.nileStaffUser ?? process.env.NILE_STAFF_USER ?? 'nile_admin',
    nileStaffPass: options.nileStaffPass ?? process.env.NILE_STAFF_PASS ?? 'nile2026'
  });

  const sessions = new Map(); // token -> { username, displayName, role, companyId, companyName, createdAt }

  const waHandler = createWhatsAppHandler({
    db,
    sendMessage: options.sendWhatsAppMessage || null,
    graphVersion: whatsappGraphVersion,
    accessToken: whatsappAccessToken,
    dryRun: whatsappDryRun,
    maxMessageAgeSeconds: whatsappMaxMessageAgeSeconds,
    now: options.now || (() => Date.now()),
    logger
  });

  function getAuthenticatedSession(req) {
    const cookies = parseCookies(req);
    const token = cookies[SESSION_COOKIE];
    if (!token) return null;
    const session = sessions.get(token);
    if (!session) return null;
    return { token, ...session };
  }

  function requireStaff(req, res) {
    const session = getAuthenticatedSession(req);
    if (!session) {
      sendJson(res, 401, { error: 'غير مصرح. سجل الدخول أولاً.' });
      return null;
    }
    return session;
  }

  function requirePlatformAdmin(req, res) {
    const session = requireStaff(req, res);
    if (!session) return null;
    if (session.role !== 'platform_admin') {
      sendJson(res, 403, { error: 'هذه الصلاحية خاصة بمدير المنصة فقط.' });
      return null;
    }
    return session;
  }

  function resolveEffectiveCompanyId(session, requestedCompanyId) {
    if (session.role === 'platform_admin') {
      return requestedCompanyId ? String(requestedCompanyId) : null;
    }
    // Staff users are ALWAYS locked to their own companyId regardless of query/body parameters.
    return session.companyId;
  }

  async function handleWebhookRequest(req, res, url) {
    if (req.method === 'GET') {
      const result = verifyWebhookChallenge(url.searchParams, whatsappVerifyToken);
      if (!result.ok) {
        return sendText(res, result.status, result.error);
      }
      return sendText(res, 200, result.challenge);
    }

    if (req.method === 'POST') {
      if (!whatsappAppSecret) {
        return sendJson(res, 503, { error: 'WHATSAPP_APP_SECRET is not configured.' });
      }

      const rawBody = await readRawBody(req, 1024 * 1024);
      const signature = req.headers['x-hub-signature-256'];
      if (!verifySignature(rawBody, signature, whatsappAppSecret)) {
        return sendJson(res, 401, { error: 'Invalid webhook signature.' });
      }

      let payload;
      try {
        payload = rawBody.length ? JSON.parse(rawBody.toString('utf8')) : {};
      } catch {
        return sendJson(res, 400, { error: 'Invalid JSON payload.' });
      }

      const results = await waHandler.handleWebhookPayload(payload);
      return sendJson(res, 200, { ok: true, resultsCount: results.length });
    }

    return sendJson(res, 405, { error: 'Method not allowed.' });
  }

  async function handleCompanyPublicData(res, slug) {
    const company = db.findCompanyBySlug(slug);
    if (!company) return sendJson(res, 404, { error: 'الشركة غير موجودة.' });
    const data = db.getCompanyPublicData(company.id);
    return sendJson(res, 200, data);
  }

  async function handleCompanyChat(req, res, slug) {
    const company = db.findCompanyBySlug(slug);
    if (!company) return sendJson(res, 404, { error: 'الشركة غير موجودة.' });

    const body = await readBody(req);
    const data = db.getCompanyPublicData(company.id);
    const message = String(body.message || '').trim();
    const sessionId = String(body.sessionId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);

    let lastProjectId = body.lastProjectId ? String(body.lastProjectId) : null;
    // Prevent cross-company projectId leakage from untrusted client payloads
    if (lastProjectId && !data.projects.some((p) => p.id === lastProjectId)) {
      lastProjectId = null;
    }

    let convRecord = null;
    if (sessionId) {
      convRecord = db.getOrCreateConversation({
        companyId: company.id,
        channel: 'web',
        phoneNumberId: 'web',
        customerId: sessionId
      });
      if (!lastProjectId && convRecord.conv.lastProjectId) {
        lastProjectId = convRecord.conv.lastProjectId;
      }
      if (message) {
        convRecord.conv.history.push({ role: 'user', text: message.slice(0, 300) });
      }
    }

    const result = generateReply(message, lastProjectId, data);
    const project = result.lastProjectId
      ? data.projects.find((p) => p.id === result.lastProjectId)
      : null;

    if (convRecord) {
      convRecord.conv.lastProjectId = result.lastProjectId || convRecord.conv.lastProjectId;
      convRecord.conv.history.push({ role: 'bot', text: String(result.reply || '').slice(0, 300) });
      db.saveConversation(convRecord.key, convRecord.conv);
    }

    return sendJson(res, 200, {
      ...result,
      companySlug: company.slug,
      companyName: company.name,
      projectName: project ? project.name : null
    });
  }

  async function handleCompanyLeadCreate(req, res, slug) {
    const company = db.findCompanyBySlug(slug);
    if (!company) return sendJson(res, 404, { error: 'الشركة غير موجودة.' });

    const body = await readBody(req);
    const name = String(body.name || '').trim();
    const rawPhone = String(body.phone || '').trim();
    const cleanPhone = normalizePhone(rawPhone);
    const consent = body.consent === true;
    const sessionId = String(body.sessionId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);

    if (name.length < 2) {
      return sendJson(res, 400, { error: 'من فضلك اكتب اسمك بالكامل (حرفين على الأقل).' });
    }
    if (cleanPhone.replace(/\D/g, '').length < 8) {
      return sendJson(res, 400, { error: 'من فضلك اكتب رقم موبايل صحيح.' });
    }
    if (!consent) {
      return sendJson(res, 400, { error: 'لازم توافق على التواصل عشان نقدر نسجل طلبك.' });
    }

    const conversationKey = sessionId
      ? db.buildConversationKey(company.id, 'web', 'web', sessionId)
      : null;

    const lead = db.createLead({
      companyId: company.id, // Always derived from URL slug, never from client body
      source: 'web',
      name,
      phone: rawPhone,
      consent: true,
      projectId: body.projectId || null,
      projectName: body.projectName || null,
      lastQuestion: body.lastQuestion || '',
      summary: body.summary || '',
      conversationKey
    });

    return sendJson(res, 201, { ok: true, leadId: lead.id, createdAt: lead.createdAt, companyId: company.id });
  }

  const webhookOnlyHandler = async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    try {
      if (pathname === '/webhooks/whatsapp') {
        return await handleWebhookRequest(req, res, url);
      }
      return sendJson(res, 404, { error: 'Not found.' });
    } catch (err) {
      if (err.message === 'PAYLOAD_TOO_LARGE') {
        return sendJson(res, 413, { error: 'Payload too large.' });
      }
      logger.error('Webhook server error:', err.message);
      return sendJson(res, 500, { error: 'Internal server error.' });
    }
  };

  const mainHandler = async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    try {
      // Meta WhatsApp Cloud API Webhook (multi-tenant routed by metadata.phone_number_id)
      if (pathname === '/webhooks/whatsapp' || pathname === '/webhooks/whatsapp/') {
        return await handleWebhookRequest(req, res, url);
      }

      // Legacy public routes (default to Omran so existing `/` keeps working seamlessly)
      if (req.method === 'GET' && pathname === '/api/data') {
        return await handleCompanyPublicData(res, 'omran');
      }
      if (req.method === 'POST' && pathname === '/api/chat') {
        return await handleCompanyChat(req, res, 'omran');
      }
      if (req.method === 'POST' && pathname === '/api/leads') {
        return await handleCompanyLeadCreate(req, res, 'omran');
      }

      // Company-scoped public chat routes: /api/c/:slug/{data,chat,leads}
      const companyApiMatch = pathname.match(/^\/api\/c\/([a-zA-Z0-9-]+)\/(data|chat|leads)$/);
      if (companyApiMatch) {
        const slug = companyApiMatch[1].toLowerCase();
        const action = companyApiMatch[2];
        if (req.method === 'GET' && action === 'data') {
          return await handleCompanyPublicData(res, slug);
        }
        if (req.method === 'POST' && action === 'chat') {
          return await handleCompanyChat(req, res, slug);
        }
        if (req.method === 'POST' && action === 'leads') {
          return await handleCompanyLeadCreate(req, res, slug);
        }
      }

      // Staff & Platform Admin Auth
      if (req.method === 'POST' && pathname === '/api/staff/login') {
        const body = await readBody(req);
        const username = String(body.username || '').trim();
        const password = String(body.password || '');

        let authUser = null;

        // 1. Platform Admin (from env)
        if (safeEqual(username, platformAdminUser) && safeEqual(password, platformAdminPass)) {
          authUser = {
            username: platformAdminUser,
            displayName: 'مدير المنصة',
            role: 'platform_admin',
            companyId: null,
            companyName: 'جميع الشركات'
          };
        }
        // 2. Existing Omran env login (keeps STAFF_USER/STAFF_PASS always in sync)
        else if (safeEqual(username, staffUser) && safeEqual(password, staffPass)) {
          const omran = db.findCompanyById('omran');
          authUser = {
            username: staffUser,
            displayName: omran ? `فريق ${omran.shortName}` : 'فريق عُمران',
            role: 'staff',
            companyId: 'omran',
            companyName: omran ? omran.name : 'عُمران للتطوير العقاري',
            companySlug: omran ? omran.slug : 'omran'
          };
        }
        // 3. Per-company DB staff users (scrypt hashed)
        else {
          const dbUser = db.authenticateStaffUser(username, password);
          if (dbUser) {
            const company = db.findCompanyById(dbUser.companyId);
            authUser = {
              username: dbUser.username,
              displayName: dbUser.displayName,
              role: dbUser.role,
              companyId: dbUser.companyId,
              companyName: company ? company.name : dbUser.companyId,
              companySlug: company ? company.slug : dbUser.companyId
            };
          }
        }

        if (!authUser) {
          return sendJson(res, 401, { error: 'اسم المستخدم أو كلمة المرور غير صحيحة.' });
        }

        const token = crypto.randomBytes(32).toString('hex');
        sessions.set(token, { ...authUser, createdAt: new Date().toISOString() });

        return sendJson(
          res,
          200,
          { ok: true, ...authUser },
          { 'Set-Cookie': `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/` }
        );
      }

      if (req.method === 'POST' && pathname === '/api/staff/logout') {
        const session = getAuthenticatedSession(req);
        if (session) sessions.delete(session.token);
        return sendJson(
          res,
          200,
          { ok: true },
          { 'Set-Cookie': `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0` }
        );
      }

      if (req.method === 'GET' && pathname === '/api/staff/me') {
        const session = getAuthenticatedSession(req);
        if (!session) return sendJson(res, 401, { authenticated: false });
        const { token: _t, ...safeSession } = session;
        return sendJson(res, 200, { authenticated: true, ...safeSession });
      }

      // Protected Staff APIs — Leads (STRICT tenant isolation)
      if (req.method === 'GET' && pathname === '/api/leads') {
        const session = requireStaff(req, res);
        if (!session) return;
        const companyId = resolveEffectiveCompanyId(session, url.searchParams.get('companyId'));
        const leads = db.listLeads(companyId);
        return sendJson(res, 200, { leads, companyId });
      }

      const leadIdMatch = pathname.match(/^\/api\/leads\/([a-zA-Z0-9-]+)$/);
      if (leadIdMatch && req.method === 'PATCH') {
        const session = requireStaff(req, res);
        if (!session) return;
        const body = await readBody(req);
        const scopedCompanyId = resolveEffectiveCompanyId(session, null);
        const updated = db.updateLeadStatus(scopedCompanyId, leadIdMatch[1], body.status);
        if (!updated) return sendJson(res, 404, { error: 'الطلب غير موجود.' });
        return sendJson(res, 200, { ok: true, lead: updated });
      }

      if (leadIdMatch && req.method === 'DELETE') {
        const session = requireStaff(req, res);
        if (!session) return;
        const scopedCompanyId = resolveEffectiveCompanyId(session, null);
        const deleted = db.deleteLead(scopedCompanyId, leadIdMatch[1]);
        if (!deleted) return sendJson(res, 404, { error: 'الطلب غير موجود.' });
        return sendJson(res, 200, { ok: true });
      }

      // Protected Staff APIs — Conversations (STRICT tenant isolation)
      if (req.method === 'GET' && pathname === '/api/conversations') {
        const session = requireStaff(req, res);
        if (!session) return;
        const companyId = resolveEffectiveCompanyId(session, url.searchParams.get('companyId'));
        const conversations = db.listConversations(companyId);
        return sendJson(res, 200, { conversations, companyId });
      }

      // Protected Staff APIs — Projects (STRICT tenant isolation)
      if (req.method === 'GET' && pathname === '/api/projects') {
        const session = requireStaff(req, res);
        if (!session) return;
        const requested = url.searchParams.get('companyId');
        const companyId = session.role === 'platform_admin'
          ? (requested || null)
          : session.companyId;
        if (!companyId) {
          const all = db.listCompaniesAdmin().flatMap((c) => db.listProjectsByCompany(c.id));
          return sendJson(res, 200, { projects: all });
        }
        return sendJson(res, 200, { projects: db.listProjectsByCompany(companyId), companyId });
      }

      if (req.method === 'POST' && pathname === '/api/projects') {
        const session = requireStaff(req, res);
        if (!session) return;
        const body = await readBody(req);
        const companyId = session.role === 'platform_admin'
          ? String(body.companyId || '')
          : session.companyId;
        if (!companyId || !db.findCompanyById(companyId)) {
          return sendJson(res, 400, { error: 'الشركة غير محددة أو غير موجودة.' });
        }
        try {
          const project = db.createProject(companyId, body);
          return sendJson(res, 201, { ok: true, project });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      const projectIdMatch = pathname.match(/^\/api\/projects\/([a-zA-Z0-9-]+)$/);
      if (projectIdMatch && req.method === 'PATCH') {
        const session = requireStaff(req, res);
        if (!session) return;
        const body = await readBody(req);
        const companyId = session.role === 'platform_admin'
          ? String(body.companyId || '')
          : session.companyId;
        if (!companyId) return sendJson(res, 400, { error: 'الشركة غير محددة.' });
        try {
          const updated = db.updateProject(companyId, projectIdMatch[1], body);
          if (!updated) return sendJson(res, 404, { error: 'المشروع غير موجود.' });
          return sendJson(res, 200, { ok: true, project: updated });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (projectIdMatch && req.method === 'DELETE') {
        const session = requireStaff(req, res);
        if (!session) return;
        const companyId = session.role === 'platform_admin'
          ? String(url.searchParams.get('companyId') || '')
          : session.companyId;
        if (!companyId) return sendJson(res, 400, { error: 'الشركة غير محددة.' });
        const deleted = db.deleteProject(companyId, projectIdMatch[1]);
        if (!deleted) return sendJson(res, 404, { error: 'المشروع غير موجود.' });
        return sendJson(res, 200, { ok: true });
      }

      // Platform Admin APIs (strictly role === 'platform_admin')
      if (req.method === 'GET' && pathname === '/api/admin/companies') {
        const session = requirePlatformAdmin(req, res);
        if (!session) return;
        const companies = db.listCompaniesAdmin().map((c) => ({
          ...c,
          staffUsers: db.listStaffByCompany(c.id),
          projects: db.listProjectsByCompany(c.id)
        }));
        return sendJson(res, 200, { companies });
      }

      if (req.method === 'POST' && pathname === '/api/admin/companies') {
        const session = requirePlatformAdmin(req, res);
        if (!session) return;
        const body = await readBody(req);
        try {
          const company = db.createCompany(body);
          return sendJson(res, 201, { ok: true, company });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      const adminCompanyMatch = pathname.match(/^\/api\/admin\/companies\/([a-zA-Z0-9-]+)$/);
      if (adminCompanyMatch && req.method === 'PATCH') {
        const session = requirePlatformAdmin(req, res);
        if (!session) return;
        const body = await readBody(req);
        try {
          const company = db.updateCompany(adminCompanyMatch[1], body);
          if (!company) return sendJson(res, 404, { error: 'الشركة غير موجودة.' });
          return sendJson(res, 200, { ok: true, company });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      const adminCompanyProjectsMatch = pathname.match(/^\/api\/admin\/companies\/([a-zA-Z0-9-]+)\/projects$/);
      if (adminCompanyProjectsMatch && req.method === 'POST') {
        const session = requirePlatformAdmin(req, res);
        if (!session) return;
        const body = await readBody(req);
        try {
          const project = db.createProject(adminCompanyProjectsMatch[1], body);
          return sendJson(res, 201, { ok: true, project });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      const adminCompanyStaffMatch = pathname.match(/^\/api\/admin\/companies\/([a-zA-Z0-9-]+)\/staff$/);
      if (adminCompanyStaffMatch && req.method === 'POST') {
        const session = requirePlatformAdmin(req, res);
        if (!session) return;
        const body = await readBody(req);
        try {
          const staff = db.createStaffUser({
            companyId: adminCompanyStaffMatch[1],
            username: body.username,
            password: body.password,
            displayName: body.displayName
          });
          return sendJson(res, 201, { ok: true, staff });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      // Page routes
      if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        return serveStaticFile(res, path.join(PUBLIC_DIR, 'index.html'));
      }

      const companyPageMatch = pathname.match(/^\/c\/([a-zA-Z0-9-]+)\/?$/);
      if (req.method === 'GET' && companyPageMatch) {
        const company = db.findCompanyBySlug(companyPageMatch[1].toLowerCase());
        if (!company) {
          return sendText(res, 404, 'الشركة غير موجودة.');
        }
        return serveStaticFile(res, path.join(PUBLIC_DIR, 'index.html'));
      }

      if (req.method === 'GET' && (pathname === '/staff' || pathname === '/staff/')) {
        return serveStaticFile(res, path.join(PUBLIC_DIR, 'staff.html'));
      }

      if (req.method === 'GET' && (pathname === '/admin' || pathname === '/admin/')) {
        return serveStaticFile(res, path.join(PUBLIC_DIR, 'admin.html'));
      }

      if (req.method === 'GET' && (pathname === '/privacy' || pathname === '/privacy/')) {
        return serveStaticFile(res, path.join(PUBLIC_DIR, 'privacy.html'));
      }

      // Static assets
      if (req.method === 'GET' && pathname.startsWith('/')) {
        const assetPath = path.join(PUBLIC_DIR, pathname);
        if (fs.existsSync(assetPath) && fs.statSync(assetPath).isFile()) {
          return serveStaticFile(res, assetPath);
        }
      }

      sendJson(res, 404, { error: 'المسار غير موجود.' });
    } catch (err) {
      if (err.message === 'INVALID_JSON') {
        return sendJson(res, 400, { error: 'البيانات المرسلة غير صالحة.' });
      }
      if (err.message === 'PAYLOAD_TOO_LARGE') {
        return sendJson(res, 413, { error: 'حجم البيانات أكبر من المسموح.' });
      }
      logger.error('Server error:', err.message);
      sendJson(res, 500, { error: 'حصل خطأ غير متوقع في السيرفر.' });
    }
  };

  return {
    server: http.createServer(mainHandler),
    webhookOnlyServer: http.createServer(webhookOnlyHandler),
    db,
    waHandler,
    readLeads: (companyId = null) => db.listLeads(companyId),
    createLead: (input) => db.createLead({ companyId: input.companyId || 'omran', ...input })
  };
}

module.exports = { createApp };
