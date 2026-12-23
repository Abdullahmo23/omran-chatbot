'use strict';

const { createApp } = require('./lib/app');
const { DEFAULT_GRAPH_VERSION } = require('./lib/whatsapp');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const WEBHOOK_PORT = process.env.WHATSAPP_WEBHOOK_PORT ? Number(process.env.WHATSAPP_WEBHOOK_PORT) : null;

const app = createApp();

// Unconditionally call listen() so managed Node.js hosts (e.g. Hostinger) detect the server immediately.
app.server.listen(PORT, HOST, () => {
  const companies = app.db.listCompaniesAdmin();
  const mappedCount = companies.filter((c) => Boolean(c.whatsappPhoneNumberId)).length;
  const waReady = Boolean(
    process.env.WHATSAPP_VERIFY_TOKEN &&
    process.env.WHATSAPP_APP_SECRET &&
    (process.env.WHATSAPP_ACCESS_TOKEN || String(process.env.WHATSAPP_DRY_RUN || '').toLowerCase() === 'true')
  );
  const graphVer = process.env.WHATSAPP_GRAPH_VERSION || DEFAULT_GRAPH_VERSION;
  console.log(`Omran Multi-Tenant Real Estate Platform listening on http://${HOST}:${PORT}`);
  console.log(`Routes: / (omran)  |  /c/:slug  |  /staff  |  /admin  |  /privacy`);
  console.log(`Tenants loaded: ${companies.length} (WhatsApp mapped: ${mappedCount})`);
  console.log(`WhatsApp Webhook path: /webhooks/whatsapp (Graph API: ${graphVer}, configured: ${waReady ? 'yes' : 'no'})`);
});

if (WEBHOOK_PORT && Number.isFinite(WEBHOOK_PORT) && WEBHOOK_PORT > 0) {
  app.webhookOnlyServer.listen(WEBHOOK_PORT, '127.0.0.1', () => {
    console.log(`Webhook-only listener active on http://127.0.0.1:${WEBHOOK_PORT}/webhooks/whatsapp (/staff & /admin NOT exposed here)`);
  });
}

module.exports = { createApp };
