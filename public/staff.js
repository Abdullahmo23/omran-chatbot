(() => {
  'use strict';

  const state = {
    user: null,
    activeTab: 'leads'
  };

  const els = {
    loginView: document.getElementById('login-view'),
    dashboardView: document.getElementById('dashboard-view'),
    loginForm: document.getElementById('login-form'),
    loginError: document.getElementById('login-error'),
    loginSubmit: document.getElementById('login-submit'),
    logoutBtn: document.getElementById('logout-btn'),
    refreshBtn: document.getElementById('refresh-btn'),
    adminLink: document.getElementById('admin-link'),
    customerLink: document.getElementById('customer-link'),
    staffBrandMark: document.getElementById('staff-brand-mark'),
    staffBrandName: document.getElementById('staff-brand-name'),
    staffUsername: document.getElementById('staff-username'),
    staffCompanyName: document.getElementById('staff-company-name'),
    dashboardTitle: document.getElementById('dashboard-title'),
    statTotal: document.getElementById('stat-total'),
    statNew: document.getElementById('stat-new'),
    statContacted: document.getElementById('stat-contacted'),
    dashboardError: document.getElementById('dashboard-error'),
    leadsContainer: document.getElementById('leads-container'),
    conversationsContainer: document.getElementById('conversations-container'),
    projectsContainer: document.getElementById('staff-projects-container'),
    projectForm: document.getElementById('project-form'),
    tabButtons: Array.from(document.querySelectorAll('.dash-tab')),
    panels: {
      leads: document.getElementById('tab-panel-leads'),
      conversations: document.getElementById('tab-panel-conversations'),
      projects: document.getElementById('tab-panel-projects')
    }
  };

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDateTime(iso) {
    try {
      return new Intl.DateTimeFormat('ar-EG', {
        dateStyle: 'medium',
        timeStyle: 'short'
      }).format(new Date(iso));
    } catch {
      return iso;
    }
  }

  function showError(msg) {
    els.dashboardError.textContent = msg;
    els.dashboardError.hidden = false;
  }

  function clearError() {
    els.dashboardError.hidden = true;
    els.dashboardError.textContent = '';
  }

  function showLogin() {
    state.user = null;
    els.loginView.hidden = false;
    els.dashboardView.hidden = true;
    els.logoutBtn.hidden = true;
    els.adminLink.hidden = true;
  }

  function showDashboard(user) {
    state.user = user;
    els.loginView.hidden = true;
    els.dashboardView.hidden = false;
    els.logoutBtn.hidden = false;
    els.staffUsername.textContent = user.username || '';
    els.staffCompanyName.textContent = user.companyName || '';
    els.staffBrandName.textContent = user.companyName || 'منصة المساعد العقاري';
    els.staffBrandMark.textContent = (user.companyName || 'ع').trim().slice(0, 1);
    els.dashboardTitle.textContent = user.role === 'platform_admin'
      ? 'جميع طلبات المنصة'
      : `لوحة ${user.companyName}`;
    els.adminLink.hidden = user.role !== 'platform_admin';
    if (user.companySlug) {
      els.customerLink.href = user.companySlug === 'omran' ? '/' : `/c/${encodeURIComponent(user.companySlug)}`;
    }
  }

  function switchTab(tab) {
    state.activeTab = tab;
    els.tabButtons.forEach((btn) => btn.classList.toggle('is-active', btn.dataset.tab === tab));
    Object.entries(els.panels).forEach(([key, panel]) => {
      panel.hidden = key !== tab;
    });
    refreshCurrentTab();
  }

  function renderLeads(leads) {
    const total = leads.length;
    const newCount = leads.filter((l) => l.status !== 'contacted').length;
    const contactedCount = leads.filter((l) => l.status === 'contacted').length;

    els.statTotal.textContent = total;
    els.statNew.textContent = newCount;
    els.statContacted.textContent = contactedCount;

    if (leads.length === 0) {
      els.leadsContainer.innerHTML = `
        <div class="empty-state">
          <p style="margin:0;font-weight:700;">مفيش طلبات متابعة لسه</p>
          <p style="margin:0.35rem 0 0;font-size:0.86rem;">أول ما عميل يبعت طلب متابعة من الموقع أو واتساب هيظهر هنا فوراً.</p>
        </div>
      `;
      return;
    }

    els.leadsContainer.innerHTML = '';
    for (const lead of leads) {
      const isContacted = lead.status === 'contacted';
      const isWhatsApp = lead.source === 'whatsapp';
      const sourceLabel = isWhatsApp ? 'واتساب' : 'الموقع';
      const card = document.createElement('article');
      card.className = `lead-card ${isContacted ? 'is-contacted' : 'is-new'}`;
      card.innerHTML = `
        <div class="lead-top">
          <div>
            <h2 class="lead-name">${escapeHtml(lead.name)}</h2>
            <a class="lead-phone" href="tel:${escapeHtml(lead.phone)}">${escapeHtml(lead.phone)}</a>
          </div>
          <div class="lead-badges">
            <span class="source-badge ${isWhatsApp ? 'whatsapp' : 'web'}">${sourceLabel}</span>
            <span class="status-badge ${isContacted ? 'contacted' : 'new'}">
              ${isContacted ? 'تم التواصل' : 'طلب جديد'}
            </span>
          </div>
        </div>

        <div class="lead-meta-row">
          <span><strong>المصدر:</strong> ${sourceLabel}</span>
          <span><strong>المشروع:</strong> ${escapeHtml(lead.projectName || 'غير محدد')}</span>
          <span><strong>وقت الإرسال:</strong> ${escapeHtml(formatDateTime(lead.createdAt))}</span>
          <span><strong>الموافقة على التواصل:</strong> ${lead.consent ? 'موافق' : 'غير محدد'}</span>
        </div>

        <div class="lead-detail-box">
          <strong>آخر سؤال للعميل</strong>
          <span>${escapeHtml(lead.lastQuestion || '—')}</span>
        </div>

        <div class="lead-detail-box">
          <strong>ملخص المحادثة</strong>
          <span>${escapeHtml(lead.summary || '—')}</span>
        </div>

        <div class="lead-actions">
          <button type="button" class="btn btn-sm ${isContacted ? 'btn-outline' : 'btn-primary'}" data-toggle="${escapeHtml(lead.id)}" data-next="${isContacted ? 'new' : 'contacted'}">
            ${isContacted ? 'إرجاع كطلب جديد' : 'تحديد كـ «تم التواصل»'}
          </button>
        </div>
      `;

      card.querySelector('[data-toggle]').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const id = btn.dataset.toggle;
        const nextStatus = btn.dataset.next;
        btn.disabled = true;
        try {
          const res = await fetch(`/api/leads/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: nextStatus })
          });
          if (res.status === 401) return showLogin();
          if (!res.ok) throw new Error('تعذّر تحديث حالة الطلب.');
          await loadLeads();
        } catch (err) {
          showError(err.message);
          btn.disabled = false;
        }
      });

      els.leadsContainer.appendChild(card);
    }
  }

  function renderConversations(conversations) {
    if (conversations.length === 0) {
      els.conversationsContainer.innerHTML = `
        <div class="empty-state">
          <p style="margin:0;font-weight:700;">لا توجد محادثات مسجّلة حتى الآن</p>
        </div>
      `;
      return;
    }
    els.conversationsContainer.innerHTML = '';
    for (const conv of conversations) {
      const isWa = conv.channel === 'whatsapp';
      const card = document.createElement('article');
      card.className = 'lead-card';
      const historyLines = (conv.history || [])
        .map((m) => `${m.role === 'user' ? 'العميل' : 'المساعد'}: ${m.text}`)
        .join('\n');
      card.innerHTML = `
        <div class="lead-top">
          <div>
            <h2 class="lead-name" style="font-size:0.98rem;">عميل: <span dir="ltr">${escapeHtml(conv.customerId)}</span></h2>
          </div>
          <div class="lead-badges">
            <span class="source-badge ${isWa ? 'whatsapp' : 'web'}">${isWa ? 'واتساب' : 'الموقع'}</span>
            ${conv.hasPendingLead ? '<span class="status-badge new">بانتظار موافقة المتابعة</span>' : ''}
          </div>
        </div>
        <div class="lead-meta-row">
          <span><strong>آخر مشروع في السياق:</strong> ${escapeHtml(conv.lastProjectId || 'غير محدد')}</span>
          <span><strong>عدد الرسائل:</strong> ${escapeHtml(conv.messagesCount)}</span>
          <span><strong>آخر تحديث:</strong> ${escapeHtml(formatDateTime(conv.updatedAt))}</span>
        </div>
        <div class="lead-detail-box">
          <strong>سجل المحادثة</strong>
          <span>${escapeHtml(historyLines || '—')}</span>
        </div>
      `;
      els.conversationsContainer.appendChild(card);
    }
  }

  function renderProjects(projects) {
    if (projects.length === 0) {
      els.projectsContainer.innerHTML = `
        <div class="empty-state"><p style="margin:0;font-weight:700;">لا توجد مشاريع بعد</p></div>
      `;
      return;
    }
    els.projectsContainer.innerHTML = '';
    for (const p of projects) {
      const card = document.createElement('article');
      card.className = 'lead-card';
      card.innerHTML = `
        <div class="lead-top">
          <div>
            <h2 class="lead-name">${escapeHtml(p.name)}</h2>
            <div style="font-size:0.86rem;color:var(--text-muted);">${escapeHtml(p.location)} — ${escapeHtml(p.unitTypes)}</div>
          </div>
          <span class="source-badge web">يبدأ من ${escapeHtml(p.startingPriceLabel)}</span>
        </div>
        <div class="lead-meta-row">
          <span><strong>المساحات:</strong> ${escapeHtml(p.areaLabel)}</span>
          <span><strong>المقدم:</strong> ${escapeHtml(p.downPaymentLabel)}</span>
          <span><strong>التقسيط:</strong> ${escapeHtml(p.installmentLabel)}</span>
          <span><strong>التسليم:</strong> ${escapeHtml(p.delivery)}</span>
        </div>
        <div class="lead-actions">
          <button type="button" class="btn btn-outline btn-sm" data-delete-proj="${escapeHtml(p.id)}">حذف المشروع</button>
        </div>
      `;
      card.querySelector('[data-delete-proj]').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const pid = btn.dataset.deleteProj;
        btn.disabled = true;
        try {
          const query = state.user?.role === 'platform_admin' && p.companyId
            ? `?companyId=${encodeURIComponent(p.companyId)}`
            : '';
          const res = await fetch(`/api/projects/${encodeURIComponent(pid)}${query}`, { method: 'DELETE' });
          if (res.status === 401) return showLogin();
          if (!res.ok) throw new Error('تعذّر حذف المشروع.');
          await loadProjects();
        } catch (err) {
          showError(err.message);
          btn.disabled = false;
        }
      });
      els.projectsContainer.appendChild(card);
    }
  }

  async function loadLeads() {
    clearError();
    const res = await fetch('/api/leads');
    if (res.status === 401) return showLogin();
    const data = await res.json();
    if (!res.ok) return showError(data.error || 'تعذّر تحميل الطلبات.');
    renderLeads(Array.isArray(data.leads) ? data.leads : []);
  }

  async function loadConversations() {
    clearError();
    const res = await fetch('/api/conversations');
    if (res.status === 401) return showLogin();
    const data = await res.json();
    if (!res.ok) return showError(data.error || 'تعذّر تحميل المحادثات.');
    renderConversations(Array.isArray(data.conversations) ? data.conversations : []);
  }

  async function loadProjects() {
    clearError();
    const res = await fetch('/api/projects');
    if (res.status === 401) return showLogin();
    const data = await res.json();
    if (!res.ok) return showError(data.error || 'تعذّر تحميل المشاريع.');
    renderProjects(Array.isArray(data.projects) ? data.projects : []);
  }

  async function refreshCurrentTab() {
    try {
      if (state.activeTab === 'leads') await loadLeads();
      else if (state.activeTab === 'conversations') await loadConversations();
      else if (state.activeTab === 'projects') await loadProjects();
    } catch {
      showError('تعذّر الاتصال بالسيرفر.');
    }
  }

  async function checkSession() {
    try {
      const res = await fetch('/api/staff/me');
      if (res.ok) {
        const data = await res.json();
        showDashboard(data);
        await refreshCurrentTab();
        return;
      }
    } catch {
      // fall through
    }
    showLogin();
  }

  els.tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  if (els.projectForm) {
    els.projectForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearError();
      const fd = new FormData(els.projectForm);
      const payload = Object.fromEntries(fd.entries());
      if (state.user?.companyId) payload.companyId = state.user.companyId;
      try {
        const res = await fetch('/api/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return showError(data.error || 'تعذّر حفظ المشروع.');
        els.projectForm.reset();
        await loadProjects();
      } catch {
        showError('تعذّر الاتصال بالسيرفر.');
      }
    });
  }

  els.loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.loginError.hidden = true;
    const username = els.loginForm.username.value.trim();
    const password = els.loginForm.password.value;

    els.loginSubmit.disabled = true;
    els.loginSubmit.textContent = 'جاري الدخول...';

    try {
      const res = await fetch('/api/staff/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        els.loginError.textContent = data.error || 'فشل تسجيل الدخول.';
        els.loginError.hidden = false;
        return;
      }
      els.loginForm.password.value = '';
      showDashboard(data);
      await refreshCurrentTab();
    } catch {
      els.loginError.textContent = 'تعذّر الاتصال بالسيرفر.';
      els.loginError.hidden = false;
    } finally {
      els.loginSubmit.disabled = false;
      els.loginSubmit.textContent = 'تسجيل الدخول';
    }
  });

  els.logoutBtn.addEventListener('click', async () => {
    await fetch('/api/staff/logout', { method: 'POST' }).catch(() => {});
    showLogin();
  });

  els.refreshBtn.addEventListener('click', () => refreshCurrentTab());

  checkSession();
})();
