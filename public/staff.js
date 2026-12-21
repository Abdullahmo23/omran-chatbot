(() => {
  'use strict';

  const els = {
    loginView: document.getElementById('login-view'),
    dashboardView: document.getElementById('dashboard-view'),
    loginForm: document.getElementById('login-form'),
    loginError: document.getElementById('login-error'),
    loginSubmit: document.getElementById('login-submit'),
    logoutBtn: document.getElementById('logout-btn'),
    refreshBtn: document.getElementById('refresh-btn'),
    staffUsername: document.getElementById('staff-username'),
    statTotal: document.getElementById('stat-total'),
    statNew: document.getElementById('stat-new'),
    statContacted: document.getElementById('stat-contacted'),
    dashboardError: document.getElementById('dashboard-error'),
    leadsContainer: document.getElementById('leads-container')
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

  function showLogin() {
    els.loginView.hidden = false;
    els.dashboardView.hidden = true;
    els.logoutBtn.hidden = true;
  }

  function showDashboard(username) {
    els.loginView.hidden = true;
    els.dashboardView.hidden = false;
    els.logoutBtn.hidden = false;
    els.staffUsername.textContent = username || 'admin';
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
          <p style="margin:0.35rem 0 0;font-size:0.86rem;">أول ما عميل يبعت طلب متابعة من الشات هيظهر هنا فوراً.</p>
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
          els.dashboardError.textContent = err.message;
          els.dashboardError.hidden = false;
          btn.disabled = false;
        }
      });

      els.leadsContainer.appendChild(card);
    }
  }

  async function loadLeads() {
    els.dashboardError.hidden = true;
    try {
      const res = await fetch('/api/leads');
      if (res.status === 401) {
        showLogin();
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذّر تحميل الطلبات.');
      renderLeads(Array.isArray(data.leads) ? data.leads : []);
    } catch (err) {
      els.dashboardError.textContent = err.message || 'تعذّر الاتصال بالسيرفر.';
      els.dashboardError.hidden = false;
    }
  }

  async function checkSession() {
    try {
      const res = await fetch('/api/staff/me');
      if (res.ok) {
        const data = await res.json();
        showDashboard(data.username);
        await loadLeads();
        return;
      }
    } catch {
      // fall through to login
    }
    showLogin();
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
      showDashboard(data.username);
      await loadLeads();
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

  els.refreshBtn.addEventListener('click', () => loadLeads());

  checkSession();
})();
