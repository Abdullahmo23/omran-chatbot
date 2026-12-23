'use strict';

const ARABIC_DIGITS_MAP = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9'
};

const TO_ARABIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];

function toWesternDigits(str) {
  return String(str || '')
    .replace(/[٠-٩۰-۹]/g, (d) => ARABIC_DIGITS_MAP[d] ?? d)
    .replace(/٫/g, '.')
    .replace(/،/g, ',');
}

function toArabicNumber(num) {
  const formatted = String(num).replace('.', '٫');
  return formatted.replace(/[0-9]/g, (d) => TO_ARABIC_DIGITS[Number(d)]);
}

function formatMillionArabic(value) {
  const rounded = Math.round(value * 100) / 100;
  return `${toArabicNumber(rounded)} مليون جنيه`;
}

function normalizeArabic(text) {
  return toWesternDigits(text)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '') // remove tashkeel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ڤ/g, 'ف')
    .replace(/[^\p{L}\p{N}.\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function includesAny(normText, terms) {
  return terms.some((term) => normText.includes(normalizeArabic(term)));
}

function detectProjects(normText, projects) {
  const matched = [];
  for (const project of projects) {
    const terms = [project.name, project.location, ...(project.keywords || [])];
    if (includesAny(normText, terms)) {
      matched.push(project);
    }
  }
  return matched;
}

function extractBudgetMillion(rawText, normText) {
  const text = toWesternDigits(rawText).toLowerCase();

  // Handle patterns like "5 مليون ونص" / "5 مليون ونصف"
  const millionHalf = text.match(/(\d+(?:\.\d+)?)\s*(?:مليون|ملايين)\s*و\s*نص(?:ف)?/);
  if (millionHalf) {
    return parseFloat(millionHalf[1]) + 0.5;
  }

  // Handle "5 مليون" or "4.8 مليون" or "5m"
  const millionMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(?:مليون|ملايين|مليو|m\b|million)/i);
  if (millionMatch) {
    const val = parseFloat(millionMatch[1].replace(',', '.'));
    if (Number.isFinite(val) && val > 0 && val < 1000) return val;
  }

  // Handle plain large numbers like "5000000" or "4,800,000"
  const bigNumMatches = text.match(/\b\d{1,3}(?:,\d{3}){2}\b|\b\d{6,9}\b/g);
  if (bigNumMatches) {
    for (const m of bigNumMatches) {
      const n = parseFloat(m.replace(/,/g, ''));
      if (Number.isFinite(n) && n >= 500000 && n <= 500000000) {
        return n / 1000000;
      }
    }
  }

  // Handle "معايا 5" or "ميزانيتي 6.5" when context clearly implies budget
  const budgetCue = includesAny(normText, [
    'معايا', 'معايه', 'ميزاني', 'ميزانيتي', 'ميزانيه', 'باجيت', 'budget',
    'في حدود', 'حدود', 'بحدود', 'اقصي', 'معيش غير', 'عندنا'
  ]);
  if (budgetCue) {
    const smallNum = text.match(/(?:معايا|معايه|ميزانيتي|ميزانيه|حدود|budget|عندنا|اقصي)\s*(\d+(?:\.\d+)?)/i);
    if (smallNum) {
      const val = parseFloat(smallNum[1]);
      if (Number.isFinite(val) && val >= 0.5 && val <= 100) return val;
    }
  }

  return null;
}

function buildComparisonReply(projects) {
  if (projects.length < 2) {
    const p = projects[0];
    return `عندنا حالياً مشروع «${p.name}» في ${p.location} (${p.unitTypes})، المساحات ${p.areaLabel}، والأسعار تبدأ من ${p.startingPriceLabel} بمقدم ${p.downPaymentLabel} وتقسيط ${p.installmentLabel}، والتسليم المتوقع ${p.delivery}.`;
  }

  const lines = ['دي مقارنة سريعة بين المشروعين:'];
  for (const p of projects) {
    lines.push(
      `\n• ${p.name} (${p.location})\n` +
      `  - الوحدات: ${p.unitTypes}\n` +
      `  - المساحات: ${p.areaLabel}\n` +
      `  - السعر يبدأ من: ${p.startingPriceLabel}\n` +
      `  - المقدم والتقسيط: مقدم ${p.downPaymentLabel} وتقسيط ${p.installmentLabel}\n` +
      `  - التسليم المتوقع: ${p.delivery}`
    );
  }
  lines.push('\nملحوظة: الأسعار المعروضة أسعار بداية، والسعر النهائي والتوافر بيتأكدوا من فريق المبيعات. تحب نرشحلك الأنسب لميزانيتك أو نحجز لك متابعة؟');
  return lines.join('\n');
}

function buildProjectOverview(p) {
  return [
    `دي أبرز تفاصيل مشروع «${p.name}»:`,
    `• الموقع: ${p.location}`,
    `• نوع الوحدات: ${p.unitTypes}`,
    `• المساحات: ${p.areaLabel}`,
    `• السعر يبدأ من: ${p.startingPriceLabel}`,
    `• السداد: مقدم ${p.downPaymentLabel} وتقسيط ${p.installmentLabel}`,
    `• التسليم المتوقع: ${p.delivery}`,
    `لو تحب تعرف تفاصيل أكتر أو تتأكد من التوافر والسعر النهائي، أقدر أسجلك طلب متابعة مع موظف المبيعات.`
  ].join('\n');
}

function buildBudgetReply(budgetMillion, projects) {
  const sorted = [...projects].sort((a, b) => a.startingPriceMillion - b.startingPriceMillion);
  const matching = sorted.filter((p) => p.startingPriceMillion <= budgetMillion);
  const budgetText = formatMillionArabic(budgetMillion);

  if (matching.length === 0) {
    const lowest = sorted[0];
    const diff = lowest.startingPriceMillion - budgetMillion;
    return {
      reply: `بميزانية ${budgetText}، حالياً أقل سعر بداية عندنا هو في مشروع «${lowest.name}» (${lowest.location}) ويبدأ من ${lowest.startingPriceLabel} — يعني فرق حوالي ${formatMillionArabic(diff)} عن سعر البداية.\n` +
        `لكن السعر النهائي وتوافر الوحدات وخطط السداد المرنة محتاجين تأكيد من فريق المبيعات. تحب تسيب رقمك وموظف يتواصل معاك؟`,
      lastProjectId: lowest.id
    };
  }

  const lines = [`بميزانية ${budgetText}، دي المشاريع اللي أسعار البداية فيها مناسبة لميزانيتك:`];
  for (const p of matching) {
    lines.push(
      `\n• ${p.name} (${p.location}): الأسعار تبدأ من ${p.startingPriceLabel} — ${p.unitTypes}، المساحات ${p.areaLabel}، مقدم ${p.downPaymentLabel} وتقسيط ${p.installmentLabel}، تسليم ${p.delivery}.`
    );
  }

  const higher = sorted.filter((p) => p.startingPriceMillion > budgetMillion);
  if (higher.length > 0) {
    const next = higher[0];
    lines.push(`\nأما «${next.name}» (${next.location}) فأسعاره بتبدأ من ${next.startingPriceLabel} (أعلى من ميزانيتك بحوالي ${formatMillionArabic(next.startingPriceMillion - budgetMillion)}).`);
  }

  lines.push('\nملحوظة مهمة: المقارنة دي على أسعار البداية بس، والسعر النهائي وتوافر الوحدات محتاجين تأكيد من فريق المبيعات. تحب نفتحلك طلب متابعة أو معاينة؟');

  return {
    reply: lines.join('\n'),
    lastProjectId: matching[0].id
  };
}

function answerField(project, intent) {
  switch (intent) {
    case 'location':
      return `مشروع «${project.name}» موجود في ${project.location}. تحب تعرف أسعاره أو المساحات؟`;
    case 'units':
      return `في «${project.name}» (${project.location}) الوحدات المتوفرة كنوع هي: ${project.unitTypes}. المساحات بتبدأ من ${toArabicNumber(project.areaMin)} لـ${toArabicNumber(project.areaMax)} متر مربع. للتأكد من الوحدات المتاحة حالياً محتاجين مراجعة فريق المبيعات.`;
    case 'area':
      return `المساحات في «${project.name}» بتتراوح ${project.areaLabel} (${project.unitTypes}).`;
    case 'price':
      return `الأسعار في «${project.name}» (${project.location}) تبدأ من ${project.startingPriceLabel}. ده سعر البداية فقط، والسعر النهائي وتوافر الوحدات بيتأكدوا مع فريق المبيعات حسب المساحة ونوع الوحدة.`;
    case 'downPayment':
      return `المقدم في «${project.name}» هو ${project.downPaymentLabel} من قيمة الوحدة، وتقدر تقسّط الباقي ${project.installmentLabel}.`;
    case 'installment':
      return `نظام السداد في «${project.name}»: مقدم ${project.downPaymentLabel} وتقسيط ${project.installmentLabel}. لو حابب تعرف تفاصيل خطة السداد النهائية على وحدة معينة، أقدر أعملك طلب متابعة.`;
    case 'delivery':
      return `التسليم المتوقع لمشروع «${project.name}» في ${project.delivery}.`;
    default:
      return buildProjectOverview(project);
  }
}

function answerFieldAllProjects(projects, intent, companyShortName = 'الشركة') {
  const lines = [];
  if (intent === 'location') {
    lines.push(`مواقع مشاريع ${companyShortName}:`);
    for (const p of projects) lines.push(`• ${p.name}: ${p.location}`);
  } else if (intent === 'units') {
    lines.push('أنواع الوحدات في مشاريعنا:');
    for (const p of projects) lines.push(`• ${p.name}: ${p.unitTypes}`);
  } else if (intent === 'area') {
    lines.push('المساحات في مشاريعنا:');
    for (const p of projects) lines.push(`• ${p.name}: ${p.areaLabel}`);
  } else if (intent === 'price') {
    lines.push('أسعار البداية في مشاريعنا:');
    for (const p of projects) lines.push(`• ${p.name} (${p.location}): تبدأ من ${p.startingPriceLabel}`);
    lines.push('ملحوظة: دي أسعار البداية، والسعر النهائي والتوافر بيتأكدوا من فريق المبيعات.');
  } else if (intent === 'downPayment') {
    lines.push('نسبة المقدم في مشاريعنا:');
    for (const p of projects) lines.push(`• ${p.name}: مقدم ${p.downPaymentLabel}`);
  } else if (intent === 'installment') {
    lines.push('أنظمة التقسيط في مشاريعنا:');
    for (const p of projects) lines.push(`• ${p.name}: مقدم ${p.downPaymentLabel} وتقسيط ${p.installmentLabel}`);
  } else if (intent === 'delivery') {
    lines.push('مواعيد التسليم المتوقعة:');
    for (const p of projects) lines.push(`• ${p.name}: ${p.delivery}`);
  }
  lines.push('تحب تركز على مشروع معين منهم؟');
  return lines.join('\n');
}

function formatProjectNames(projects) {
  if (!Array.isArray(projects) || projects.length === 0) return 'مشاريعنا';
  if (projects.length === 1) return `مشروع «${projects[0].name}»`;
  if (projects.length === 2) return `مشروعي «${projects[0].name}» و«${projects[1].name}»`;
  const allButLast = projects.slice(0, -1).map((p) => `«${p.name}»`).join('، ');
  return `مشاريع ${allButLast} و«${projects[projects.length - 1].name}»`;
}

function generateReply(message, lastProjectId, data) {
  const raw = String(message || '').trim();
  const norm = normalizeArabic(raw);
  const projects = data.projects || [];
  const companyName = data.company?.name || 'الشركة العقارية';
  const companyShortName = data.company?.shortName || companyName;
  const projectNamesLabel = formatProjectNames(projects);

  if (!norm) {
    return {
      reply: 'اكتب سؤالك وأنا هرد عليك فوراً بمعلومات مشاريعنا.',
      lastProjectId: lastProjectId || null,
      openLeadForm: false,
      showFollowUpButton: true
    };
  }

  if (projects.length === 0) {
    return {
      reply: `أهلاً بيك في ${companyName}! حالياً لسه بنحدّث بيانات المشاريع. لو تحب أقدر أسجلك طلب متابعة وفريق المبيعات هيتواصل معاك.`,
      lastProjectId: null,
      openLeadForm: includesAny(norm, ['موظف', 'معاينه', 'تواصل', 'حجز', 'متابعه']),
      showFollowUpButton: true
    };
  }

  const matchedProjects = detectProjects(norm, projects);
  const contextProject = matchedProjects.length === 1
    ? matchedProjects[0]
    : (matchedProjects.length === 0 && lastProjectId
      ? projects.find((p) => p.id === lastProjectId) || null
      : null);

  const nextProjectId = matchedProjects.length === 1
    ? matchedProjects[0].id
    : (contextProject ? contextProject.id : (lastProjectId || null));

  // 1. Human handoff / viewing request
  const isHandoff = includesAny(norm, [
    'موظف', 'خدمه عملا', 'خدمه العملا', 'مبيعات', 'سيلز', 'معاينه',
    'معاينات', 'احجز معاينه', 'حجز معاينه', 'اتواصل', 'تواصل', 'كلموني',
    'حد يكلمني', 'اتصل بيا', 'اتصلو بيا', 'عايز اكلم', 'ابغي اكلم',
    'طلب متابعه', 'متابعه', 'سيب رقمي', 'اسيب رقمي', 'رقم تليفون', 'ارقامكم',
    'مكالمه', 'مندوب', 'استشاري', 'مستشار', 'حجز'
  ]);
  if (isHandoff) {
    const projectMention = contextProject ? ` بخصوص «${contextProject.name}»` : '';
    return {
      reply: `أكيد طبعاً! املى البيانات البسيطة دي${projectMention} وهنبعت طلبك لفريق خدمة العملاء عشان يتواصلوا معاك في أقرب وقت.`,
      lastProjectId: nextProjectId,
      openLeadForm: true,
      showFollowUpButton: true
    };
  }

  // 2. Compare intent
  const isCompare = includesAny(norm, [
    'قارن', 'مقارنه', 'الفرق', 'فرق بين', 'ايه الفرق', 'انهي احسن', 'مين احسن',
    'الافضل', 'احسن مشروع', 'المشروعين', 'الاتنين', 'الاثنين', 'قارنلي'
  ]);
  if (isCompare) {
    return {
      reply: buildComparisonReply(projects),
      lastProjectId: nextProjectId,
      openLeadForm: false,
      showFollowUpButton: true
    };
  }

  // 3. Budget intent
  const budgetMillion = extractBudgetMillion(raw, norm);
  if (budgetMillion !== null) {
    const budgetResult = buildBudgetReply(budgetMillion, projects);
    return {
      reply: budgetResult.reply,
      lastProjectId: budgetResult.lastProjectId,
      openLeadForm: false,
      showFollowUpButton: true
    };
  }

  // 4. Availability / live inventory / final price / unconfirmed details
  const isAvailability = includesAny(norm, [
    'متاح', 'متاحه', 'متوفر', 'متوفره', 'توافر', 'فاضي', 'فاضيه', 'وحده جاهزه',
    'وحدات متاحه', 'في شقه', 'فيه شقه', 'في فيلا', 'فيه فيلا', 'دور ارضي',
    'دور متكرر', 'فيو', 'اطلاله', 'لاندسكيب', 'سعر نهائي', 'السعر النهائي',
    'اخر سعر', 'خصم', 'كاش', 'سعر الكاش', 'وديعة', 'صيانه', 'تشطيب', 'جراج',
    'نادي', 'كلوب هاوس', 'موقع علي الخريطه', 'خريطه', 'ماستر بلان', 'بروشور', 'صور', 'فيديو'
  ]);

  if (isAvailability) {
    const projName = contextProject ? ` في مشروع «${contextProject.name}»` : '';
    let prefix = `بالنسبة لتفاصيل التوافر الفعلي أو السعر النهائي أو المواصفات الخاصة${projName}، المعلومة دي مش متاحة عندي في الديمو حالياً.`;
    if (contextProject) {
      prefix += `\nاللي أقدر أأكدهولك من البيانات المتاحة إن «${contextProject.name}» (${contextProject.location}) بيضم ${contextProject.unitTypes} بمساحات ${contextProject.areaLabel}، والأسعار تبدأ من ${contextProject.startingPriceLabel}.`;
    }
    prefix += `\nأنا ما بقدرش أخترع وحدات متاحة أو أسعار نهائية — لو تحب، اعمل طلب متابعة وفريق المبيعات هيرد عليك بالتفاصيل الدقيقة والتوافر الحالي.`;
    return {
      reply: prefix,
      lastProjectId: nextProjectId,
      openLeadForm: false,
      showFollowUpButton: true
    };
  }

  // 5. Greeting
  const isGreeting = includesAny(norm, [
    'اهلا', 'اهلين', 'مرحبا', 'السلام عليكم', 'سلام عليكم', 'ازيك', 'ازي حضرتك',
    'صباح الخير', 'مساء الخير', 'هاي', 'هالو', 'hi', 'hello', 'hey', 'عامل ايه'
  ]);
  if (isGreeting && matchedProjects.length === 0 && norm.length < 30) {
    return {
      reply: `أهلاً بيك في ${companyName}! أقدر أساعدك تعرف الموقع، نوع الوحدات، المساحات، أسعار البداية، المقدم، التقسيط، وموعد التسليم لـ${projectNamesLabel}. تحب نبدأ بإيه؟`,
      lastProjectId: nextProjectId,
      openLeadForm: false,
      showFollowUpButton: true
    };
  }

  // 6. Specific field intents
  const matchedIntents = [];
  if (includesAny(norm, ['فين', 'مكان', 'موقع', 'عنوان', 'منطقه', 'ناحيه'])) matchedIntents.push('location');
  if (includesAny(norm, ['نوع', 'انواع', 'غرف', 'غرفتين', '3 غرف', 'تلات غرف', 'شقق', 'شقه', 'فيلا', 'فيلات', 'تاون'])) {
    // Only treat as units intent if asking about units, not merely naming the project alone
    if (includesAny(norm, ['نوع', 'انواع', 'فيها ايه', 'فيه ايه', 'عباره عن', 'وحدات', 'غرف', 'غرفتين', 'كم غرفه', 'كام غرفه'])) {
      matchedIntents.push('units');
    }
  }
  if (includesAny(norm, ['مساح', 'متر', 'حجم', 'كام متر', 'مقاس'])) matchedIntents.push('area');
  if (includesAny(norm, ['سعر', 'اسعار', 'بكام', 'كام', 'يبدا', 'تبدا', 'فلوس', 'تمن', 'ثمن', 'تكلف'])) {
    // Avoid capturing "المقدم كام" as price
    const isDownPayOrInstallOrDelivery = includesAny(norm, ['مقدم', 'تقسيط', 'قسط', 'تسليم', 'استلام', 'متر', 'سنين']);
    if (!isDownPayOrInstallOrDelivery || includesAny(norm, ['سعر', 'اسعار', 'بكام', 'تمن', 'ثمن'])) {
      matchedIntents.push('price');
    }
  }
  if (includesAny(norm, ['مقدم', 'دفعه', 'هندفع كام الاول', 'الدفعه الاولي'])) matchedIntents.push('downPayment');
  if (includesAny(norm, ['تقسيط', 'قسط', 'سنين', 'سنه', 'سداد', 'انظمه', 'نظام', 'تسهيلات', 'اقساط'])) matchedIntents.push('installment');
  if (includesAny(norm, ['تسليم', 'استلام', 'امتي', 'موعد', 'تاريخ', 'هستلم'])) matchedIntents.push('delivery');

  // Remove duplicate intents
  const uniqueIntents = [...new Set(matchedIntents)];

  // If user asked about a specific project + multiple fields (or one field)
  if (uniqueIntents.length > 0) {
    if (matchedProjects.length >= 2) {
      return {
        reply: uniqueIntents.map((intent) => answerFieldAllProjects(matchedProjects, intent, companyShortName)).join('\n\n'),
        lastProjectId: nextProjectId,
        openLeadForm: false,
        showFollowUpButton: true
      };
    }

    if (contextProject) {
      const parts = uniqueIntents.map((intent) => answerField(contextProject, intent));
      return {
        reply: parts.join('\n'),
        lastProjectId: contextProject.id,
        openLeadForm: false,
        showFollowUpButton: true
      };
    }

    // No project in context yet -> answer for all projects
    return {
      reply: uniqueIntents.map((intent) => answerFieldAllProjects(projects, intent, companyShortName)).join('\n\n'),
      lastProjectId: nextProjectId,
      openLeadForm: false,
      showFollowUpButton: true
    };
  }

  // 7. User just mentioned a project name
  if (matchedProjects.length === 1) {
    return {
      reply: buildProjectOverview(matchedProjects[0]),
      lastProjectId: matchedProjects[0].id,
      openLeadForm: false,
      showFollowUpButton: true
    };
  }

  if (matchedProjects.length >= 2) {
    return {
      reply: buildComparisonReply(matchedProjects),
      lastProjectId: nextProjectId,
      openLeadForm: false,
      showFollowUpButton: true
    };
  }

  // 8. List all projects
  if (includesAny(norm, ['مشاريع', 'مشروعات', 'عندكم ايه', 'ايه اللي عندكم', 'المتاح', 'عرض'])) {
    return {
      reply: buildComparisonReply(projects),
      lastProjectId: nextProjectId,
      openLeadForm: false,
      showFollowUpButton: true
    };
  }

  // 9. Unknown info fallback
  return {
    reply: `المعلومة دي مش موجودة عندي حالياً في بيانات ${companyShortName}. أقدر أساعدك في الموقع، أنواع الوحدات، المساحات، أسعار البداية، المقدم، التقسيط، وموعد التسليم لـ${projectNamesLabel}. لو حابب تتأكد من سؤالك مع فريق خدمة العملاء، اضغط على «طلب متابعة» وهيتواصلوا معاك.`,
    lastProjectId: nextProjectId,
    openLeadForm: false,
    showFollowUpButton: true
  };
}

module.exports = {
  generateReply,
  toWesternDigits,
  normalizeArabic
};
