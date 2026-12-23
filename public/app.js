(() => {
  'use strict';

  const slugMatch = window.location.pathname.match(/^\/c\/([a-zA-Z0-9-]+)\/?$/);
  const companySlug = slugMatch ? slugMatch[1].toLowerCase() : 'omran';
  const apiBase = slugMatch ? `/api/c/${encodeURIComponent(companySlug)}` : '/api';

  function getOrCreateSessionId() {
    const key = `omran_chat_sid_${companySlug}`;
    try {
      let existing = window.sessionStorage.getItem(key);
      if (!existing) {
        existing = (window.crypto && window.crypto.randomUUID)
          ? window.crypto.randomUUID()
          : `sid_${Date.now()}_${Math.random().toString(16).slice(2)}`;
        window.sessionStorage.setItem(key, existing);
      }
      return existing;
    } catch {
      return `sid_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    }
  }

  const state = {
    data: null,
    companySlug,
    sessionId: getOrCreateSessionId(),
    lastProjectId: null,
    lastUserQuestion: '',
    history: [], // { role: 'user' | 'bot', text: string, time: string }
    activeFormEl: null
  };

  function getCompanyShortName() {
    return state.data?.company?.shortName || state.data?.company?.name || 'عُمران';
  }

  function getCompanyName() {
    return state.data?.company?.name || 'عُمران للتطوير العقاري';
  }

  const els = {
    brandLink: document.getElementById('brand-link'),
    brandMark: document.getElementById('brand-mark'),
    heroTitle: document.getElementById('hero-title'),
    chatAvatar: document.getElementById('chat-avatar'),
    chatTitle: document.getElementById('chat-title'),
    companyName: document.getElementById('company-name'),
    companyTagline: document.getElementById('company-tagline'),
    disclaimerBar: document.getElementById('disclaimer-bar'),
    projectsContainer: document.getElementById('projects-container'),
    chatMessages: document.getElementById('chat-messages'),
    suggestionsBar: document.getElementById('suggestions-bar'),
    chatForm: document.getElementById('chat-form'),
    chatInput: document.getElementById('chat-input'),
    chatSendBtn: document.getElementById('chat-send-btn'),
    contextPill: document.getElementById('context-pill'),
    headerFollowUpBtn: document.getElementById('header-followup-btn'),
    composerFollowUpBtn: document.getElementById('composer-followup-btn'),
    workspaceGrid: document.querySelector('.workspace-grid'),
    tabChat: document.getElementById('tab-chat'),
    tabProjects: document.getElementById('tab-projects'),
    projectsCount: document.getElementById('projects-count')
  };

  function setMobileView(view) {
    if (!els.workspaceGrid) return;
    els.workspaceGrid.dataset.mobileView = view;
    const isChat = view === 'chat';
    if (els.tabChat) {
      els.tabChat.classList.toggle('is-active', isChat);
      els.tabChat.setAttribute('aria-selected', String(isChat));
    }
    if (els.tabProjects) {
      els.tabProjects.classList.toggle('is-active', !isChat);
      els.tabProjects.setAttribute('aria-selected', String(!isChat));
    }
    if (isChat) {
      scrollToBottom();
    }
  }

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function formatTime(date = new Date()) {
    try {
      return new Intl.DateTimeFormat('ar-EG', { hour: '2-digit', minute: '2-digit' }).format(date);
    } catch {
      return date.toTimeString().slice(0, 5);
    }
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function scrollToBottom() {
    requestAnimationFrame(() => {
      els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
    });
  }

  function updateContextUI() {
    const project = state.data?.projects?.find((p) => p.id === state.lastProjectId);
    if (project) {
      els.contextPill.textContent = `السياق: ${project.name}`;
      els.contextPill.hidden = false;
    } else {
      els.contextPill.hidden = true;
    }

    document.querySelectorAll('.project-card').forEach((card) => {
      card.classList.toggle('is-active', card.dataset.project === state.lastProjectId);
    });
  }

  function renderProjects() {
    const projects = state.data?.projects || [];
    els.projectsContainer.innerHTML = '';

    for (const p of projects) {
      const card = document.createElement('article');
      card.className = 'project-card';
      card.dataset.project = p.id;
      card.innerHTML = `
        <div class="project-header">
          <div>
            <h2 class="project-title">${escapeHtml(p.name)}</h2>
            <div class="project-location">${escapeHtml(p.location)}</div>
          </div>
          <span class="project-badge">${escapeHtml(p.badge || 'مشروع سكني')}</span>
        </div>

        <div class="project-price-row">
          <span class="price-label">الأسعار تبدأ من</span>
          <span class="price-value">${escapeHtml(p.startingPriceLabel)}</span>
        </div>

        <div class="project-specs">
          <div class="spec-item">
            <span class="spec-label">نوع الوحدات</span>
            <span class="spec-val">${escapeHtml(p.unitTypes)}</span>
          </div>
          <div class="spec-item">
            <span class="spec-label">المساحات</span>
            <span class="spec-val">${escapeHtml(p.areaLabel)}</span>
          </div>
          <div class="spec-item">
            <span class="spec-label">المقدم والتقسيط</span>
            <span class="spec-val">مقدم ${escapeHtml(p.downPaymentLabel)} • ${escapeHtml(p.installmentLabel)}</span>
          </div>
          <div class="spec-item">
            <span class="spec-label">التسليم المتوقع</span>
            <span class="spec-val">${escapeHtml(p.delivery)}</span>
          </div>
        </div>

        <div class="project-actions">
          <button type="button" class="btn btn-outline btn-sm" data-ask="احكيلي عن ${escapeHtml(p.name)}">تفاصيل المشروع</button>
          <button type="button" class="btn btn-primary btn-sm" data-followup="${escapeHtml(p.id)}">اطلب معاينة</button>
        </div>
      `;

      card.querySelector('[data-ask]').addEventListener('click', (e) => {
        setMobileView('chat');
        sendMessage(e.currentTarget.dataset.ask);
      });

      card.querySelector('[data-followup]').addEventListener('click', (e) => {
        state.lastProjectId = e.currentTarget.dataset.followup;
        updateContextUI();
        setMobileView('chat');
        openInlineLeadForm();
      });

      // Because .projects-column on tablet uses grid, place cards inside the column properly
      els.projectsContainer.appendChild(card);
    }
  }

  function renderSuggestions() {
    const suggestions = state.data?.company?.quickSuggestions || [];
    els.suggestionsBar.innerHTML = '';

    for (const label of suggestions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = label.includes('موظف') ? 'chip chip-accent' : 'chip';
      btn.textContent = label;
      btn.addEventListener('click', () => sendMessage(label));
      els.suggestionsBar.appendChild(btn);
    }
  }

  function appendMessage(role, text, options = {}) {
    const time = formatTime();
    state.history.push({ role, text, time });

    const row = document.createElement('div');
    row.className = `msg-row is-${role}`;

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    bubble.textContent = text;

    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    meta.textContent = `${role === 'user' ? 'أنت' : `مساعد ${getCompanyShortName()}`} • ${time}`;

    row.appendChild(bubble);
    row.appendChild(meta);

    if (role === 'bot' && options.showFollowUpCta) {
      const ctaBtn = document.createElement('button');
      ctaBtn.type = 'button';
      ctaBtn.className = 'btn btn-outline btn-sm msg-followup-cta';
      ctaBtn.textContent = 'طلب متابعة مع موظف';
      ctaBtn.addEventListener('click', () => openInlineLeadForm());
      row.appendChild(ctaBtn);
    }

    els.chatMessages.appendChild(row);
    if (options.followScroll !== false) scrollToBottom();
  }

  function buildConversationSummary() {
    const recent = state.history
      .slice(-8)
      .map((m) => `${m.role === 'user' ? 'العميل' : 'البوت'}: ${m.text.replace(/\s+/g, ' ').slice(0, 140)}`);
    return recent.join('\n');
  }

  function openInlineLeadForm() {
    if (state.activeFormEl && state.activeFormEl.isConnected) {
      const selectEl = state.activeFormEl.querySelector('select[name="projectId"]');
      if (selectEl && state.lastProjectId) {
        selectEl.value = state.lastProjectId;
      }
      state.activeFormEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      const firstInput = state.activeFormEl.querySelector('input[name="name"]');
      if (firstInput) firstInput.focus();
      return;
    }

    const projects = state.data?.projects || [];
    const optionsHtml = [
      `<option value="">غير محدد / استفسار عام</option>`,
      ...projects.map(
        (p) => `<option value="${escapeHtml(p.id)}" ${p.id === state.lastProjectId ? 'selected' : ''}>${escapeHtml(p.name)} — ${escapeHtml(p.location)}</option>`
      )
    ].join('');

    const formId = `lead-form-${Date.now()}`;
    const card = document.createElement('form');
    card.className = 'inline-form-card';
    card.noValidate = true;
    card.innerHTML = `
      <h3>طلب متابعة أو معاينة</h3>
      <p class="form-desc">سيب بياناتك وهنبعت طلبك فوراً لفريق خدمة العملاء عشان يتواصلوا معاك.</p>

      <div class="form-field">
        <label for="${formId}-name">الاسم بالكامل *</label>
        <input id="${formId}-name" name="name" type="text" autocomplete="name" placeholder="مثال: أحمد محمود" required minlength="2">
      </div>

      <div class="form-field">
        <label for="${formId}-phone">رقم الموبايل *</label>
        <input id="${formId}-phone" name="phone" type="tel" autocomplete="tel" placeholder="مثال: 01012345678" required inputmode="tel" dir="ltr" style="text-align: right;">
      </div>

      <div class="form-field">
        <label for="${formId}-project">المشروع المهتم بيه</label>
        <select id="${formId}-project" name="projectId">
          ${optionsHtml}
        </select>
      </div>

      <label class="checkbox-field" for="${formId}-consent">
        <input id="${formId}-consent" name="consent" type="checkbox" required>
        <span>أوافق على تواصل فريق ${escapeHtml(getCompanyName())} معايا على الرقم ده بخصوص استفساري.</span>
      </label>

      <div class="form-error" role="alert" hidden></div>

      <div class="form-actions">
        <button type="submit" class="btn btn-primary" data-submit>إرسال طلب المتابعة</button>
        <button type="button" class="btn btn-outline" data-cancel>إلغاء</button>
      </div>
    `;

    const errorBox = card.querySelector('.form-error');
    const submitBtn = card.querySelector('[data-submit]');
    const cancelBtn = card.querySelector('[data-cancel]');

    function showError(msg) {
      errorBox.textContent = msg;
      errorBox.hidden = false;
    }

    function clearError() {
      errorBox.hidden = true;
      errorBox.textContent = '';
    }

    cancelBtn.addEventListener('click', () => {
      card.remove();
      state.activeFormEl = null;
    });

    card.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearError();

      const name = card.elements.name.value.trim();
      const phone = card.elements.phone.value.trim();
      const projectId = card.elements.projectId.value || null;
      const consent = card.elements.consent.checked;

      if (name.length < 2) {
        showError('من فضلك اكتب اسمك بالكامل.');
        card.elements.name.focus();
        return;
      }
      if (phone.replace(/\D/g, '').length < 8) {
        showError('من فضلك اكتب رقم موبايل صحيح.');
        card.elements.phone.focus();
        return;
      }
      if (!consent) {
        showError('لازم تعلم على مربع الموافقة على التواصل عشان نبعت طلبك.');
        card.elements.consent.focus();
        return;
      }

      const projectObj = projects.find((p) => p.id === projectId);
      const payload = {
        name,
        phone,
        consent,
        projectId,
        projectName: projectObj ? projectObj.name : 'غير محدد',
        lastQuestion: state.lastUserQuestion || 'طلب متابعة مباشر',
        summary: buildConversationSummary(),
        sessionId: state.sessionId
      };

      submitBtn.disabled = true;
      submitBtn.textContent = 'جاري الحفظ...';

      try {
        const res = await fetch(`${apiBase}/leads`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => ({}));

        if (!res.ok) {
          throw new Error(data.error || 'تعذّر حفظ الطلب حالياً. بياناتك محفوظة، تقدر تحاول تاني.');
        }

        const confirmCard = document.createElement('div');
        confirmCard.className = 'inline-confirm-card';
        const refShort = String(data.leadId || '').slice(0, 8);
        confirmCard.innerHTML = `
          <strong>تم استلام طلبك بنجاح!</strong>
          <div>شكراً يا ${escapeHtml(name)}. سجلنا طلب المتابعة بخصوص «${escapeHtml(payload.projectName)}» وفريق خدمة العملاء هيتواصل معاك على <span dir="ltr">${escapeHtml(phone)}</span>.</div>
          <div style="margin-top:0.35rem;font-size:0.78rem;opacity:0.85;">رقم الطلب: ${escapeHtml(refShort)} • ${escapeHtml(formatTime())}</div>
        `;
        card.replaceWith(confirmCard);
        state.activeFormEl = null;
        scrollToBottom();
      } catch (err) {
        // Keep all entered data intact for easy retry
        showError(err.message || 'حصلت مشكلة في الاتصال بالسيرفر. بياناتك لسه موجودة، دوس "حاول تاني".');
        submitBtn.disabled = false;
        submitBtn.textContent = 'حاول تاني';
      }
    });

    els.chatMessages.appendChild(card);
    state.activeFormEl = card;
    scrollToBottom();
    card.elements.name.focus();
  }

  function showTyping() {
    const row = document.createElement('div');
    row.className = 'msg-row is-bot';
    row.innerHTML = `
      <div class="msg-bubble typing-bubble">
        <span class="typing-label">مساعد ${escapeHtml(getCompanyShortName())} بيكتب</span>
        <span class="typing-dots" aria-hidden="true">
          <span class="typing-dot"></span>
          <span class="typing-dot"></span>
          <span class="typing-dot"></span>
        </span>
      </div>
    `;
    els.chatMessages.appendChild(row);
    scrollToBottom();
    return row;
  }

  function isNearBottom() {
    const log = els.chatMessages;
    return log.scrollHeight - log.scrollTop - log.clientHeight < 48;
  }

  async function revealReply(text, typingEl) {
    if (reducedMotion.matches || document.hidden) {
      typingEl.remove();
      return isNearBottom();
    }

    const bubble = typingEl.firstElementChild;
    typingEl.setAttribute('aria-hidden', 'true');
    bubble.className = 'msg-bubble is-writing';
    bubble.textContent = '';
    const characters = Array.from(text);
    const duration = Math.min(2400, Math.max(500, characters.length * 11));
    const start = performance.now();

    return new Promise((resolve) => {
      let shown = 0;
      function write(now) {
        const count = Math.min(characters.length, Math.ceil(((now - start) / duration) * characters.length));
        const followScroll = isNearBottom();
        if (count >= characters.length || reducedMotion.matches || document.hidden) {
          typingEl.remove();
          resolve(followScroll);
          return;
        }
        if (count > shown) {
          bubble.textContent += characters.slice(shown, count).join('');
          shown = count;
          if (followScroll) els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
        }
        setTimeout(() => write(performance.now()), 24);
      }
      setTimeout(() => write(performance.now()), 24);
    });
  }

  function setReplyPending(pending) {
    els.chatSendBtn.disabled = pending;
    els.chatSendBtn.textContent = pending ? 'جاري الرد…' : 'إرسال';
    document.querySelectorAll('.chip, .project-card [data-ask]').forEach((button) => {
      button.disabled = pending;
    });
  }

  async function sendMessage(rawText) {
    const text = String(rawText || '').trim();
    if (!text || els.chatSendBtn.disabled) return;

    state.lastUserQuestion = text;
    appendMessage('user', text);
    els.chatInput.value = '';
    els.chatInput.focus();
    setReplyPending(true);

    const typingEl = showTyping();
    const typingStarted = performance.now();

    try {
      const res = await fetch(`${apiBase}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          lastProjectId: state.lastProjectId,
          sessionId: state.sessionId
        })
      });
      const data = await res.json();
      if (!res.ok) {
        typingEl.remove();
        appendMessage('bot', data.error || 'حصل خطأ مؤقت. حاول تبعت سؤالك تاني.', { showFollowUpCta: true });
        return;
      }

      if (data.lastProjectId) {
        state.lastProjectId = data.lastProjectId;
        updateContextUI();
      }

      const wait = 420 - (performance.now() - typingStarted);
      if (wait > 0 && !reducedMotion.matches && !document.hidden) {
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
      const followScroll = await revealReply(data.reply, typingEl);
      appendMessage('bot', data.reply, {
        followScroll,
        showFollowUpCta: !data.openLeadForm && data.showFollowUpButton
      });

      if (data.openLeadForm) {
        openInlineLeadForm();
      }
    } catch {
      typingEl.remove();
      appendMessage('bot', 'معلش، في مشكلة في الاتصال بالسيرفر دلوقتي. حاول تاني بعد ثواني أو اطلب متابعة.', {
        showFollowUpCta: true
      });
    } finally {
      setReplyPending(false);
    }
  }

  async function init() {
    try {
      const res = await fetch(`${apiBase}/data`);
      if (!res.ok) {
        throw new Error('الشركة غير موجودة');
      }
      state.data = await res.json();

      const company = state.data.company || {};
      const badgeLetter = company.badgeLetter || (company.shortName || company.name || 'ع').slice(0, 1);
      const shortName = company.shortName || company.name || 'عُمران';
      if (company.name) {
        els.companyName.textContent = company.name;
        document.title = `${company.name} — المساعد العقاري`;
      }
      if (els.brandLink) els.brandLink.href = slugMatch ? `/c/${encodeURIComponent(companySlug)}` : '/';
      if (els.brandMark) els.brandMark.textContent = badgeLetter;
      if (els.chatAvatar) els.chatAvatar.textContent = badgeLetter;
      if (els.chatTitle) els.chatTitle.textContent = `مساعد ${shortName} الذكي`;
      if (els.heroTitle) els.heroTitle.textContent = `أهلاً بيك في مساعد ${shortName} العقاري`;
      if (company.tagline) els.companyTagline.textContent = company.tagline;
      if (company.disclaimer) els.disclaimerBar.textContent = company.disclaimer;
      const firstProj = state.data.projects?.[0];
      if (firstProj && els.chatInput) {
        els.chatInput.placeholder = `اكتب سؤالك (مثال: فين ${firstProj.name}؟)`;
      }

      renderProjects();
      renderSuggestions();
      if (els.projectsCount && state.data.projects) {
        const arabicDigits = ['٠','١','٢','٣','٤','٥','٦','٧','٨','٩'];
        els.projectsCount.textContent = String(state.data.projects.length).replace(/\d/g, (d) => arabicDigits[Number(d)]);
      }

      appendMessage(
        'bot',
        company.welcomeMessage || `أهلاً بيك في ${getCompanyName()}! تحب تسأل عن إيه؟`
      );
    } catch {
      appendMessage('bot', 'تعذّر تحميل بيانات المشاريع حالياً. من فضلك حدّث الصفحة.');
    }

    els.chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      sendMessage(els.chatInput.value);
    });

    els.headerFollowUpBtn.addEventListener('click', () => {
      setMobileView('chat');
      openInlineLeadForm();
    });
    els.composerFollowUpBtn.addEventListener('click', () => {
      setMobileView('chat');
      openInlineLeadForm();
    });

    if (els.tabChat && els.tabProjects) {
      els.tabChat.addEventListener('click', () => setMobileView('chat'));
      els.tabProjects.addEventListener('click', () => setMobileView('projects'));
    }
  }

  init();
})();
