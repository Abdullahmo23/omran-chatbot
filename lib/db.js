'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DB_VERSION = 1;
const MAX_DEDUP_IDS = 10000;
const DEDUP_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_HISTORY_ITEMS = 12;

const TO_ARABIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];

function toArabicDigits(val) {
  return String(val ?? '')
    .replace('.', '٫')
    .replace(/[0-9]/g, (d) => TO_ARABIC_DIGITS[Number(d)]);
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, salt, expectedHash) {
  if (!salt || !expectedHash) return false;
  const computed = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(String(expectedHash), 'hex');
  if (computed.length !== expected.length) return false;
  return crypto.timingSafeEqual(computed, expected);
}

function readJsonSafe(filePath, fallback) {
  if (!filePath || !fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmpFile = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpFile, filePath);
}

function slugify(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function buildOmranSeed(legacyProjectsData, omranPhoneNumberId) {
  const company = legacyProjectsData?.company || {};
  const projects = Array.isArray(legacyProjectsData?.projects) ? legacyProjectsData.projects : [];

  return {
    company: {
      id: 'omran',
      slug: 'omran',
      name: company.name || 'عُمران للتطوير العقاري',
      shortName: company.shortName || 'عُمران',
      badgeLetter: (company.shortName || company.name || 'ع').trim().slice(0, 1) || 'ع',
      tagline: company.tagline || 'مساعدك العقاري الفوري للاستفسار عن المشاريع والأسعار وطلب المعاينات',
      disclaimer: company.disclaimer || 'تنبيه: دي نسخة ديمو تجريبية، وكل بيانات الشركة والمشاريع والأسعار هنا افتراضية لأغراض العرض فقط.',
      welcomeMessage: company.welcomeMessage || 'أهلاً بيك في عُمران للتطوير العقاري! تحب تسأل عن إيه؟',
      quickSuggestions: Array.isArray(company.quickSuggestions) ? company.quickSuggestions : [],
      whatsappPhoneNumberId: String(omranPhoneNumberId || '').trim(),
      whatsappDisplayNumber: '',
      whatsappWabaId: '',
      whatsappAccessTokenEnv: 'WHATSAPP_ACCESS_TOKEN',
      createdAt: new Date().toISOString()
    },
    projects: projects.map((p) => ({
      ...p,
      companyId: 'omran'
    }))
  };
}

function buildNileSeed(nilePhoneNumberId) {
  return {
    company: {
      id: 'nile',
      slug: 'nile',
      name: 'النيل جاردنز للتطوير العقاري',
      shortName: 'النيل جاردنز',
      badgeLetter: 'ن',
      tagline: 'استفسر عن مشاريع أكتوبر والعلمين الجديدة وأنظمة السداد واحجز معاينتك فوراً',
      disclaimer: 'تنبيه: النيل جاردنز شركة تجريبية ثانية لاختبار تعدد الشركات، وكل بياناتها وأسعارها افتراضية فقط.',
      welcomeMessage: 'أهلاً بيك في النيل جاردنز للتطوير العقاري! أقدر أساعدك تعرف تفاصيل مشروعي «نيل ڤيو أكتوبر» في ٦ أكتوبر و«لاڨون الساحل» في العلمين الجديدة — الأسعار، المساحات، المقدم، التقسيط، ومواعيد التسليم. تحب تبدأ بإيه؟',
      quickSuggestions: [
        'قارن بين المشروعين',
        'معايا ٦ مليون',
        'فين نيل ڤيو أكتوبر؟',
        'المقدم والتقسيط في لاڨون؟',
        'عايز أكلم موظف'
      ],
      whatsappPhoneNumberId: String(nilePhoneNumberId || '').trim(),
      whatsappDisplayNumber: '',
      whatsappWabaId: '',
      whatsappAccessTokenEnv: 'WHATSAPP_ACCESS_TOKEN_NILE',
      createdAt: new Date().toISOString()
    },
    projects: [
      {
        id: 'nile-view',
        companyId: 'nile',
        name: 'نيل ڤيو أكتوبر',
        badge: 'شقق ودوبلكس',
        location: 'السادس من أكتوبر',
        unitTypes: 'شقق فاخرة ودوبلكس من ٣ غرف',
        areaMin: 125,
        areaMax: 220,
        areaLabel: 'من ١٢٥ لـ٢٢٠ متر مربع',
        startingPriceMillion: 5.5,
        startingPriceLabel: '٥٫٥ مليون جنيه',
        downPaymentPercent: 5,
        downPaymentLabel: '٥٪',
        installmentYears: 9,
        installmentLabel: 'حتى ٩ سنين',
        delivery: 'الربع الأول من ٢٠٢٩',
        accent: '#1d4ed8',
        keywords: [
          'نيل ڤيو',
          'نيل فيو',
          'nile view',
          'اكتوبر',
          'أكتوبر',
          '٦ اكتوبر',
          '6 اكتوبر',
          'السادس من اكتوبر',
          'دوبلكس',
          'شقق'
        ]
      },
      {
        id: 'lagoon-coast',
        companyId: 'nile',
        name: 'لاڨون الساحل',
        badge: 'شاليهات وتوين هاوس',
        location: 'العلمين الجديدة',
        unitTypes: 'شاليهات بحرية وتوين هاوس',
        areaMin: 95,
        areaMax: 190,
        areaLabel: 'من ٩٥ لـ١٩٠ متر مربع',
        startingPriceMillion: 6.2,
        startingPriceLabel: '٦٫٢ مليون جنيه',
        downPaymentPercent: 20,
        downPaymentLabel: '٢٠٪',
        installmentYears: 6,
        installmentLabel: 'حتى ٦ سنين',
        delivery: 'الربع الثالث من ٢٠٢٨',
        accent: '#0f766e',
        keywords: [
          'لاڨون',
          'لاجون',
          'لافون',
          'lagoon',
          'الساحل',
          'العلمين',
          'العلمين الجديدة',
          'شاليه',
          'شاليهات',
          'توين هاوس',
          'توين'
        ]
      }
    ]
  };
}

function normalizeProjectInput(input, companyId, existingId = null) {
  const name = String(input.name || '').trim().slice(0, 80);
  const location = String(input.location || '').trim().slice(0, 80);
  const unitTypes = String(input.unitTypes || '').trim().slice(0, 120) || 'وحدات سكنية متنوعة';
  if (name.length < 2) throw new Error('اسم المشروع مطلوب (حرفين على الأقل).');
  if (location.length < 2) throw new Error('موقع المشروع مطلوب.');

  const areaMin = Number(input.areaMin);
  const areaMax = Number(input.areaMax);
  if (!Number.isFinite(areaMin) || areaMin <= 0 || !Number.isFinite(areaMax) || areaMax < areaMin) {
    throw new Error('من فضلك أدخل مساحات صالحة (الحد الأقصى أكبر من أو يساوي الحد الأدنى).');
  }

  const startingPriceMillion = Number(input.startingPriceMillion);
  if (!Number.isFinite(startingPriceMillion) || startingPriceMillion <= 0) {
    throw new Error('من فضلك أدخل سعر بداية صالح بالمليون جنيه.');
  }

  const downPaymentPercent = Number(input.downPaymentPercent);
  if (!Number.isFinite(downPaymentPercent) || downPaymentPercent < 0 || downPaymentPercent > 100) {
    throw new Error('من فضلك أدخل نسبة مقدم بين 0 و100.');
  }

  const installmentYears = Number(input.installmentYears);
  if (!Number.isFinite(installmentYears) || installmentYears < 0 || installmentYears > 30) {
    throw new Error('من فضلك أدخل عدد سنوات تقسيط صالح.');
  }

  const delivery = String(input.delivery || '').trim().slice(0, 80) || 'يُحدد مع فريق المبيعات';
  const id = existingId || slugify(input.id || `${companyId}-${name}`) || `proj-${crypto.randomUUID().slice(0, 8)}`;

  const rawKeywords = Array.isArray(input.keywords)
    ? input.keywords
    : String(input.keywords || '').split(/[,،\n]/);
  const keywords = [...new Set(
    rawKeywords.map((k) => String(k || '').trim()).filter(Boolean)
  )];
  if (keywords.length === 0) {
    keywords.push(name, location);
  }

  return {
    id,
    companyId,
    name,
    badge: String(input.badge || 'مشروع سكني').trim().slice(0, 40),
    location,
    unitTypes,
    areaMin,
    areaMax,
    areaLabel: input.areaLabel
      ? String(input.areaLabel).trim().slice(0, 80)
      : `من ${toArabicDigits(areaMin)} لـ${toArabicDigits(areaMax)} متر مربع`,
    startingPriceMillion,
    startingPriceLabel: input.startingPriceLabel
      ? String(input.startingPriceLabel).trim().slice(0, 80)
      : `${toArabicDigits(startingPriceMillion)} مليون جنيه`,
    downPaymentPercent,
    downPaymentLabel: input.downPaymentLabel
      ? String(input.downPaymentLabel).trim().slice(0, 40)
      : `${toArabicDigits(downPaymentPercent)}٪`,
    installmentYears,
    installmentLabel: input.installmentLabel
      ? String(input.installmentLabel).trim().slice(0, 40)
      : `حتى ${toArabicDigits(installmentYears)} سنين`,
    delivery,
    accent: /^#[0-9a-fA-F]{6}$/.test(String(input.accent || '')) ? String(input.accent) : '#2d6a4f',
    keywords
  };
}

function sanitizeCompanyPublic(company) {
  return {
    id: company.id,
    slug: company.slug,
    name: company.name,
    shortName: company.shortName,
    badgeLetter: company.badgeLetter || (company.shortName || company.name || 'ع').slice(0, 1),
    tagline: company.tagline,
    disclaimer: company.disclaimer,
    welcomeMessage: company.welcomeMessage,
    quickSuggestions: Array.isArray(company.quickSuggestions) ? company.quickSuggestions : []
  };
}

function sanitizeCompanyAdmin(company, state) {
  return {
    ...sanitizeCompanyPublic(company),
    whatsappPhoneNumberId: company.whatsappPhoneNumberId || '',
    whatsappDisplayNumber: company.whatsappDisplayNumber || '',
    whatsappWabaId: company.whatsappWabaId || '',
    whatsappAccessTokenEnv: company.whatsappAccessTokenEnv || '',
    createdAt: company.createdAt,
    projectsCount: state.projects.filter((p) => p.companyId === company.id).length,
    leadsCount: state.leads.filter((l) => l.companyId === company.id).length,
    staffCount: state.staffUsers.filter((u) => u.companyId === company.id).length,
    conversationsCount: Object.values(state.conversations).filter((c) => c.companyId === company.id).length
  };
}

function createDatabase(options = {}) {
  const dataDir = options.dataDir;
  const dbFile = options.dbFile || path.join(dataDir, 'platform-db.json');
  const legacyProjectsFile = options.legacyProjectsFile || path.join(dataDir, 'projects.json');
  const legacyLeadsFile = options.legacyLeadsFile || path.join(dataDir, 'leads.json');
  const legacyDedupFile = options.legacyDedupFile || path.join(dataDir, 'wa-dedup.json');
  const legacySessionsFile = options.legacySessionsFile || path.join(dataDir, 'wa-sessions.json');
  const seedSecondCompany = options.seedSecondCompany !== false;
  const omranPhoneNumberId = options.omranPhoneNumberId ?? process.env.WHATSAPP_OMRAN_PHONE_NUMBER_ID ?? '';
  const nilePhoneNumberId = options.nilePhoneNumberId ?? process.env.WHATSAPP_NILE_PHONE_NUMBER_ID ?? '';
  const nileStaffUser = options.nileStaffUser ?? process.env.NILE_STAFF_USER ?? 'nile_admin';
  const nileStaffPass = options.nileStaffPass ?? process.env.NILE_STAFF_PASS ?? 'nile2026';

  function migrateAndSeed() {
    const legacyProjectsData = readJsonSafe(legacyProjectsFile, { company: {}, projects: [] });
    const legacyLeads = readJsonSafe(legacyLeadsFile, []);
    const legacyDedup = readJsonSafe(legacyDedupFile, {});
    const legacySessions = readJsonSafe(legacySessionsFile, {});

    const omran = buildOmranSeed(legacyProjectsData, omranPhoneNumberId);
    const companies = [omran.company];
    const projects = [...omran.projects];
    const staffUsers = [];

    if (seedSecondCompany) {
      const nile = buildNileSeed(nilePhoneNumberId);
      companies.push(nile.company);
      projects.push(...nile.projects);
      const { salt, hash } = hashPassword(nileStaffPass);
      staffUsers.push({
        id: 'staff-nile-default',
        username: nileStaffUser,
        passwordSalt: salt,
        passwordHash: hash,
        role: 'staff',
        companyId: 'nile',
        displayName: 'فريق مبيعات النيل جاردنز',
        createdAt: new Date().toISOString()
      });
    }

    const migratedLeads = Array.isArray(legacyLeads)
      ? legacyLeads.map((l) => ({
          id: l.id || crypto.randomUUID(),
          companyId: l.companyId || 'omran',
          createdAt: l.createdAt || new Date().toISOString(),
          updatedAt: l.updatedAt || undefined,
          status: l.status === 'contacted' ? 'contacted' : 'new',
          source: l.source === 'whatsapp' ? 'whatsapp' : 'web',
          name: String(l.name || 'عميل').slice(0, 120),
          phone: String(l.phone || '').slice(0, 40),
          consent: l.consent === true,
          projectId: l.projectId || null,
          projectName: String(l.projectName || 'غير محدد').slice(0, 80),
          lastQuestion: String(l.lastQuestion || 'لا يوجد').slice(0, 400),
          summary: String(l.summary || '').slice(0, 1200)
        }))
      : [];

    const processedMessageIds = {};
    if (legacyDedup && typeof legacyDedup === 'object') {
      for (const [id, ts] of Object.entries(legacyDedup)) {
        if (typeof ts === 'number') processedMessageIds[id] = ts;
      }
    }

    const conversations = {};
    if (legacySessions && typeof legacySessions === 'object') {
      for (const [legacyKey, val] of Object.entries(legacySessions)) {
        if (!val || typeof val !== 'object') continue;
        const [phoneNumberId, customerId] = legacyKey.includes('::')
          ? legacyKey.split('::')
          : ['default', legacyKey];
        const newKey = `omran::whatsapp::${phoneNumberId}::${customerId}`;
        conversations[newKey] = {
          companyId: 'omran',
          channel: 'whatsapp',
          phoneNumberId,
          customerId,
          lastProjectId: val.lastProjectId || null,
          history: Array.isArray(val.history) ? val.history.slice(-MAX_HISTORY_ITEMS) : [],
          pendingLead: val.pendingLead || null,
          updatedAt: val.updatedAt || new Date().toISOString()
        };
      }
    }

    return {
      version: DB_VERSION,
      companies,
      projects,
      staffUsers,
      leads: migratedLeads,
      conversations,
      processedMessageIds
    };
  }

  let state;
  if (fs.existsSync(dbFile)) {
    const loaded = readJsonSafe(dbFile, null);
    if (loaded && typeof loaded === 'object' && Array.isArray(loaded.companies)) {
      state = {
        version: DB_VERSION,
        companies: loaded.companies,
        projects: Array.isArray(loaded.projects) ? loaded.projects : [],
        staffUsers: Array.isArray(loaded.staffUsers) ? loaded.staffUsers : [],
        leads: Array.isArray(loaded.leads) ? loaded.leads : [],
        conversations: loaded.conversations && typeof loaded.conversations === 'object' ? loaded.conversations : {},
        processedMessageIds: loaded.processedMessageIds && typeof loaded.processedMessageIds === 'object'
          ? loaded.processedMessageIds
          : {}
      };
      // If env explicitly sets WHATSAPP_OMRAN_PHONE_NUMBER_ID or WHATSAPP_NILE_PHONE_NUMBER_ID
      // and the company record has none yet, populate it safely.
      let dirty = false;
      if (omranPhoneNumberId) {
        const omran = state.companies.find((c) => c.id === 'omran');
        if (omran && !omran.whatsappPhoneNumberId) {
          omran.whatsappPhoneNumberId = String(omranPhoneNumberId).trim();
          dirty = true;
        }
      }
      if (nilePhoneNumberId) {
        const nile = state.companies.find((c) => c.id === 'nile');
        if (nile && !nile.whatsappPhoneNumberId) {
          nile.whatsappPhoneNumberId = String(nilePhoneNumberId).trim();
          dirty = true;
        }
      }
      if (dirty) writeJsonAtomic(dbFile, state);
    } else {
      state = migrateAndSeed();
      writeJsonAtomic(dbFile, state);
    }
  } else {
    state = migrateAndSeed();
    writeJsonAtomic(dbFile, state);
  }

  function save() {
    writeJsonAtomic(dbFile, state);
  }

  function pruneProcessedIds() {
    const now = Date.now();
    const entries = Object.entries(state.processedMessageIds);
    let kept = entries.filter(([, ts]) => typeof ts === 'number' && now - ts <= DEDUP_TTL_MS);
    if (kept.length > MAX_DEDUP_IDS) {
      kept = kept.slice(-MAX_DEDUP_IDS);
    }
    state.processedMessageIds = Object.fromEntries(kept);
  }

  return {
    dbFile,

    // Companies
    listCompaniesAdmin: () => state.companies.map((c) => sanitizeCompanyAdmin(c, state)),
    findCompanyById: (id) => state.companies.find((c) => c.id === String(id || '')) || null,
    findCompanyBySlug: (slug) => state.companies.find((c) => c.slug === String(slug || '').toLowerCase()) || null,
    findCompanyByPhoneNumberId: (phoneNumberId) => {
      const id = String(phoneNumberId || '').trim();
      if (!id) return null;
      return state.companies.find((c) => c.whatsappPhoneNumberId && String(c.whatsappPhoneNumberId).trim() === id) || null;
    },
    getCompanyPublicData: (companyId) => {
      const company = state.companies.find((c) => c.id === String(companyId || ''));
      if (!company) return null;
      return {
        company: sanitizeCompanyPublic(company),
        projects: state.projects
          .filter((p) => p.companyId === company.id)
          .map(({ companyId: _cid, ...rest }) => rest)
      };
    },
    createCompany: (input) => {
      const name = String(input.name || '').trim().slice(0, 100);
      if (name.length < 2) throw new Error('اسم الشركة مطلوب.');
      const slug = slugify(input.slug || input.id || name);
      if (!slug || slug.length < 2) throw new Error('الرابط المختصر (slug) غير صالح. استخدم حروف إنجليزية وأرقام وشرطة.');
      if (state.companies.some((c) => c.slug === slug || c.id === slug)) {
        throw new Error('يوجد شركة أخرى بنفس الرابط المختصر (slug).');
      }
      const phoneNumberId = String(input.whatsappPhoneNumberId || '').trim();
      if (phoneNumberId && state.companies.some((c) => c.whatsappPhoneNumberId === phoneNumberId)) {
        throw new Error('معرّف رقم واتساب (phone_number_id) مرتبط بشركة أخرى بالفعل.');
      }
      const accessTokenEnv = String(input.whatsappAccessTokenEnv || '').trim();
      if (accessTokenEnv && !/^[A-Z_][A-Z0-9_]*$/.test(accessTokenEnv)) {
        throw new Error('اسم متغير التوكن يجب أن يكون بحروف إنجليزية كبيرة وأرقام وشرطة سفلية فقط.');
      }
      const shortName = String(input.shortName || name).trim().slice(0, 40);
      const quickSuggestions = Array.isArray(input.quickSuggestions)
        ? input.quickSuggestions.map((s) => String(s).trim()).filter(Boolean).slice(0, 6)
        : ['قارن بين المشروعين', 'عايز أكلم موظف'];

      const company = {
        id: slug,
        slug,
        name,
        shortName,
        badgeLetter: shortName.slice(0, 1) || 'ش',
        tagline: String(input.tagline || `مساعد ${shortName} العقاري للاستفسار عن المشاريع وطلب المعاينات`).trim().slice(0, 180),
        disclaimer: String(input.disclaimer || 'تنبيه: بيانات هذه الشركة لأغراض العرض والتجربة.').trim().slice(0, 220),
        welcomeMessage: String(input.welcomeMessage || `أهلاً بيك في ${name}! تحب تسأل عن إيه؟`).trim().slice(0, 500),
        quickSuggestions,
        whatsappPhoneNumberId: phoneNumberId,
        whatsappDisplayNumber: String(input.whatsappDisplayNumber || '').trim().slice(0, 40),
        whatsappWabaId: String(input.whatsappWabaId || '').trim().slice(0, 60),
        whatsappAccessTokenEnv: accessTokenEnv,
        createdAt: new Date().toISOString()
      };
      state.companies.push(company);
      save();
      return sanitizeCompanyAdmin(company, state);
    },
    updateCompany: (companyId, input) => {
      const company = state.companies.find((c) => c.id === String(companyId || ''));
      if (!company) return null;

      if (input.whatsappPhoneNumberId !== undefined) {
        const phoneNumberId = String(input.whatsappPhoneNumberId || '').trim();
        if (phoneNumberId && state.companies.some((c) => c.id !== company.id && c.whatsappPhoneNumberId === phoneNumberId)) {
          throw new Error('معرّف رقم واتساب (phone_number_id) مرتبط بشركة أخرى بالفعل.');
        }
        company.whatsappPhoneNumberId = phoneNumberId;
      }
      if (input.whatsappDisplayNumber !== undefined) {
        company.whatsappDisplayNumber = String(input.whatsappDisplayNumber || '').trim().slice(0, 40);
      }
      if (input.whatsappWabaId !== undefined) {
        company.whatsappWabaId = String(input.whatsappWabaId || '').trim().slice(0, 60);
      }
      if (input.whatsappAccessTokenEnv !== undefined) {
        const envName = String(input.whatsappAccessTokenEnv || '').trim();
        if (envName && !/^[A-Z_][A-Z0-9_]*$/.test(envName)) {
          throw new Error('اسم متغير التوكن غير صالح.');
        }
        company.whatsappAccessTokenEnv = envName;
      }
      if (input.name !== undefined && String(input.name).trim().length >= 2) {
        company.name = String(input.name).trim().slice(0, 100);
      }
      if (input.shortName !== undefined && String(input.shortName).trim().length >= 1) {
        company.shortName = String(input.shortName).trim().slice(0, 40);
        company.badgeLetter = company.shortName.slice(0, 1);
      }
      if (input.tagline !== undefined) company.tagline = String(input.tagline).trim().slice(0, 180);
      if (input.welcomeMessage !== undefined) company.welcomeMessage = String(input.welcomeMessage).trim().slice(0, 500);
      if (Array.isArray(input.quickSuggestions)) {
        company.quickSuggestions = input.quickSuggestions.map((s) => String(s).trim()).filter(Boolean).slice(0, 6);
      }
      save();
      return sanitizeCompanyAdmin(company, state);
    },

    // Projects (strictly scoped by companyId)
    listProjectsByCompany: (companyId) =>
      state.projects.filter((p) => p.companyId === String(companyId || '')),
    findProject: (companyId, projectId) =>
      state.projects.find((p) => p.companyId === String(companyId || '') && p.id === String(projectId || '')) || null,
    createProject: (companyId, input) => {
      if (!state.companies.some((c) => c.id === companyId)) {
        throw new Error('الشركة غير موجودة.');
      }
      const project = normalizeProjectInput(input, companyId);
      if (state.projects.some((p) => p.companyId === companyId && p.id === project.id)) {
        project.id = `${project.id}-${crypto.randomBytes(2).toString('hex')}`;
      }
      state.projects.push(project);
      save();
      return project;
    },
    updateProject: (companyId, projectId, input) => {
      const idx = state.projects.findIndex((p) => p.companyId === companyId && p.id === projectId);
      if (idx === -1) return null;
      const merged = { ...state.projects[idx], ...input };
      const updated = normalizeProjectInput(merged, companyId, state.projects[idx].id);
      state.projects[idx] = updated;
      save();
      return updated;
    },
    deleteProject: (companyId, projectId) => {
      const before = state.projects.length;
      state.projects = state.projects.filter((p) => !(p.companyId === companyId && p.id === projectId));
      if (state.projects.length === before) return false;
      save();
      return true;
    },

    // Staff Users
    listStaffByCompany: (companyId) =>
      state.staffUsers
        .filter((u) => u.companyId === companyId)
        .map(({ passwordHash: _h, passwordSalt: _s, ...safe }) => safe),
    createStaffUser: ({ username, password, companyId, displayName }) => {
      const cleanUser = String(username || '').trim();
      if (!/^[a-zA-Z0-9._-]{3,40}$/.test(cleanUser)) {
        throw new Error('اسم المستخدم يجب أن يكون ٣ إلى ٤٠ حرفًا (إنجليزي وأرقام و._-).');
      }
      if (String(password || '').length < 6) {
        throw new Error('كلمة المرور يجب أن تكون ٦ أحرف على الأقل.');
      }
      if (!state.companies.some((c) => c.id === companyId)) {
        throw new Error('الشركة غير موجودة.');
      }
      if (state.staffUsers.some((u) => u.username.toLowerCase() === cleanUser.toLowerCase())) {
        throw new Error('اسم المستخدم مستخدم بالفعل.');
      }
      const { salt, hash } = hashPassword(password);
      const user = {
        id: crypto.randomUUID(),
        username: cleanUser,
        passwordSalt: salt,
        passwordHash: hash,
        role: 'staff',
        companyId,
        displayName: String(displayName || cleanUser).trim().slice(0, 80),
        createdAt: new Date().toISOString()
      };
      state.staffUsers.push(user);
      save();
      const { passwordHash: _h, passwordSalt: _s, ...safe } = user;
      return safe;
    },
    authenticateStaffUser: (username, password) => {
      const cleanUser = String(username || '').trim().toLowerCase();
      const user = state.staffUsers.find((u) => u.username.toLowerCase() === cleanUser);
      if (!user) return null;
      if (!verifyPassword(password, user.passwordSalt, user.passwordHash)) return null;
      return {
        id: user.id,
        username: user.username,
        role: user.role,
        companyId: user.companyId,
        displayName: user.displayName || user.username
      };
    },

    // Leads (strictly scoped by companyId)
    listLeads: (companyId = null) =>
      companyId
        ? state.leads.filter((l) => l.companyId === String(companyId))
        : [...state.leads],
    findLeadById: (leadId) =>
      state.leads.find((l) => l.id === String(leadId || '')) || null,
    createLead: ({
      companyId,
      source = 'web',
      name,
      phone,
      consent = true,
      projectId = null,
      projectName = null,
      lastQuestion = '',
      summary = '',
      conversationKey = null
    }) => {
      const company = state.companies.find((c) => c.id === String(companyId || ''));
      if (!company) throw new Error('الشركة غير موجودة.');

      const projectObj = projectId
        ? state.projects.find((p) => p.companyId === company.id && p.id === String(projectId))
        : null;

      const normalizedSource = source === 'whatsapp' ? 'whatsapp' : 'web';
      const lead = {
        id: crypto.randomUUID(),
        companyId: company.id,
        createdAt: new Date().toISOString(),
        status: 'new',
        source: normalizedSource,
        name: String(name || '').trim().slice(0, 120) || (normalizedSource === 'whatsapp' ? 'عميل واتساب' : 'عميل'),
        phone: String(phone || '').trim().slice(0, 40),
        consent: consent === true,
        projectId: projectObj ? projectObj.id : null,
        projectName: projectObj
          ? projectObj.name
          : (projectName ? String(projectName).slice(0, 80) : 'غير محدد'),
        lastQuestion: String(lastQuestion || '').trim().slice(0, 400) || 'لا يوجد',
        summary: String(summary || '').trim().slice(0, 1200) || 'العميل طلب متابعة من غير رسائل سابقة.',
        ...(conversationKey ? { conversationKey: String(conversationKey) } : {})
      };

      state.leads.unshift(lead);
      save();
      return lead;
    },
    updateLeadStatus: (companyId, leadId, status) => {
      const idx = state.leads.findIndex(
        (l) => l.id === String(leadId || '') && (!companyId || l.companyId === String(companyId))
      );
      if (idx === -1) return null;
      state.leads[idx].status = status === 'contacted' ? 'contacted' : 'new';
      state.leads[idx].updatedAt = new Date().toISOString();
      save();
      return state.leads[idx];
    },
    deleteLead: (companyId, leadId) => {
      const before = state.leads.length;
      state.leads = state.leads.filter(
        (l) => !(l.id === String(leadId || '') && (!companyId || l.companyId === String(companyId)))
      );
      if (state.leads.length === before) return false;
      save();
      return true;
    },

    // Conversations (strictly isolated by companyId + channel + phoneNumberId/web + customerId)
    buildConversationKey: (companyId, channel, channelRef, customerId) =>
      `${companyId}::${channel}::${channelRef || 'default'}::${customerId}`,
    getConversation: (key) => state.conversations[key] || null,
    getOrCreateConversation: ({ companyId, channel, phoneNumberId = 'default', customerId }) => {
      const key = `${companyId}::${channel}::${phoneNumberId || 'default'}::${customerId}`;
      if (!state.conversations[key]) {
        state.conversations[key] = {
          companyId,
          channel,
          phoneNumberId: phoneNumberId || 'default',
          customerId: String(customerId || 'anonymous'),
          lastProjectId: null,
          history: [],
          pendingLead: null,
          updatedAt: new Date().toISOString()
        };
      }
      return { key, conv: state.conversations[key] };
    },
    saveConversation: (key, conv) => {
      if (Array.isArray(conv.history) && conv.history.length > MAX_HISTORY_ITEMS) {
        conv.history = conv.history.slice(-MAX_HISTORY_ITEMS);
      }
      conv.updatedAt = new Date().toISOString();
      state.conversations[key] = conv;
      save();
    },
    listConversations: (companyId = null) =>
      Object.entries(state.conversations)
        .filter(([, conv]) => !companyId || conv.companyId === String(companyId))
        .map(([key, conv]) => ({
          key,
          companyId: conv.companyId,
          channel: conv.channel,
          customerId: conv.customerId,
          lastProjectId: conv.lastProjectId,
          messagesCount: Array.isArray(conv.history) ? conv.history.length : 0,
          history: Array.isArray(conv.history) ? conv.history : [],
          hasPendingLead: Boolean(conv.pendingLead),
          updatedAt: conv.updatedAt
        }))
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))),

    // Deduplication for WhatsApp webhook retries
    hasProcessedMessage: (dedupKey) => Object.prototype.hasOwnProperty.call(state.processedMessageIds, dedupKey),
    markMessageProcessed: (dedupKey) => {
      state.processedMessageIds[dedupKey] = Date.now();
      pruneProcessedIds();
      save();
    }
  };
}

module.exports = {
  DB_VERSION,
  createDatabase,
  hashPassword,
  verifyPassword,
  slugify,
  sanitizeCompanyPublic
};
