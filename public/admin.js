(() => {
  'use strict';

  const els = {
    loginView: document.getElementById('admin-login-view'),
    dashboardView: document.getElementById('admin-dashboard-view'),
    loginForm: document.getElementById('admin-login-form'),
    loginError: document.getElementById('admin-login-error'),
    logoutBtn: document.getElementById('admin-logout-btn'),
    refreshBtn: document.getElementById('admin-refresh-btn'),
    errorBox: document.getElementById('admin-error'),
    okBox: document.getElementById('admin-ok'),
    addCompanyForm: document.getElementById('add-company-form'),
    companiesList: document.getElementById('companies-list')
  };

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showMsg(ok, text) {
    els.errorBox.hidden = ok;
    els.okBox.hidden = !ok;
    if (ok) {
      els.okBox.textContent = text;
    } else {
      els.errorBox.textContent = text;
    }
  }

  function showLogin() {
    els.loginView.hidden = false;
    els.dashboardView.hidden = true;
    els.logoutBtn.hidden = true;
  }

  function showDashboard() {
    els.loginView.hidden = true;
    els.dashboardView.hidden = false;
    els.logoutBtn.hidden = false;
  }

  function renderCompanies(companies) {
    els.companiesList.innerHTML = '';
    for (const c of companies) {
      const chatUrl = c.slug === 'omran' ? '/' : `/c/${encodeURIComponent(c.slug)}`;
      const card = document.createElement('article');
      card.className = 'lead-card';
      card.innerHTML = `
        <div class="lead-top">
          <div>
            <h2 class="lead-name">${escapeHtml(c.name)}</h2>
            <div style="font-size:0.84rem;color:var(--text-muted);">
              رابط الشات: <a href="${chatUrl}" target="_blank" rel="noopener" dir="ltr">${escapeHtml(chatUrl)}</a>
            </div>
          </div>
          <div class="lead-badges">
            <span class="source-badge ${c.whatsappPhoneNumberId ? 'whatsapp' : 'web'}">
              ${c.whatsappPhoneNumberId ? 'مربوط برقم واتساب' : 'غير مربوط بواتساب'}
            </span>
          </div>
        </div>

        <div class="lead-meta-row">
          <span><strong>المشاريع:</strong> ${c.projectsCount}</span>
          <span><strong>الطلبات:</strong> ${c.leadsCount}</span>
          <span><strong>المحادثات:</strong> ${c.conversationsCount}</span>
          <span><strong>حسابات الموظفين:</strong> ${c.staffCount}</span>
          <span><strong>متغير التوكن:</strong> <code dir="ltr">${escapeHtml(c.whatsappAccessTokenEnv || 'WHATSAPP_ACCESS_TOKEN')}</code></span>
        </div>

        <form class="compact-grid-form" data-bind-company="${escapeHtml(c.id)}" style="margin-top:0.5rem;">
          <div class="form-field" style="margin-bottom:0;">
            <label>معرّف رقم أعمال واتساب (phone_number_id)</label>
            <input name="whatsappPhoneNumberId" type="text" dir="ltr" value="${escapeHtml(c.whatsappPhoneNumberId || '')}" placeholder="1548730084988182">
          </div>
          <div class="form-field" style="margin-bottom:0;">
            <label>اسم متغير التوكن على السيرفر</label>
            <input name="whatsappAccessTokenEnv" type="text" dir="ltr" value="${escapeHtml(c.whatsappAccessTokenEnv || '')}" placeholder="WHATSAPP_ACCESS_TOKEN">
          </div>
          <div style="display:flex;align-items:flex-end;">
            <button type="submit" class="btn btn-outline btn-sm">حفظ الربط</button>
          </div>
        </form>

        <form class="compact-grid-form" data-add-staff="${escapeHtml(c.id)}" style="margin-top:0.75rem;padding-top:0.75rem;border-top:1px solid var(--border);">
          <div class="form-field" style="margin-bottom:0;">
            <label>إضافة موظف (اسم المستخدم)</label>
            <input name="username" type="text" dir="ltr" required placeholder="sales_user">
          </div>
          <div class="form-field" style="margin-bottom:0;">
            <label>كلمة المرور (٦ أحرف+)</label>
            <input name="password" type="password" dir="ltr" required>
          </div>
          <div style="display:flex;align-items:flex-end;">
            <button type="submit" class="btn btn-primary btn-sm">إضافة موظف</button>
          </div>
        </form>
      `;

      card.querySelector('[data-bind-company]').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const res = await fetch(`/api/admin/companies/${encodeURIComponent(c.id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(Object.fromEntries(fd.entries()))
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return showMsg(false, data.error || 'تعذّر تحديث الربط.');
        showMsg(true, `تم تحديث ربط شركة ${c.name}.`);
        await loadCompanies();
      });

      card.querySelector('[data-add-staff]').addEventListener('submit', async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const fd = new FormData(form);
        const res = await fetch(`/api/admin/companies/${encodeURIComponent(c.id)}/staff`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(Object.fromEntries(fd.entries()))
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return showMsg(false, data.error || 'تعذّر إضافة الموظف.');
        form.reset();
        showMsg(true, `تم إضافة حساب الموظف لشركة ${c.name}.`);
        await loadCompanies();
      });

      els.companiesList.appendChild(card);
    }
  }

  async function loadCompanies() {
    const res = await fetch('/api/admin/companies');
    if (res.status === 401 || res.status === 403) return showLogin();
    const data = await res.json();
    if (!res.ok) return showMsg(false, data.error || 'تعذّر تحميل الشركات.');
    renderCompanies(Array.isArray(data.companies) ? data.companies : []);
  }

  els.addCompanyForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(els.addCompanyForm);
    const res = await fetch('/api/admin/companies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(fd.entries()))
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return showMsg(false, data.error || 'تعذّر إضافة الشركة.');
    els.addCompanyForm.reset();
    showMsg(true, `تم إنشاء شركة ${data.company.name} بنجاح!`);
    await loadCompanies();
  });

  els.loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.loginError.hidden = true;
    const res = await fetch('/api/staff/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: els.loginForm.username.value.trim(),
        password: els.loginForm.password.value
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.role !== 'platform_admin') {
      els.loginError.textContent = data.role && data.role !== 'platform_admin'
        ? 'هذا الحساب خاص بشركة فقط وليس مدير المنصة.'
        : (data.error || 'فشل تسجيل الدخول.');
      els.loginError.hidden = false;
      return;
    }
    els.loginForm.password.value = '';
    showDashboard();
    await loadCompanies();
  });

  els.logoutBtn.addEventListener('click', async () => {
    await fetch('/api/staff/logout', { method: 'POST' }).catch(() => {});
    showLogin();
  });

  els.refreshBtn.addEventListener('click', () => loadCompanies());

  (async () => {
    const res = await fetch('/api/staff/me').catch(() => null);
    if (res && res.ok) {
      const data = await res.json();
      if (data.role === 'platform_admin') {
        showDashboard();
        await loadCompanies();
        return;
      }
    }
    showLogin();
  })();
})();
