/**
 * KART. — Main Application Controller
 * Manages Auth, Planning Mode, Live Shopping Mode, Real-Time Budget HUD,
 * Purchase History Analytics, Account Settings & Firebase Cloud Connection.
 */
(function () {
  'use strict';

  const V = window.KartValidators;
  const Store = window.KartStore;

  let adapter = Store.initStore();
  let unsubscribeAuth = null;
  let unsubscribeRealtime = null;

  const state = {
    user: null,
    profile: null,
    session: null,
    history: [],
    activeTab: 'compra',
    listSearch: '',
    listCategoryFilter: 'all',
    groupByCategory: true,
    histSearch: '',
    histFrom: '',
    histTo: '',
    histPreset: 'all',
    pendingDuplicateDraft: null,
    checkoffContext: null,
    editingItemId: null,
    activeReceiptId: null,
    confirmCallback: null
  };

  // =========================================================================
  // DOM Helpers
  // =========================================================================

  function $(id) {
    return document.getElementById(id);
  }

  function showToast(message, type) {
    const container = $('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = 'toast toast--' + (type || 'success');
    el.textContent = message;
    container.appendChild(el);
    setTimeout(function () {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s ease';
      setTimeout(function () {
        el.remove();
      }, 220);
    }, 3200);
  }

  function setFieldError(inputId, message) {
    const input = $(inputId);
    const errEl = document.querySelector('[data-error-for="' + inputId + '"]');
    if (input) {
      input.classList.toggle('is-invalid', Boolean(message));
      if (message) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
    if (errEl) {
      errEl.textContent = message || '';
    }
  }

  function clearFormErrors(formEl) {
    if (!formEl) return;
    formEl.querySelectorAll('.is-invalid').forEach(function (el) {
      el.classList.remove('is-invalid');
      el.removeAttribute('aria-invalid');
    });
    formEl.querySelectorAll('.field__error').forEach(function (el) {
      el.textContent = '';
    });
    formEl.querySelectorAll('.form-alert').forEach(function (el) {
      el.textContent = '';
      el.classList.add('hidden');
    });
  }

  function showFormAlert(alertId, message) {
    const el = $(alertId);
    if (!el) return;
    if (message) {
      el.textContent = message;
      el.classList.remove('hidden');
    } else {
      el.textContent = '';
      el.classList.add('hidden');
    }
  }

  function openModal(modalId) {
    const el = $(modalId);
    if (!el) return;
    el.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeModal(modalId) {
    const el = $(modalId);
    if (!el) return;
    el.classList.add('hidden');
    const anyOpen = document.querySelector('.modal-backdrop:not(.hidden)');
    if (!anyOpen) {
      document.body.style.overflow = '';
    }
  }

  function openConfirm(title, message, okLabel, onConfirm, isDanger) {
    $('confirm-title').textContent = title;
    $('confirm-message').textContent = message;
    const okBtn = $('btn-confirm-ok');
    okBtn.textContent = okLabel || 'Confirmar';
    okBtn.className = isDanger ? 'btn btn--danger-outline' : 'btn btn--dark';
    state.confirmCallback = onConfirm;
    openModal('modal-confirm');
  }

  function currency() {
    return (state.profile && state.profile.currency) || '₡';
  }

  function money(val) {
    return V.formatMoney(val, currency());
  }

  // =========================================================================
  // Populate Static Select Options (Units & Categories)
  // =========================================================================

  function populateSelects() {
    const unitSelectIds = ['item-unit', 'unp-unit', 'edit-unit'];
    unitSelectIds.forEach(function (id) {
      const sel = $(id);
      if (!sel) return;
      sel.innerHTML = V.UNITS.map(function (u) {
        return '<option value="' + V.escapeHtml(u.value) + '">' + V.escapeHtml(u.label) + '</option>';
      }).join('');
    });
  }

  function getUserCategories() {
    const list = (state.profile && Array.isArray(state.profile.customCategories)) ? state.profile.customCategories : [];
    return list.slice();
  }

  async function ensureCategorySaved(catName) {
    const clean = V.cleanText(catName || '');
    if (!clean || clean === 'General' || !state.profile || !state.user) return;
    const current = getUserCategories();
    const exists = current.some(function (c) {
      return V.normalizeForComparison(c) === V.normalizeForComparison(clean);
    });
    if (exists) return;
    current.push(clean);
    state.profile.customCategories = current;
    renderSavedCategoriesUI();
    await adapter.saveProfile(state.user.uid, state.profile).catch(function () {});
  }

  async function removeUserCategory(catName) {
    if (!state.profile || !state.user) return;
    const current = getUserCategories().filter(function (c) {
      return V.normalizeForComparison(c) !== V.normalizeForComparison(catName);
    });
    state.profile.customCategories = current;
    renderSavedCategoriesUI();
    await adapter.saveProfile(state.user.uid, state.profile).catch(function () {});
    showToast('Categoría "' + catName + '" eliminada.', 'success');
  }

  function renderSavedCategoriesUI() {
    const cats = getUserCategories();
    const dl = $('user-categories-datalist');
    if (dl) {
      dl.innerHTML = cats
        .map(function (c) {
          return '<option value="' + V.escapeHtml(c) + '"></option>';
        })
        .join('');
    }

    const quick = $('saved-categories-quick');
    if (quick) {
      if (!cats.length) {
        quick.classList.add('hidden');
        quick.innerHTML = '';
      } else {
        quick.classList.remove('hidden');
        quick.innerHTML = cats
          .map(function (c) {
            return (
              '<span class="cat-chip">' +
              '<button type="button" class="cat-chip__pick" data-pick-cat="' +
              V.escapeHtml(c) +
              '">' +
              V.escapeHtml(c) +
              '</button>' +
              '<button type="button" class="cat-chip__del" data-del-cat="' +
              V.escapeHtml(c) +
              '" title="Eliminar categoría" aria-label="Eliminar categoría">×</button>' +
              '</span>'
            );
          })
          .join('');
      }
    }

    const accList = $('account-categories-list');
    if (accList) {
      if (!cats.length) {
        accList.innerHTML = '<span class="muted-copy">Aún no has creado categorías. Escribe una al agregar tu primer producto.</span>';
      } else {
        accList.innerHTML = cats
          .map(function (c) {
            return (
              '<span class="cat-chip">' +
              '<span style="padding:0 4px;">' +
              V.escapeHtml(c) +
              '</span>' +
              '<button type="button" class="cat-chip__del" data-del-cat="' +
              V.escapeHtml(c) +
              '" title="Eliminar categoría" aria-label="Eliminar categoría">×</button>' +
              '</span>'
            );
          })
          .join('');
      }
    }
  }

  // =========================================================================
  // Auth Lifecycle & Account Management
  // =========================================================================

  function bindAuthListener() {
    if (typeof unsubscribeAuth === 'function') {
      unsubscribeAuth();
      unsubscribeAuth = null;
    }
    if (typeof unsubscribeRealtime === 'function') {
      unsubscribeRealtime();
      unsubscribeRealtime = null;
    }

    unsubscribeAuth = adapter.onAuthStateChanged(async function (user) {
      state.user = user;
      if (!user) {
        if (typeof unsubscribeRealtime === 'function') {
          unsubscribeRealtime();
          unsubscribeRealtime = null;
        }
        state.profile = null;
        state.session = null;
        state.history = [];
        $('app-shell').classList.add('hidden');
        $('auth-screen').classList.remove('hidden');
        renderLocalAccountsHint();
        return;
      }

      try {
        const loaded = await adapter.loadAll(user.uid);
        state.profile = loaded.profile;
        state.session = loaded.activeSession;
        state.history = loaded.history || [];

        if (!Array.isArray(state.session.items)) {
          state.session.items = [];
        }

        $('auth-screen').classList.add('hidden');
        $('app-shell').classList.remove('hidden');
        renderAll();

        // Live real-time sync in Firebase Cloud mode
        unsubscribeRealtime = adapter.subscribe(user.uid, {
          onSession: function (remoteSession) {
            state.session = remoteSession;
            renderCompraView();
            updateNavBadges();
          },
          onHistory: function (remoteHistory) {
            state.history = remoteHistory;
            renderHistoryView();
            rebuildAutocompletes();
            updateNavBadges();
          }
        });
      } catch (err) {
        $('app-shell').classList.add('hidden');
        $('auth-screen').classList.remove('hidden');
        showToast(err.message || 'No se pudieron cargar tus datos.', 'error');
      }
    });
  }

  function renderLocalAccountsHint() {
    const hint = $('local-accounts-hint');
    if (!hint) return;
    const accounts = adapter.listLocalAccountSummaries();
    if (!accounts.length) {
      hint.classList.add('hidden');
      hint.innerHTML = '';
      return;
    }
    hint.classList.remove('hidden');
    hint.innerHTML =
      '<span>Cuentas en este equipo:</span>' +
      accounts
        .map(function (acc) {
          return (
            '<button type="button" class="account-chip" data-fill-email="' +
            V.escapeHtml(acc.email) +
            '">' +
            V.escapeHtml(acc.displayName) +
            '</button>'
          );
        })
        .join('');
  }

  function switchAuthTab(tab) {
    document.querySelectorAll('[data-auth-tab]').forEach(function (btn) {
      const active = btn.getAttribute('data-auth-tab') === tab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    $('login-form').classList.toggle('hidden', tab !== 'login');
    $('register-form').classList.toggle('hidden', tab !== 'register');
    clearFormErrors($('login-form'));
    clearFormErrors($('register-form'));
  }

  async function handleLoginSubmit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    clearFormErrors(form);

    const emailRes = V.validateEmail($('login-email').value);
    const pwdVal = $('login-password').value;

    let hasErr = false;
    if (!emailRes.valid) {
      setFieldError('login-email', emailRes.error);
      hasErr = true;
    }
    if (!pwdVal) {
      setFieldError('login-password', 'Ingresa tu contraseña.');
      hasErr = true;
    }
    if (hasErr) return;

    const btn = $('login-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Verificando...';

    try {
      await adapter.signIn(emailRes.value, pwdVal);
      form.reset();
      showToast('Sesión iniciada correctamente.', 'success');
    } catch (err) {
      showFormAlert('login-form-error', err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Entrar a mi lista';
    }
  }

  async function handleRegisterSubmit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    clearFormErrors(form);

    const nameRes = V.validateDisplayName($('reg-name').value);
    const emailRes = V.validateEmail($('reg-email').value);
    const pwdRes = V.validatePassword($('reg-password').value, {
      confirm: $('reg-confirm').value
    });
    const currRes = V.validateCurrency($('reg-currency').value);

    let hasErr = false;
    if (!nameRes.valid) {
      setFieldError('reg-name', nameRes.error);
      hasErr = true;
    }
    if (!emailRes.valid) {
      setFieldError('reg-email', emailRes.error);
      hasErr = true;
    }
    if (!pwdRes.valid) {
      if (pwdRes.error.includes('coinciden')) {
        setFieldError('reg-confirm', pwdRes.error);
      } else {
        setFieldError('reg-password', pwdRes.error);
      }
      hasErr = true;
    }
    if (!currRes.valid) {
      showFormAlert('register-form-error', currRes.error);
      hasErr = true;
    }
    if (hasErr) return;

    const btn = $('register-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Creando cuenta...';

    try {
      await adapter.signUp(emailRes.value, pwdRes.value, nameRes.value, currRes.value);
      form.reset();
      showToast('¡Bienvenido a KART, ' + nameRes.value + '!', 'success');
    } catch (err) {
      showFormAlert('register-form-error', err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Crear mi cuenta';
    }
  }

  // =========================================================================
  // Navigation & Master Render
  // =========================================================================

  function setActiveTab(tab) {
    state.activeTab = tab;
    ['compra', 'historial', 'cuenta'].forEach(function (name) {
      $('view-' + name).classList.toggle('hidden', name !== tab);
    });
    document.querySelectorAll('[data-nav]').forEach(function (el) {
      if (el.classList.contains('topbar__brand') || el.classList.contains('avatar-btn')) return;
      el.classList.toggle('is-active', el.getAttribute('data-nav') === tab);
    });
    if (tab === 'historial') {
      renderHistoryView();
    } else if (tab === 'cuenta') {
      renderAccountView();
    } else {
      renderCompraView();
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function renderAll() {
    renderHeaderUser();
    renderSavedCategoriesUI();
    rebuildAutocompletes();
    updateNavBadges();
    renderCompraView();
    renderHistoryView();
    renderAccountView();
  }

  function renderHeaderUser() {
    if (!state.profile) return;
    const name = state.profile.displayName || 'U';
    const parts = name.trim().split(/\s+/);
    const initials = (parts[0][0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
    $('header-user-initials').textContent = initials;
    $('header-user-btn').title = name + ' (' + state.profile.email + ')';
  }

  function updateNavBadges() {
    const pendingCount = state.session
      ? state.session.items.filter(function (i) {
          return !i.checked;
        }).length
      : 0;
    const histCount = state.history.length;

    const compraBadge = $('nav-badge-compra');
    compraBadge.textContent = String(pendingCount);
    compraBadge.classList.toggle('hidden', pendingCount === 0);

    const histBadge = $('nav-badge-historial');
    histBadge.textContent = String(histCount);
    histBadge.classList.toggle('hidden', histCount === 0);
  }

  // Build smart product & store memory from purchase history
  function getProductMemoryMap() {
    const map = Object.create(null);
    // Iterate oldest -> newest so latest actual price wins
    for (let i = state.history.length - 1; i >= 0; i--) {
      const rec = state.history[i];
      if (!Array.isArray(rec.items)) continue;
      for (let j = 0; j < rec.items.length; j++) {
        const it = rec.items[j];
        const key = V.normalizeForComparison(it.name);
        if (!key) continue;
        map[key] = {
          name: it.name,
          category: it.category,
          unit: it.unit,
          lastPrice:
            typeof it.actualUnitPrice === 'number' && it.actualUnitPrice > 0
              ? it.actualUnitPrice
              : it.estimatedUnitPrice
        };
      }
    }
    return map;
  }

  function rebuildAutocompletes() {
    const prodMap = getProductMemoryMap();
    const prodList = $('past-products-datalist');
    if (prodList) {
      prodList.innerHTML = Object.keys(prodMap)
        .sort()
        .map(function (k) {
          return '<option value="' + V.escapeHtml(prodMap[k].name) + '"></option>';
        })
        .join('');
    }

    const storesSet = new Set();
    state.history.forEach(function (h) {
      if (h.storeName) storesSet.add(h.storeName);
    });
    const storeList = $('past-stores-datalist');
    if (storeList) {
      storeList.innerHTML = Array.from(storesSet)
        .sort()
        .map(function (s) {
          return '<option value="' + V.escapeHtml(s) + '"></option>';
        })
        .join('');
    }
  }

  // =========================================================================
  // Session Persistence Helper
  // =========================================================================

  async function persistSession() {
    if (!state.user || !state.session) return;
    try {
      await adapter.saveActiveSession(state.user.uid, state.session);
    } catch (err) {
      showToast(err.message || 'Error al guardar cambios.', 'error');
    }
  }

  // =========================================================================
  // VIEW 1: MI COMPRA (Budget HUD, Planning & Live Shopping)
  // =========================================================================

  function renderCompraView() {
    if (!state.session) return;
    const sess = state.session;
    const isStarted = Boolean(sess.active) || sess.items.length > 0 || Boolean(sess.budget);
    $('compra-start-screen').classList.toggle('hidden', isStarted);
    $('compra-workspace').classList.toggle('hidden', !isStarted);
    if (!isStarted) {
      $('checkout-dock').classList.add('hidden');
      updateNavBadges();
      return;
    }

    const isShopping = sess.mode === 'shopping';
    const summary = V.computeSessionSummary(sess);

    // Update HUD header & mode switch
    $('hud-list-title').textContent = sess.title;
    $('hud-mode-hint').textContent = isShopping
      ? 'Toca cada producto al meterlo al carrito para tacharlo'
      : 'Prepara tu lista y estimados antes de salir de casa';

    const hudEl = $('budget-hud');
    hudEl.classList.toggle('is-over', summary.isOverBudget);
    hudEl.classList.toggle('is-shopping-mode', isShopping);

    document.querySelectorAll('[data-set-mode]').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-set-mode') === sess.mode);
    });

    $('planning-add-card').classList.toggle('hidden', isShopping);
    $('shopping-mode-bar').classList.toggle('hidden', !isShopping);

    // Update HUD metrics
    $('hud-spent').textContent = money(summary.spent);
    $('hud-spent').className = 'hud-metric__value tabular' + (summary.isOverBudget ? ' is-over' : '');

    if (summary.hasBudget) {
      $('hud-remaining-label').textContent = summary.isOverBudget ? 'Excedido por' : 'Disponible';
      $('hud-remaining').textContent = summary.isOverBudget
        ? '+' + money(summary.overAmount)
        : money(summary.remaining);
      $('hud-remaining').className = 'hud-metric__value tabular is-' + summary.status;
      $('hud-budget').textContent = money(summary.budget);
    } else {
      $('hud-remaining-label').textContent = 'Disponible';
      $('hud-remaining').textContent = '—';
      $('hud-remaining').className = 'hud-metric__value tabular';
      $('hud-budget').textContent = '+ Definir hoy';
    }

    const projEl = $('hud-projected');
    if (summary.projected > 0) {
      projEl.textContent =
        'Proyección: ' +
        money(summary.projected) +
        (summary.unpricedPendingCount > 0 ? ' (+' + summary.unpricedPendingCount + ' sin est.)' : '');
      projEl.classList.toggle('is-over', summary.projectedOver);
    } else {
      projEl.textContent = summary.totalCount > 0 ? 'Sin precios estimados' : 'Lista vacía';
      projEl.classList.remove('is-over');
    }

    // Update Progress bar
    const clampedPct = summary.hasBudget ? Math.min(100, Math.max(0, summary.percentUsed)) : 0;
    const fill = $('hud-progress-fill');
    fill.style.width = clampedPct + '%';
    fill.className = 'progress-fill' + (summary.status !== 'healthy' && summary.status !== 'none' ? ' is-' + summary.status : '');
    $('hud-progress-track').setAttribute('aria-valuenow', String(Math.round(summary.percentUsed)));
    $('hud-percent-text').textContent = summary.hasBudget
      ? summary.percentUsed.toFixed(1) + '% del presupuesto'
      : 'Toca "+ Definir hoy" para ingresar tu presupuesto';
    $('hud-count-text').textContent =
      summary.checkedCount + ' de ' + summary.totalCount + ' artículos tachados';

    // Update Group toggle label
    $('btn-toggle-group').textContent = state.groupByCategory ? 'Por categoría' : 'Orden de lista';

    // Build category filter chips for active items
    renderListCategoryChips(sess.items);

    // Filter items
    const q = V.normalizeForComparison(state.listSearch);
    const filtered = sess.items.filter(function (it) {
      if (state.listCategoryFilter !== 'all' && it.category !== state.listCategoryFilter) return false;
      if (q && !V.normalizeForComparison(it.name).includes(q) && !V.normalizeForComparison(it.category).includes(q)) {
        return false;
      }
      return true;
    });

    const pending = filtered.filter(function (it) {
      return !it.checked;
    });
    const checked = filtered.filter(function (it) {
      return it.checked;
    });

    const hasAnyItems = sess.items.length > 0;
    $('list-empty-state').classList.toggle('hidden', hasAnyItems);
    $('list-toolbar').classList.toggle('hidden', !hasAnyItems);
    $('pending-section').classList.toggle('hidden', !hasAnyItems);
    $('checked-section').classList.toggle('hidden', checked.length === 0);

    $('pending-count-pill').textContent = String(pending.length);
    $('checked-count-pill').textContent = String(checked.length);

    // Calculate visible section subtotals
    const pendingEstCents = pending.reduce(function (acc, it) {
      if (typeof it.estimatedUnitPrice === 'number') {
        return acc + V.toCents(V.computeLineTotal(it.quantity, it.estimatedUnitPrice));
      }
      return acc;
    }, 0);
    $('pending-est-meta').textContent =
      pendingEstCents > 0 ? 'Est. pendientes: ~' + money(V.fromCents(pendingEstCents)) : '';

    const checkedTotalCents = checked.reduce(function (acc, it) {
      const line =
        typeof it.actualLineTotal === 'number'
          ? it.actualLineTotal
          : V.computeLineTotal(it.quantity, it.actualUnitPrice || 0);
      return acc + V.toCents(line);
    }, 0);
    $('checked-total-meta').textContent = checked.length > 0 ? 'Subtotal: ' + money(V.fromCents(checkedTotalCents)) : '';

    renderItemList($('pending-list-container'), pending, false, isShopping);
    renderItemList($('checked-list-container'), checked, true, isShopping);

    // Planning Ready Bar ("Listo, ir a comprar ->")
    const showReadyBar = !isShopping && sess.items.length > 0;
    $('planning-ready-bar').classList.toggle('hidden', !showReadyBar);
    if (showReadyBar) {
      $('planning-ready-text').textContent =
        sess.items.length + (sess.items.length === 1 ? ' producto listo' : ' productos listos') +
        (summary.hasBudget ? ' · Presupuesto ' + money(summary.budget) : '');
    }

    // Sticky Checkout Dock
    const showDock = state.activeTab === 'compra' && summary.checkedCount > 0;
    $('checkout-dock').classList.toggle('hidden', !showDock);
    if (showDock) {
      $('dock-items-label').textContent =
        summary.checkedCount + (summary.checkedCount === 1 ? ' artículo en carrito' : ' artículos en carrito');
      $('dock-total-amount').textContent = money(summary.spent);
    }

    updateNavBadges();
  }

  function renderListCategoryChips(items) {
    const wrap = $('list-category-chips');
    const present = [];
    items.forEach(function (i) {
      const cat = i.category || 'General';
      if (!present.includes(cat)) present.push(cat);
    });

    if (present.length <= 1) {
      state.listCategoryFilter = 'all';
      wrap.classList.add('hidden');
      wrap.innerHTML = '';
      return;
    }

    if (state.listCategoryFilter !== 'all' && !present.includes(state.listCategoryFilter)) {
      state.listCategoryFilter = 'all';
    }

    wrap.classList.remove('hidden');
    wrap.innerHTML =
      '<button type="button" class="chip' +
      (state.listCategoryFilter === 'all' ? ' is-active' : '') +
      '" data-cat-filter="all">Todas (' +
      items.length +
      ')</button>' +
      present
        .map(function (cat) {
          const count = items.filter(function (i) {
            return i.category === cat;
          }).length;
          return (
            '<button type="button" class="chip' +
            (state.listCategoryFilter === cat ? ' is-active' : '') +
            '" data-cat-filter="' +
            V.escapeHtml(cat) +
            '">' +
            V.escapeHtml(cat) +
            ' (' +
            count +
            ')</button>'
          );
        })
        .join('');
  }

  function renderItemList(container, items, isCheckedList, isShopping) {
    if (!items.length) {
      container.innerHTML =
        '<div class="muted-copy" style="padding: 12px 4px;">' +
        (isCheckedList ? 'Aún no has tachado productos.' : 'No hay artículos pendientes con este filtro.') +
        '</div>';
      return;
    }

    if (!isCheckedList && state.groupByCategory && state.listCategoryFilter === 'all') {
      const groups = Object.create(null);
      const order = [];
      items.forEach(function (it) {
        const cat = it.category || 'General';
        if (!groups[cat]) {
          groups[cat] = [];
          order.push(cat);
        }
        groups[cat].push(it);
      });

      const htmlParts = [];
      order.forEach(function (cat) {
        htmlParts.push('<div class="category-group-label">' + V.escapeHtml(cat) + '</div>');
        groups[cat].forEach(function (it) {
          htmlParts.push(buildItemRowHtml(it, isShopping));
        });
      });
      container.innerHTML = htmlParts.join('');
      return;
    }

    container.innerHTML = items
      .map(function (it) {
        return buildItemRowHtml(it, isShopping);
      })
      .join('');
  }

  function buildItemRowHtml(item, isShopping) {
    const qtyLabel = V.formatQuantity(item.quantity, item.unit);
    const estLine =
      typeof item.estimatedUnitPrice === 'number'
        ? V.computeLineTotal(item.quantity, item.estimatedUnitPrice)
        : null;

    let priceColHtml = '';
    let extraBadgeHtml = '';

    if (item.checked) {
      const actualLine =
        typeof item.actualLineTotal === 'number'
          ? item.actualLineTotal
          : V.computeLineTotal(item.quantity, item.actualUnitPrice || 0);

      priceColHtml =
        '<div class="item-price-col">' +
        '<span class="item-price tabular">' +
        (item.isFree ? 'Gratis' : money(actualLine)) +
        '</span>' +
        '<span class="item-price-unit tabular">' +
        (item.isFree ? '$0.00 promo' : money(item.actualUnitPrice || 0) + '/' + V.escapeHtml(item.unit)) +
        '</span>' +
        '</div>';

      if (estLine !== null && !item.isFree) {
        const diffCents = V.toCents(actualLine) - V.toCents(estLine);
        if (diffCents < 0) {
          extraBadgeHtml =
            '<span class="delta-pill delta-pill--saved tabular">−' +
            money(V.fromCents(Math.abs(diffCents))) +
            ' vs est.</span>';
        } else if (diffCents > 0) {
          extraBadgeHtml =
            '<span class="delta-pill delta-pill--over tabular">+' +
            money(V.fromCents(diffCents)) +
            ' vs est.</span>';
        }
      }
    } else if (estLine !== null) {
      priceColHtml =
        '<div class="item-price-col">' +
        '<span class="item-price--est tabular">~' +
        money(estLine) +
        '</span>' +
        '<span class="item-price-unit tabular">' +
        money(item.estimatedUnitPrice) +
        '/' +
        V.escapeHtml(item.unit) +
        '</span>' +
        '</div>';
    } else {
      priceColHtml =
        '<div class="item-price-col"><span class="item-price--none">Sin est.</span></div>';
    }

    const clickableRow = isShopping || item.checked;
    const actionsHtml =
      !item.checked
        ? '<div class="item-actions">' +
          '<button type="button" class="icon-btn" data-edit-item="' +
          V.escapeHtml(item.id) +
          '" title="Editar" aria-label="Editar producto">' +
          '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>' +
          '</button>' +
          '<button type="button" class="icon-btn icon-btn--danger" data-delete-item="' +
          V.escapeHtml(item.id) +
          '" title="Eliminar" aria-label="Eliminar producto">' +
          '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>' +
          '</button>' +
          '</div>'
        : '';

    return (
      '<article class="item-row' +
      (item.checked ? ' is-checked' : '') +
      (clickableRow ? ' is-shopping-clickable' : '') +
      '" data-row-id="' +
      V.escapeHtml(item.id) +
      '">' +
      '<button type="button" class="item-check" data-check-item="' +
      V.escapeHtml(item.id) +
      '" aria-label="' +
      (item.checked ? 'Editar precio o desmarcar' : 'Confirmar precio y tachar') +
      '">' +
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>' +
      '</button>' +
      '<div class="item-main">' +
      '<div class="item-name">' +
      V.escapeHtml(item.name) +
      '</div>' +
      '<div class="item-meta">' +
      '<span class="tabular">' +
      V.escapeHtml(qtyLabel) +
      '</span>' +
      '<span class="item-tag">' +
      V.escapeHtml(item.category) +
      '</span>' +
      extraBadgeHtml +
      '</div>' +
      '</div>' +
      '<div class="item-right">' +
      priceColHtml +
      actionsHtml +
      '</div>' +
      '</article>'
    );
  }

  // =========================================================================
  // Add / Duplicate / Edit / Delete Items
  // =========================================================================

  function hideDuplicateBanner() {
    state.pendingDuplicateDraft = null;
    $('duplicate-banner').classList.add('hidden');
  }

  async function handleAddItemSubmit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    clearFormErrors(form);

    const input = {
      name: $('item-name').value,
      quantity: $('item-qty').value,
      unit: $('item-unit').value,
      category: $('item-category').value,
      estimatedUnitPrice: $('item-est-price').value
    };

    const res = V.validateItemInput(input, state.session.items);
    if (!res.valid) {
      if (res.errors._form) showFormAlert('add-item-form-error', res.errors._form);
      if (res.errors.name) setFieldError('item-name', res.errors.name);
      if (res.errors.quantity) setFieldError('item-qty', res.errors.quantity);
      if (res.errors.category) setFieldError('item-category', res.errors.category);
      if (res.errors.estimatedUnitPrice) setFieldError('item-est-price', res.errors.estimatedUnitPrice);
      return;
    }

    if (res.duplicate) {
      state.pendingDuplicateDraft = { value: res.value, duplicateId: res.duplicate.id };
      const banner = $('duplicate-banner');
      $('duplicate-banner-text').innerHTML =
        'Ya tienes <strong>' +
        V.escapeHtml(res.duplicate.name) +
        '</strong> (' +
        V.escapeHtml(V.formatQuantity(res.duplicate.quantity, res.duplicate.unit)) +
        ') en tu lista.';
      banner.classList.remove('hidden');
      return;
    }

    await commitNewItem(res.value);
    form.reset();
    $('item-qty').value = '1';
    $('item-unit').value = 'u';
    $('item-category').value = '';
    hideDuplicateBanner();
    $('item-name').focus();
  }

  async function commitNewItem(val) {
    await ensureCategorySaved(val.category);
    state.session.active = true;
    const newItem = {
      id: Store.generateId('itm'),
      name: val.name,
      normalizedName: val.normalizedName,
      category: val.category,
      quantity: val.quantity,
      unit: val.unit,
      estimatedUnitPrice: val.estimatedUnitPrice,
      actualUnitPrice: null,
      actualLineTotal: null,
      isFree: false,
      checked: false,
      checkedAt: null
    };
    state.session.items.push(newItem);
    renderCompraView();
    await persistSession();
    showToast('"' + newItem.name + '" agregado a tu lista.', 'success');
  }

  async function handleMergeDuplicate() {
    if (!state.pendingDuplicateDraft) return;
    const draft = state.pendingDuplicateDraft;
    const target = state.session.items.find(function (i) {
      return i.id === draft.duplicateId;
    });
    if (target) {
      const nextQty = V.roundQuantity(target.quantity + draft.value.quantity);
      if (nextQty > V.LIMITS.MAX_QTY) {
        showFormAlert('add-item-form-error', 'La cantidad sumada excede el máximo permitido.');
        return;
      }
      target.quantity = nextQty;
      if (draft.value.estimatedUnitPrice !== null) {
        target.estimatedUnitPrice = draft.value.estimatedUnitPrice;
      }
      if (target.checked && typeof target.actualUnitPrice === 'number') {
        target.actualLineTotal = target.isFree ? 0 : V.computeLineTotal(target.quantity, target.actualUnitPrice);
      }
      renderCompraView();
      await persistSession();
      showToast('Cantidad actualizada en "' + target.name + '".', 'success');
    }
    $('add-item-form').reset();
    $('item-qty').value = '1';
    hideDuplicateBanner();
    $('item-name').focus();
  }

  async function handleForceAddDuplicate() {
    if (!state.pendingDuplicateDraft) return;
    const val = state.pendingDuplicateDraft.value;
    await commitNewItem(val);
    $('add-item-form').reset();
    $('item-qty').value = '1';
    hideDuplicateBanner();
    $('item-name').focus();
  }

  function openEditItemModal(itemId) {
    const item = state.session.items.find(function (i) {
      return i.id === itemId;
    });
    if (!item) return;
    state.editingItemId = itemId;
    clearFormErrors($('edit-item-form'));
    $('edit-name').value = item.name;
    $('edit-qty').value = String(item.quantity);
    $('edit-unit').value = item.unit;
    $('edit-category').value = item.category;
    $('edit-est-price').value = item.estimatedUnitPrice !== null ? String(item.estimatedUnitPrice) : '';
    openModal('modal-edit-item');
    $('edit-name').focus();
  }

  async function handleEditItemSubmit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    clearFormErrors(form);

    const item = state.session.items.find(function (i) {
      return i.id === state.editingItemId;
    });
    if (!item) return;

    const input = {
      name: $('edit-name').value,
      quantity: $('edit-qty').value,
      unit: $('edit-unit').value,
      category: $('edit-category').value,
      estimatedUnitPrice: $('edit-est-price').value
    };

    const res = V.validateItemInput(input, state.session.items, { editingId: item.id });
    if (!res.valid) {
      if (res.errors.name) setFieldError('edit-name', res.errors.name);
      if (res.errors.quantity) setFieldError('edit-qty', res.errors.quantity);
      if (res.errors.estimatedUnitPrice) setFieldError('edit-est-price', res.errors.estimatedUnitPrice);
      return;
    }
    if (res.duplicate) {
      setFieldError('edit-name', 'Ya existe otro artículo llamado "' + res.duplicate.name + '" en tu lista.');
      return;
    }

    await ensureCategorySaved(res.value.category);
    item.name = res.value.name;
    item.normalizedName = res.value.normalizedName;
    item.quantity = res.value.quantity;
    item.unit = res.value.unit;
    item.category = res.value.category;
    item.estimatedUnitPrice = res.value.estimatedUnitPrice;

    closeModal('modal-edit-item');
    renderCompraView();
    await persistSession();
    showToast('Producto actualizado.', 'success');
  }

  async function deleteItemById(itemId) {
    const idx = state.session.items.findIndex(function (i) {
      return i.id === itemId;
    });
    if (idx === -1) return;
    const removed = state.session.items.splice(idx, 1)[0];
    renderCompraView();
    await persistSession();
    showToast('"' + removed.name + '" eliminado.', 'success');
  }

  // =========================================================================
  // Check-Off Modal (Live Price Confirmation + Real-Time Budget Impact)
  // =========================================================================

  function openCheckoffModal(itemId) {
    const item = state.session.items.find(function (i) {
      return i.id === itemId;
    });
    if (!item) return;

    clearFormErrors($('checkoff-form'));
    const unitInfo = V.UNIT_MAP[item.unit] || V.UNIT_MAP.u;
    const defaultPricingMode = 'unit';

    state.checkoffContext = {
      itemId: item.id,
      unit: item.unit,
      discrete: unitInfo.discrete,
      wasChecked: item.checked,
      pricingMode: defaultPricingMode
    };

    $('checkoff-category').textContent = item.category + ' · ' + V.formatQuantity(item.quantity, item.unit);
    $('checkoff-title').textContent = item.name;
    $('checkoff-qty-label').textContent = 'Cantidad (' + item.unit + ')';
    $('checkoff-qty').value = String(item.quantity);
    $('checkoff-is-free').checked = Boolean(item.isFree);
    $('btn-uncheck-item').classList.toggle('hidden', !item.checked);
    $('btn-confirm-checkoff').textContent = item.checked ? 'Actualizar precio' : 'Confirmar y Tachar';

    setCheckoffPricingMode(defaultPricingMode);

    let initialPrice = '';
    if (item.checked) {
      initialPrice = item.isFree ? '0.00' : String(item.actualUnitPrice || 0);
    } else if (typeof item.estimatedUnitPrice === 'number' && item.estimatedUnitPrice > 0) {
      initialPrice = String(item.estimatedUnitPrice);
    }
    $('checkoff-price').value = initialPrice;
    $('checkoff-price').disabled = Boolean(item.isFree);

    updateCheckoffImpactPreview();
    openModal('modal-checkoff');

    setTimeout(function () {
      const priceInput = $('checkoff-price');
      if (!priceInput.disabled) {
        priceInput.focus();
        priceInput.select();
      }
    }, 40);
  }

  function setCheckoffPricingMode(mode) {
    if (!state.checkoffContext) return;
    state.checkoffContext.pricingMode = mode;
    document.querySelectorAll('[data-pricing-mode]').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-pricing-mode') === mode);
    });
    $('checkoff-price-label').textContent =
      mode === 'total'
        ? 'Precio total del artículo (' + currency() + ')'
        : 'Precio por ' + state.checkoffContext.unit + ' (' + currency() + ')';
    updateCheckoffImpactPreview();
  }

  function updateCheckoffImpactPreview() {
    if (!state.checkoffContext || !state.session) return;
    const ctx = state.checkoffContext;
    const summary = V.computeSessionSummary(state.session);
    const currentItem = state.session.items.find(function (i) {
      return i.id === ctx.itemId;
    });

    // Exclude current item's old value if it was already checked
    let baseSpentCents = V.toCents(summary.spent);
    if (currentItem && currentItem.checked) {
      const oldLine =
        typeof currentItem.actualLineTotal === 'number'
          ? currentItem.actualLineTotal
          : V.computeLineTotal(currentItem.quantity, currentItem.actualUnitPrice || 0);
      baseSpentCents -= V.toCents(oldLine);
    }

    const qty = V.parseLocaleNumber($('checkoff-qty').value);
    const price = V.parseLocaleNumber($('checkoff-price').value);
    const isFree = $('checkoff-is-free').checked;

    let lineTotal = 0;
    let computedUnit = 0;
    if (!isFree && !Number.isNaN(qty) && qty > 0 && !Number.isNaN(price) && price >= 0) {
      if (ctx.pricingMode === 'total') {
        lineTotal = V.roundCurrency(price);
        computedUnit = V.roundCurrency(lineTotal / qty);
      } else {
        computedUnit = V.roundCurrency(price);
        lineTotal = V.computeLineTotal(qty, price);
      }
    }

    const newTotalCents = baseSpentCents + V.toCents(lineTotal);
    const budgetCents = summary.hasBudget ? V.toCents(summary.budget) : 0;
    const remCents = budgetCents - newTotalCents;

    $('impact-line-total').textContent = isFree
      ? 'Gratis (' + money(0) + ')'
      : ctx.pricingMode === 'total' && lineTotal > 0
        ? money(lineTotal) + ' (' + money(computedUnit) + '/' + ctx.unit + ')'
        : money(lineTotal);
    $('impact-cart-total').textContent = money(V.fromCents(newTotalCents));

    const remLabel = $('impact-rem-label');
    const remVal = $('impact-remaining');
    if (!summary.hasBudget) {
      remLabel.textContent = 'Presupuesto de hoy';
      remVal.textContent = 'Sin definir';
      remVal.className = 'tabular';
    } else if (remCents < 0) {
      remLabel.textContent = 'Superarás tu presupuesto por';
      remVal.textContent = '+' + money(V.fromCents(Math.abs(remCents)));
      remVal.className = 'tabular is-over';
    } else {
      remLabel.textContent = 'Te quedará del presupuesto';
      remVal.textContent = money(V.fromCents(remCents));
      remVal.className = 'tabular is-healthy';
    }
  }

  async function handleCheckoffSubmit(e) {
    e.preventDefault();
    if (!state.checkoffContext) return;
    clearFormErrors($('checkoff-form'));

    const ctx = state.checkoffContext;
    const res = V.validateCheckOffInput({
      unit: ctx.unit,
      pricingMode: ctx.pricingMode,
      quantity: $('checkoff-qty').value,
      priceInput: $('checkoff-price').value,
      isFree: $('checkoff-is-free').checked
    });

    if (!res.valid) {
      if (res.errors.quantity) setFieldError('checkoff-qty', res.errors.quantity);
      if (res.errors.priceInput) setFieldError('checkoff-price', res.errors.priceInput);
      return;
    }

    const item = state.session.items.find(function (i) {
      return i.id === ctx.itemId;
    });
    if (!item) return;

    item.quantity = res.value.quantity;
    item.isFree = res.value.isFree;
    item.actualUnitPrice = res.value.actualUnitPrice;
    item.actualLineTotal = res.value.actualLineTotal;
    item.checked = true;
    item.checkedAt = new Date().toISOString();

    closeModal('modal-checkoff');
    renderCompraView();
    await persistSession();

    const updatedSummary = V.computeSessionSummary(state.session);
    if (updatedSummary.isOverBudget) {
      showToast('Tachado. Aviso: superaste tu presupuesto por ' + money(updatedSummary.overAmount), 'error');
    } else {
      showToast('"' + item.name + '" en el carrito (' + money(item.actualLineTotal) + ').', 'success');
    }
  }

  async function handleUncheckItem() {
    if (!state.checkoffContext) return;
    const item = state.session.items.find(function (i) {
      return i.id === state.checkoffContext.itemId;
    });
    if (!item) return;
    item.checked = false;
    item.checkedAt = null;
    item.actualUnitPrice = null;
    item.actualLineTotal = null;
    item.isFree = false;

    closeModal('modal-checkoff');
    renderCompraView();
    await persistSession();
    showToast('"' + item.name + '" devuelto a pendientes.', 'success');
  }

  // =========================================================================
  // Unplanned Item Modal (Supermarket Quick Add Straight to Cart)
  // =========================================================================

  function openUnplannedModal() {
    const form = $('unplanned-form');
    form.reset();
    clearFormErrors(form);
    $('unp-qty').value = '1';
    $('unp-unit').value = 'u';
    $('unp-category').value = 'Otros';
    $('unp-price').disabled = false;
    openModal('modal-unplanned');
    setTimeout(function () {
      $('unp-name').focus();
    }, 40);
  }

  async function handleUnplannedSubmit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    clearFormErrors(form);

    const isFree = $('unp-is-free').checked;
    const itemRes = V.validateItemInput(
      {
        name: $('unp-name').value,
        quantity: $('unp-qty').value,
        unit: $('unp-unit').value,
        category: $('unp-category').value,
        estimatedUnitPrice: null
      },
      state.session.items
    );

    const checkRes = V.validateCheckOffInput({
      unit: $('unp-unit').value,
      pricingMode: 'unit',
      quantity: $('unp-qty').value,
      priceInput: $('unp-price').value,
      isFree: isFree
    });

    let hasErr = false;
    if (itemRes.errors.name) {
      setFieldError('unp-name', itemRes.errors.name);
      hasErr = true;
    }
    if (itemRes.errors._form) {
      showToast(itemRes.errors._form, 'error');
      hasErr = true;
    }
    if (!checkRes.valid) {
      if (checkRes.errors.quantity) setFieldError('unp-qty', checkRes.errors.quantity);
      if (checkRes.errors.priceInput) setFieldError('unp-price', checkRes.errors.priceInput);
      hasErr = true;
    }
    if (hasErr || !itemRes.valid) return;

    await ensureCategorySaved(itemRes.value.category);
    state.session.active = true;
    const newItem = {
      id: Store.generateId('itm'),
      name: itemRes.value.name,
      normalizedName: itemRes.value.normalizedName,
      category: itemRes.value.category,
      quantity: checkRes.value.quantity,
      unit: itemRes.value.unit,
      estimatedUnitPrice: null,
      actualUnitPrice: checkRes.value.actualUnitPrice,
      actualLineTotal: checkRes.value.actualLineTotal,
      isFree: checkRes.value.isFree,
      checked: true,
      checkedAt: new Date().toISOString()
    };

    state.session.items.push(newItem);
    closeModal('modal-unplanned');
    renderCompraView();
    await persistSession();
    showToast('"' + newItem.name + '" sumado al carrito (' + money(newItem.actualLineTotal) + ').', 'success');
  }

  // =========================================================================
  // Edit Session (Title & Budget)
  // =========================================================================

  function openSessionModal(focusBudget) {
    clearFormErrors($('session-form'));
    $('sess-title').value = state.session.title;
    $('sess-budget').value = state.session.budget ? String(state.session.budget) : '';
    openModal('modal-session');
    setTimeout(function () {
      const target = focusBudget ? $('sess-budget') : $('sess-title');
      target.focus();
      target.select();
    }, 40);
  }

  async function handleSessionSubmit(e) {
    e.preventDefault();
    clearFormErrors(e.currentTarget);

    const titleRes = V.validateListTitle($('sess-title').value);
    const budgetRes = V.validateBudget($('sess-budget').value);

    let hasErr = false;
    if (!titleRes.valid) {
      setFieldError('sess-title', titleRes.error);
      hasErr = true;
    }
    if (!budgetRes.valid) {
      setFieldError('sess-budget', budgetRes.error);
      hasErr = true;
    }
    if (hasErr) return;

    state.session.title = titleRes.value;
    state.session.budget = budgetRes.value;
    closeModal('modal-session');
    renderCompraView();
    await persistSession();
    showToast('Presupuesto y lista actualizados.', 'success');
  }

  // =========================================================================
  // Finalize Purchase & Save to History
  // =========================================================================

  function openFinalizeModal() {
    const summary = V.computeSessionSummary(state.session);
    if (summary.checkedCount === 0) {
      showToast('Tacha al menos 1 artículo antes de finalizar.', 'error');
      return;
    }

    clearFormErrors($('finalize-form'));
    $('fin-spent').textContent = money(summary.spent);
    $('fin-budget').textContent = summary.hasBudget ? money(summary.budget) : 'Sin definir';

    const diffLabel = $('fin-diff-label');
    const diffVal = $('fin-diff');
    if (!summary.hasBudget) {
      diffLabel.textContent = 'Balance';
      diffVal.textContent = '—';
      diffVal.className = 'tabular';
    } else if (summary.isOverBudget) {
      diffLabel.textContent = 'Excedido sobre presupuesto';
      diffVal.textContent = '+' + money(summary.overAmount);
      diffVal.className = 'tabular is-over';
    } else {
      diffLabel.textContent = 'Ahorro bajo presupuesto';
      diffVal.textContent = money(summary.remaining);
      diffVal.className = 'tabular is-healthy';
    }

    $('fin-title').value = state.session.title;
    $('fin-store').value = '';
    $('fin-date').value = Store.todayISO();

    const pendingWrap = $('fin-pending-choice');
    if (summary.pendingCount > 0) {
      pendingWrap.classList.remove('hidden');
      $('fin-pending-msg').textContent =
        'Te quedaron ' +
        summary.pendingCount +
        (summary.pendingCount === 1 ? ' artículo sin tachar.' : ' artículos sin tachar.');
      const keepRadio = document.querySelector('input[name="pendingAction"][value="keep"]');
      if (keepRadio) keepRadio.checked = true;
    } else {
      pendingWrap.classList.add('hidden');
    }

    openModal('modal-finalize');
  }

  async function handleFinalizeSubmit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    clearFormErrors(form);

    const pendingActionEl = document.querySelector('input[name="pendingAction"]:checked');
    const keepPending = !pendingActionEl || pendingActionEl.value === 'keep';

    const res = V.validateFinalizePurchase(
      {
        title: $('fin-title').value,
        storeName: $('fin-store').value,
        date: $('fin-date').value,
        keepPending: keepPending
      },
      state.session
    );

    if (!res.valid) {
      if (res.errors._form) showFormAlert('finalize-form-error', res.errors._form);
      if (res.errors.title) setFieldError('fin-title', res.errors.title);
      if (res.errors.storeName) setFieldError('fin-store', res.errors.storeName);
      if (res.errors.date) setFieldError('fin-date', res.errors.date);
      return;
    }

    const summary = V.computeSessionSummary(state.session);
    const boughtItems = state.session.items.filter(function (i) {
      return i.checked;
    });
    const pendingItems = state.session.items.filter(function (i) {
      return !i.checked;
    });

    const purchaseRecord = {
      title: res.value.title,
      storeName: res.value.storeName,
      dateISO: res.value.date,
      completedAt: res.value.date + 'T' + new Date().toISOString().slice(11),
      budget: summary.budget,
      totalSpent: summary.spent,
      totalSavedOrOver: summary.remaining,
      itemsBoughtCount: boughtItems.length,
      itemsPendingCount: pendingItems.length,
      items: boughtItems.map(function (it) {
        return {
          name: it.name,
          category: it.category,
          quantity: it.quantity,
          unit: it.unit,
          estimatedUnitPrice: it.estimatedUnitPrice,
          actualUnitPrice: it.actualUnitPrice,
          actualLineTotal: it.actualLineTotal,
          isFree: Boolean(it.isFree)
        };
      }),
      pendingItemsSnapshot: pendingItems.map(function (it) {
        return {
          name: it.name,
          category: it.category,
          quantity: it.quantity,
          unit: it.unit,
          estimatedUnitPrice: it.estimatedUnitPrice
        };
      })
    };

    const btn = $('btn-submit-finalize');
    btn.disabled = true;
    btn.textContent = 'Guardando...';

    try {
      const saved = await adapter.addPurchase(state.user.uid, purchaseRecord);
      // Avoid duplicate if Firebase onSnapshot already inserted it
      if (
        !state.history.some(function (h) {
          return h.id === saved.id;
        })
      ) {
        state.history.unshift(saved);
      }

      const nextSession = Store.createDefaultSession();
      if (res.value.keepPending && pendingItems.length > 0) {
        nextSession.items = pendingItems.map(function (it) {
          return Object.assign({}, it, {
            id: Store.generateId('itm'),
            checked: false,
            checkedAt: null,
            actualUnitPrice: null,
            actualLineTotal: null,
            isFree: false
          });
        });
      }

      state.session = nextSession;
      await persistSession();

      closeModal('modal-finalize');
      rebuildAutocompletes();
      renderAll();
      showToast('Compra guardada (' + money(summary.spent) + ').', 'success');
      openReceiptModal(saved.id);
    } catch (err) {
      showFormAlert('finalize-form-error', err.message || 'No se pudo guardar la compra.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Guardar compra';
    }
  }

  // =========================================================================
  // VIEW 2: HISTORIAL DE COMPRAS & ANALYTICS
  // =========================================================================

  function getFilteredHistory() {
    const q = V.normalizeForComparison(state.histSearch);
    return state.history.filter(function (rec) {
      const d = (rec.dateISO || '').slice(0, 10);
      if (state.histFrom && d < state.histFrom) return false;
      if (state.histTo && d > state.histTo) return false;
      if (q) {
        const titleMatch = V.normalizeForComparison(rec.title).includes(q);
        const storeMatch = V.normalizeForComparison(rec.storeName || '').includes(q);
        const itemMatch =
          Array.isArray(rec.items) &&
          rec.items.some(function (it) {
            return V.normalizeForComparison(it.name).includes(q);
          });
        if (!titleMatch && !storeMatch && !itemMatch) return false;
      }
      return true;
    });
  }

  function renderHistoryView() {
    const rangeCheck = V.validateDateRange(state.histFrom, state.histTo);
    showFormAlert('hist-date-error', rangeCheck.valid ? '' : rangeCheck.error);
    if (!rangeCheck.valid) return;

    const list = getFilteredHistory();

    // Compute KPIs in integer cents
    let totalSpentCents = 0;
    let totalBalanceCents = 0;
    list.forEach(function (r) {
      totalSpentCents += V.toCents(r.totalSpent || 0);
      totalBalanceCents += V.toCents(typeof r.totalSavedOrOver === 'number' ? r.totalSavedOrOver : (r.budget || 0) - (r.totalSpent || 0));
    });

    const count = list.length;
    const avgCents = count > 0 ? Math.round(totalSpentCents / count) : 0;

    $('hist-kpi-spent').textContent = money(V.fromCents(totalSpentCents));
    $('hist-kpi-count').textContent = String(count);
    $('hist-kpi-avg').textContent = money(V.fromCents(avgCents));

    const balEl = $('hist-kpi-balance');
    const balVal = V.fromCents(totalBalanceCents);
    balEl.textContent = (balVal > 0 ? '+' : '') + money(balVal);
    balEl.className =
      'kpi-card__value tabular' + (totalBalanceCents > 0 ? ' is-positive' : totalBalanceCents < 0 ? ' is-negative' : '');

    renderHistoryAnalytics(list);

    const timeline = $('history-timeline');
    const empty = $('history-empty-state');

    if (list.length === 0) {
      timeline.innerHTML = '';
      empty.classList.remove('hidden');
      $('history-empty-title').textContent =
        state.history.length > 0 ? 'Sin resultados para este filtro' : 'Sin compras registradas';
      $('history-empty-desc').textContent =
        state.history.length > 0
          ? 'Prueba ajustando las fechas o el texto de búsqueda.'
          : 'Cuando finalices tu primera compra en "Mi Compra", aparecerá aquí organizada por fecha.';
      return;
    }

    empty.classList.add('hidden');

    // Group by Month-Year
    const monthNames = [
      'Enero',
      'Febrero',
      'Marzo',
      'Abril',
      'Mayo',
      'Junio',
      'Julio',
      'Agosto',
      'Septiembre',
      'Octubre',
      'Noviembre',
      'Diciembre'
    ];
    const shortMonths = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];

    const groups = [];
    const groupMap = Object.create(null);

    list.forEach(function (rec) {
      const dateStr = (rec.dateISO || Store.todayISO()).slice(0, 10);
      const parts = dateStr.split('-').map(Number);
      const key = parts[0] + '-' + String(parts[1]).padStart(2, '0');
      if (!groupMap[key]) {
        groupMap[key] = {
          key: key,
          label: (monthNames[parts[1] - 1] || '') + ' ' + parts[0],
          totalCents: 0,
          records: []
        };
        groups.push(groupMap[key]);
      }
      groupMap[key].totalCents += V.toCents(rec.totalSpent || 0);
      groupMap[key].records.push(rec);
    });

    timeline.innerHTML = groups
      .map(function (g) {
        const cardsHtml = g.records
          .map(function (rec) {
            const parts = (rec.dateISO || Store.todayISO()).slice(0, 10).split('-').map(Number);
            const day = String(parts[2] || 1).padStart(2, '0');
            const mon = shortMonths[(parts[1] || 1) - 1] || '';
            const diff = typeof rec.totalSavedOrOver === 'number' ? rec.totalSavedOrOver : (rec.budget || 0) - (rec.totalSpent || 0);
            const isOver = diff < 0;

            return (
              '<button type="button" class="history-card" data-open-receipt="' +
              V.escapeHtml(rec.id) +
              '">' +
              '<div class="history-card__left">' +
              '<div class="date-badge"><span class="date-badge__day tabular">' +
              day +
              '</span><span class="date-badge__mon">' +
              mon +
              '</span></div>' +
              '<div class="history-card__info">' +
              '<div class="history-card__title">' +
              V.escapeHtml(rec.title) +
              '</div>' +
              '<div class="history-card__meta">' +
              (rec.storeName ? V.escapeHtml(rec.storeName) + ' · ' : '') +
              rec.itemsBoughtCount +
              (rec.itemsBoughtCount === 1 ? ' artículo' : ' artículos') +
              ' · Presup. ' +
              money(rec.budget) +
              '</div>' +
              '</div>' +
              '</div>' +
              '<div class="history-card__right">' +
              '<span class="history-card__total tabular">' +
              money(rec.totalSpent) +
              '</span>' +
              '<span class="badge ' +
              (isOver ? 'badge--red' : 'badge--green') +
              ' tabular">' +
              (isOver ? '+' + money(Math.abs(diff)) + ' sobre' : 'Ahorraste ' + money(diff)) +
              '</span>' +
              '</div>' +
              '</button>'
            );
          })
          .join('');

        return (
          '<section class="month-group">' +
          '<div class="month-group__head">' +
          '<span>' +
          V.escapeHtml(g.label) +
          '</span>' +
          '<span class="tabular">' +
          g.records.length +
          (g.records.length === 1 ? ' compra' : ' compras') +
          ' · ' +
          money(V.fromCents(g.totalCents)) +
          '</span>' +
          '</div>' +
          cardsHtml +
          '</section>'
        );
      })
      .join('');
  }

  function formatLocalDateISO(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function applyHistoryPreset(preset) {
    state.histPreset = preset;
    const today = new Date();
    const toStr = Store.todayISO();
    let fromStr = '';

    if (preset === 'month') {
      fromStr = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-01';
    } else if (preset === '30d') {
      const d = new Date(today);
      d.setDate(d.getDate() - 30);
      fromStr = formatLocalDateISO(d);
    } else if (preset === '90d') {
      const d = new Date(today);
      d.setDate(d.getDate() - 90);
      fromStr = formatLocalDateISO(d);
    }

    state.histFrom = fromStr;
    state.histTo = preset === 'all' ? '' : toStr;
    $('hist-from').value = state.histFrom;
    $('hist-to').value = state.histTo;

    document.querySelectorAll('[data-hist-range]').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-hist-range') === preset);
    });
    renderHistoryView();
  }

  function renderHistoryAnalytics(list) {
    const wrap = $('history-analytics');
    if (!wrap) return;
    if (!list.length) {
      wrap.classList.add('hidden');
      return;
    }

    const catTotals = Object.create(null);
    const prodTotals = Object.create(null);
    let grandCents = 0;

    list.forEach(function (rec) {
      (rec.items || []).forEach(function (it) {
        const sub =
          typeof it.actualLineTotal === 'number'
            ? it.actualLineTotal
            : V.computeLineTotal(it.quantity, it.actualUnitPrice || 0);
        const cents = V.toCents(sub);
        if (cents <= 0) return;
        grandCents += cents;

        const cat = it.category || 'General';
        catTotals[cat] = (catTotals[cat] || 0) + cents;

        const pKey = V.normalizeForComparison(it.name);
        if (!prodTotals[pKey]) {
          prodTotals[pKey] = { name: it.name, cents: 0, count: 0 };
        }
        prodTotals[pKey].cents += cents;
        prodTotals[pKey].count += 1;
      });
    });

    if (grandCents <= 0) {
      wrap.classList.add('hidden');
      return;
    }
    wrap.classList.remove('hidden');

    const topCats = Object.keys(catTotals)
      .map(function (k) {
        return { name: k, cents: catTotals[k] };
      })
      .sort(function (a, b) {
        return b.cents - a.cents;
      })
      .slice(0, 5);

    const maxCat = topCats[0] ? topCats[0].cents : 1;
    $('analytics-top-categories').innerHTML = topCats
      .map(function (c) {
        const pct = Math.round((c.cents / grandCents) * 100);
        const barW = Math.max(6, Math.round((c.cents / maxCat) * 100));
        return (
          '<div class="analytics-row">' +
          '<div class="analytics-row__head">' +
          '<span class="analytics-row__name">' +
          V.escapeHtml(c.name) +
          '</span>' +
          '<span class="analytics-row__val tabular">' +
          money(V.fromCents(c.cents)) +
          ' (' +
          pct +
          '%)</span>' +
          '</div>' +
          '<div class="analytics-bar-track"><div class="analytics-bar-fill" style="width:' +
          barW +
          '%"></div></div>' +
          '</div>'
        );
      })
      .join('');

    const topProds = Object.keys(prodTotals)
      .map(function (k) {
        return prodTotals[k];
      })
      .sort(function (a, b) {
        return b.cents - a.cents;
      })
      .slice(0, 5);

    const maxProd = topProds[0] ? topProds[0].cents : 1;
    $('analytics-top-products').innerHTML = topProds
      .map(function (p) {
        const barW = Math.max(6, Math.round((p.cents / maxProd) * 100));
        return (
          '<div class="analytics-row">' +
          '<div class="analytics-row__head">' +
          '<span class="analytics-row__name">' +
          V.escapeHtml(p.name) +
          ' <span style="color:#8e8e98;font-weight:500;">(' +
          p.count +
          'x)</span></span>' +
          '<span class="analytics-row__val tabular">' +
          money(V.fromCents(p.cents)) +
          '</span>' +
          '</div>' +
          '<div class="analytics-bar-track"><div class="analytics-bar-fill" style="width:' +
          barW +
          '%"></div></div>' +
          '</div>'
        );
      })
      .join('');
  }

  function openReceiptModal(purchaseId) {
    const rec = state.history.find(function (h) {
      return h.id === purchaseId;
    });
    if (!rec) return;
    state.activeReceiptId = purchaseId;

    $('receipt-title').textContent = 'Factura · ' + rec.title;
    $('receipt-meta').textContent =
      rec.dateISO + (rec.storeName ? ' · ' + rec.storeName : '') + ' · ' + rec.itemsBoughtCount + ' artículos';

    const hasBudget = typeof rec.budget === 'number' && rec.budget > 0;
    const diff = hasBudget
      ? typeof rec.totalSavedOrOver === 'number'
        ? rec.totalSavedOrOver
        : rec.budget - rec.totalSpent
      : 0;
    const isOver = hasBudget && diff < 0;
    const timeLabel = rec.completedAt && rec.completedAt.length >= 16 ? rec.completedAt.slice(11, 16) : '';

    const rowsHtml = (rec.items || [])
      .map(function (it) {
        const sub =
          typeof it.actualLineTotal === 'number'
            ? it.actualLineTotal
            : V.computeLineTotal(it.quantity, it.actualUnitPrice || 0);
        return (
          '<tr>' +
          '<td class="tabular">' +
          V.escapeHtml(V.formatQuantity(it.quantity, it.unit)) +
          '</td>' +
          '<td>' +
          V.escapeHtml(it.name) +
          '<div style="font-size:10.5px;color:#71717a;">[' +
          V.escapeHtml(it.category || 'General') +
          ']</div></td>' +
          '<td class="tabular">' +
          (it.isFree ? '0.00' : money(it.actualUnitPrice || 0)) +
          '</td>' +
          '<td class="tabular">' +
          (it.isFree ? money(0) : money(sub)) +
          '</td>' +
          '</tr>'
        );
      })
      .join('');

    const budgetLinesHtml = hasBudget
      ? '<div class="receipt-paper__total-row"><span>PRESUPUESTO</span><span class="tabular">' +
        money(rec.budget) +
        '</span></div>' +
        '<div class="receipt-paper__total-row"><span>' +
        (isOver ? 'EXCEDIDO POR' : 'AHORRO') +
        '</span><span class="tabular">' +
        (isOver ? '+' + money(Math.abs(diff)) : money(diff)) +
        '</span></div>'
      : '';

    $('receipt-body').innerHTML =
      '<div class="receipt-paper">' +
      '<div class="receipt-paper__header">' +
      '<div class="receipt-paper__brand">KART<span>.</span></div>' +
      '<div class="receipt-paper__sub">COMPROBANTE DE COMPRA</div>' +
      '</div>' +
      '<div class="receipt-paper__meta">' +
      '<div><strong>FECHA:</strong> ' +
      V.escapeHtml(rec.dateISO) +
      (timeLabel ? ' ' + V.escapeHtml(timeLabel) : '') +
      '</div>' +
      '<div><strong>TIENDA:</strong> ' +
      V.escapeHtml(rec.storeName || 'Supermercado') +
      '</div>' +
      '<div><strong>COMPRA:</strong> ' +
      V.escapeHtml(rec.title) +
      '</div>' +
      '<div><strong>ARTÍCULOS:</strong> ' +
      rec.itemsBoughtCount +
      '</div>' +
      '</div>' +
      '<table class="receipt-paper__table"><thead><tr><th>CANT</th><th>DESCRIPCIÓN</th><th>P.UNIT</th><th>TOTAL</th></tr></thead><tbody>' +
      rowsHtml +
      '</tbody></table>' +
      '<div class="receipt-paper__totals">' +
      '<div class="receipt-paper__total-row receipt-paper__total-row--grand"><span>TOTAL PAGADO</span><span class="tabular">' +
      money(rec.totalSpent) +
      '</span></div>' +
      budgetLinesHtml +
      '</div>' +
      '<div class="receipt-paper__footer">' +
      'Generado con KART. · ' +
      V.escapeHtml((state.profile && state.profile.displayName) || '') +
      '</div>' +
      '</div>';

    openModal('modal-receipt');
  }

  function handleReuseReceipt() {
    const rec = state.history.find(function (h) {
      return h.id === state.activeReceiptId;
    });
    if (!rec) return;

    const doLoad = async function () {
      const clonedItems = (rec.items || []).map(function (it) {
        return {
          id: Store.generateId('itm'),
          name: it.name,
          normalizedName: V.normalizeForComparison(it.name),
          category: V.CATEGORIES.includes(it.category) ? it.category : 'Otros',
          quantity: it.quantity,
          unit: V.UNIT_MAP[it.unit] ? it.unit : 'u',
          estimatedUnitPrice:
            typeof it.actualUnitPrice === 'number' && it.actualUnitPrice > 0
              ? it.actualUnitPrice
              : it.estimatedUnitPrice,
          actualUnitPrice: null,
          actualLineTotal: null,
          isFree: false,
          checked: false,
          checkedAt: null
        };
      });

      state.session = {
        active: true,
        title: rec.title,
        budget: rec.budget || null,
        mode: 'planning',
        items: clonedItems,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      closeModal('modal-receipt');
      await persistSession();
      setActiveTab('compra');
      showToast('Lista cargada con los últimos precios como estimado.', 'success');
    };

    if (state.session.items.length > 0) {
      openConfirm(
        'Reemplazar lista actual',
        'Tu lista actual tiene ' +
          state.session.items.length +
          ' artículos. ¿Quieres reemplazarla con los productos de "' +
          rec.title +
          '"?',
        'Sí, cargar lista',
        doLoad
      );
    } else {
      doLoad();
    }
  }

  function handleDeleteReceipt() {
    const rec = state.history.find(function (h) {
      return h.id === state.activeReceiptId;
    });
    if (!rec) return;

    openConfirm(
      'Eliminar del historial',
      '¿Seguro que deseas eliminar el registro "' + rec.title + '" del ' + rec.dateISO + '? Esta acción no se puede deshacer.',
      'Eliminar registro',
      async function () {
        try {
          await adapter.deletePurchase(state.user.uid, rec.id);
          state.history = state.history.filter(function (h) {
            return h.id !== rec.id;
          });
          closeModal('modal-receipt');
          rebuildAutocompletes();
          renderHistoryView();
          updateNavBadges();
          showToast('Registro eliminado del historial.', 'success');
        } catch (err) {
          showToast(err.message || 'No se pudo eliminar el registro.', 'error');
        }
      },
      true
    );
  }

  function exportHistoryCsv() {
    const list = getFilteredHistory();
    if (!list.length) {
      showToast('No hay compras para exportar con el filtro actual.', 'error');
      return;
    }

    const headers = [
      'Fecha',
      'Compra',
      'Tienda',
      'Presupuesto',
      'Total Pagado',
      'Balance',
      'Artículos Comprados',
      'Detalle de Productos'
    ];
    const rows = list.map(function (rec) {
      const diff = typeof rec.totalSavedOrOver === 'number' ? rec.totalSavedOrOver : rec.budget - rec.totalSpent;
      const detail = (rec.items || [])
        .map(function (it) {
          return it.name + ' (' + V.formatQuantity(it.quantity, it.unit) + ': ' + (it.actualLineTotal || 0).toFixed(2) + ')';
        })
        .join(' | ');
      return [
        rec.dateISO,
        rec.title,
        rec.storeName || '',
        (rec.budget || 0).toFixed(2),
        (rec.totalSpent || 0).toFixed(2),
        diff.toFixed(2),
        rec.itemsBoughtCount || 0,
        detail
      ]
        .map(V.escapeCsvCell)
        .join(',');
    });

    const csv = '\uFEFF' + [headers.map(V.escapeCsvCell).join(',')].concat(rows).join('\r\n');
    downloadTextFile(csv, 'kart-historial-' + Store.todayISO() + '.csv', 'text/csv;charset=utf-8;');
    showToast('Historial exportado en formato CSV.', 'success');
  }

  // =========================================================================
  // VIEW 3: CUENTA, BACKUP & FIREBASE CONFIG
  // =========================================================================

  function renderAccountView() {
    if (!state.profile) return;
    $('account-email-subtitle').textContent = state.profile.email || '';
    $('prof-name').value = state.profile.displayName || '';
    $('prof-currency').value = state.profile.currency || '₡';
  }

  async function handleProfileSubmit(e) {
    e.preventDefault();
    clearFormErrors(e.currentTarget);

    const nameRes = V.validateDisplayName($('prof-name').value);
    const currRes = V.validateCurrency($('prof-currency').value);

    if (!nameRes.valid) {
      setFieldError('prof-name', nameRes.error);
      return;
    }
    if (!currRes.valid) return;

    try {
      state.profile = await adapter.saveProfile(state.user.uid, {
        displayName: nameRes.value,
        email: state.profile.email,
        currency: currRes.value
      });
      renderAll();
      showToast('Preferencias de cuenta guardadas.', 'success');
    } catch (err) {
      showToast(err.message || 'Error al actualizar el perfil.', 'error');
    }
  }

  function exportBackupJson() {
    const payload = {
      app: 'KART',
      version: 1,
      exportedAt: new Date().toISOString(),
      profile: state.profile,
      activeSession: state.session,
      history: state.history
    };
    downloadTextFile(
      JSON.stringify(payload, null, 2),
      'kart-respaldo-' + Store.todayISO() + '.json',
      'application/json;charset=utf-8;'
    );
    showToast('Respaldo JSON descargado.', 'success');
  }

  function handleImportBackupFile(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      showToast('El archivo supera el límite máximo de 5 MB.', 'error');
      return;
    }

    const reader = new FileReader();
    reader.onload = function () {
      let parsed = null;
      try {
        parsed = JSON.parse(String(reader.result || ''));
      } catch (_err) {
        showToast('El archivo seleccionado no es un JSON válido.', 'error');
        return;
      }

      const check = V.validateBackupPayload(parsed);
      if (!check.valid) {
        showToast(check.error, 'error');
        return;
      }

      openConfirm(
        'Importar respaldo',
        'Esto reemplazará tu lista actual y combinará/restaurará el historial desde el archivo seleccionado. ¿Continuar?',
        'Importar datos',
        async function () {
          try {
            const loaded = await adapter.replaceAllUserData(state.user.uid, check.value);
            state.profile = loaded.profile;
            state.session = loaded.activeSession;
            state.history = loaded.history;
            renderAll();
            showToast('Respaldo restaurado correctamente.', 'success');
          } catch (err) {
            showToast(err.message || 'No se pudo importar el respaldo.', 'error');
          }
        }
      );
    };
    reader.readAsText(file);
  }

  function downloadTextFile(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  // =========================================================================
  // Sample Starter List
  // =========================================================================

  async function loadSampleList() {
    const samples = [
      { name: 'Leche entera', quantity: 2, unit: 'L', category: 'Lácteos y Huevos', estimatedUnitPrice: 1100 },
      { name: 'Huevos orgánicos', quantity: 1, unit: 'paq', category: 'Lácteos y Huevos', estimatedUnitPrice: 2800 },
      { name: 'Pechuga de pollo', quantity: 1.5, unit: 'kg', category: 'Carnes y Pescado', estimatedUnitPrice: 4500 },
      { name: 'Aguacates Hass', quantity: 4, unit: 'u', category: 'Frutas y Verduras', estimatedUnitPrice: 750 },
      { name: 'Arroz integral', quantity: 1, unit: 'kg', category: 'Despensa', estimatedUnitPrice: 1600 },
      { name: 'Pan artesanal', quantity: 1, unit: 'u', category: 'Panadería', estimatedUnitPrice: 1800 }
    ];

    state.session.items = samples.map(function (s) {
      return {
        id: Store.generateId('itm'),
        name: s.name,
        normalizedName: V.normalizeForComparison(s.name),
        category: s.category,
        quantity: s.quantity,
        unit: s.unit,
        estimatedUnitPrice: s.estimatedUnitPrice,
        actualUnitPrice: null,
        actualLineTotal: null,
        isFree: false,
        checked: false,
        checkedAt: null
      };
    });

    renderCompraView();
    await persistSession();
    showToast('Lista de ejemplo cargada. ¡Cambia a "En el Súper" para probar!', 'success');
  }

  // =========================================================================
  // Global Event Wiring
  // =========================================================================

  function bindEvents() {
    // Auth Tabs
    document.querySelectorAll('[data-auth-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchAuthTab(btn.getAttribute('data-auth-tab'));
      });
    });

    // Quick fill email from local accounts hint
    $('local-accounts-hint').addEventListener('click', function (e) {
      const chip = e.target.closest('[data-fill-email]');
      if (!chip) return;
      $('login-email').value = chip.getAttribute('data-fill-email');
      $('login-password').focus();
    });

    // Password visibility toggles
    document.querySelectorAll('[data-toggle-pwd]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const input = $(btn.getAttribute('data-toggle-pwd'));
        if (!input) return;
        input.type = input.type === 'password' ? 'text' : 'password';
      });
    });

    // Live password strength indicator
    $('reg-password').addEventListener('input', function (e) {
      const st = V.getPasswordStrength(e.target.value);
      const wrap = $('reg-pwd-strength');
      wrap.setAttribute('data-level', st.level);
      wrap.querySelector('.strength-bar__label').textContent = st.label;
    });

    // Auth submits
    $('login-form').addEventListener('submit', handleLoginSubmit);
    $('register-form').addEventListener('submit', handleRegisterSubmit);

    // Navigation
    document.querySelectorAll('[data-nav]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        setActiveTab(btn.getAttribute('data-nav'));
      });
    });

    // Start Shopping CTA ("Realizar compras") & Ready CTA ("Listo, ir a comprar")
    $('btn-start-shopping').addEventListener('click', async function () {
      if (!state.session) return;
      state.session.active = true;
      state.session.mode = 'planning';
      renderCompraView();
      await persistSession();
      openSessionModal(true);
    });

    $('btn-go-shopping').addEventListener('click', async function () {
      if (!state.session) return;
      state.session.mode = 'shopping';
      renderCompraView();
      await persistSession();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      showToast('¡Listo! Toca cada producto al meterlo al carrito.', 'success');
    });

    // Saved Categories Quick Pick & Delete
    ['saved-categories-quick', 'account-categories-list'].forEach(function (cid) {
      const el = $(cid);
      if (!el) return;
      el.addEventListener('click', function (e) {
        const pickBtn = e.target.closest('[data-pick-cat]');
        if (pickBtn) {
          $('item-category').value = pickBtn.getAttribute('data-pick-cat');
          return;
        }
        const delBtn = e.target.closest('[data-del-cat]');
        if (delBtn) {
          const cat = delBtn.getAttribute('data-del-cat');
          removeUserCategory(cat);
        }
      });
    });

    // Print / Save Receipt as PDF
    $('btn-receipt-print').addEventListener('click', function () {
      window.print();
    });

    // Minimalist Calculator
    const calc = { current: '0', prev: null, op: null, fresh: true };
    function renderCalc() {
      $('calc-display').textContent = calc.current;
      $('calc-expr').textContent = calc.prev !== null && calc.op ? calc.prev + ' ' + calc.op : '\u00A0';
    }
    function calcEval(a, b, op) {
      if (op === '+') return V.roundCurrency(a + b);
      if (op === '-') return V.roundCurrency(a - b);
      if (op === '*') return V.roundCurrency(a * b);
      if (op === '/') return b === 0 ? 0 : V.roundCurrency(a / b);
      return b;
    }
    $('btn-open-calc').addEventListener('click', function () {
      renderCalc();
      openModal('modal-calculator');
    });
    $('calc-grid').addEventListener('click', function (e) {
      const btn = e.target.closest('[data-calc]');
      if (!btn) return;
      const key = btn.getAttribute('data-calc');
      if (key === 'C') {
        calc.current = '0';
        calc.prev = null;
        calc.op = null;
        calc.fresh = true;
      } else if (key === 'DEL') {
        calc.current = calc.current.length > 1 ? calc.current.slice(0, -1) : '0';
      } else if (key === '%') {
        calc.current = String(V.roundCurrency((Number(calc.current) || 0) / 100));
        calc.fresh = true;
      } else if (['+', '-', '*', '/'].includes(key)) {
        const num = Number(calc.current) || 0;
        if (calc.prev !== null && calc.op && !calc.fresh) {
          calc.prev = calcEval(calc.prev, num, calc.op);
          calc.current = String(calc.prev);
        } else {
          calc.prev = num;
        }
        calc.op = key;
        calc.fresh = true;
      } else if (key === '=') {
        if (calc.prev !== null && calc.op) {
          const res = calcEval(calc.prev, Number(calc.current) || 0, calc.op);
          calc.current = String(res);
          calc.prev = null;
          calc.op = null;
          calc.fresh = true;
        }
      } else if (key === '.') {
        if (calc.fresh) {
          calc.current = '0.';
          calc.fresh = false;
        } else if (!calc.current.includes('.')) {
          calc.current += '.';
        }
      } else {
        if (calc.fresh || calc.current === '0') {
          calc.current = key;
          calc.fresh = false;
        } else if (calc.current.length < 14) {
          calc.current += key;
        }
      }
      renderCalc();
    });
    $('btn-calc-copy').addEventListener('click', function () {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(calc.current).catch(function () {});
      }
      showToast('Resultado copiado: ' + calc.current, 'success');
    });

    // Mode switch (Planificar / En el Súper)
    document.querySelectorAll('[data-set-mode]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        const mode = btn.getAttribute('data-set-mode');
        if (!state.session || state.session.mode === mode) return;
        state.session.mode = mode;
        renderCompraView();
        await persistSession();
      });
    });

    // HUD Quick Edit Session / Budget
    $('btn-edit-session').addEventListener('click', function () {
      openSessionModal(false);
    });
    $('btn-quick-budget').addEventListener('click', function () {
      openSessionModal(true);
    });
    $('session-form').addEventListener('submit', handleSessionSubmit);

    // Smart Auto-Fill from Purchase History when picking a known product
    $('item-name').addEventListener('change', function (e) {
      const mem = getProductMemoryMap()[V.normalizeForComparison(e.target.value)];
      if (!mem) return;
      if (V.CATEGORIES.includes(mem.category)) $('item-category').value = mem.category;
      if (V.UNIT_MAP[mem.unit]) $('item-unit').value = mem.unit;
      if (!$('item-est-price').value && typeof mem.lastPrice === 'number' && mem.lastPrice > 0) {
        $('item-est-price').value = String(mem.lastPrice);
      }
    });

    $('item-name').addEventListener('input', hideDuplicateBanner);

    // Add item & duplicate banner actions
    $('add-item-form').addEventListener('submit', handleAddItemSubmit);
    $('btn-dup-merge').addEventListener('click', handleMergeDuplicate);
    $('btn-dup-add').addEventListener('click', handleForceAddDuplicate);
    $('btn-dup-dismiss').addEventListener('click', hideDuplicateBanner);

    // List Toolbar
    $('list-search').addEventListener('input', function (e) {
      state.listSearch = e.target.value;
      renderCompraView();
    });

    $('btn-toggle-group').addEventListener('click', function () {
      state.groupByCategory = !state.groupByCategory;
      renderCompraView();
    });

    $('btn-clear-list').addEventListener('click', function () {
      if (!state.session || !state.session.items.length) return;
      openConfirm(
        'Vaciar lista actual',
        '¿Seguro que quieres eliminar los ' + state.session.items.length + ' artículos de esta lista?',
        'Sí, vaciar lista',
        async function () {
          state.session.items = [];
          renderCompraView();
          await persistSession();
          showToast('Lista vaciada.', 'success');
        },
        true
      );
    });

    $('btn-load-sample').addEventListener('click', loadSampleList);

    // Category filter chips
    $('list-category-chips').addEventListener('click', function (e) {
      const chip = e.target.closest('[data-cat-filter]');
      if (!chip) return;
      state.listCategoryFilter = chip.getAttribute('data-cat-filter');
      renderCompraView();
    });

    // Event delegation on Pending & Checked item containers
    ['pending-list-container', 'checked-list-container'].forEach(function (cid) {
      $(cid).addEventListener('click', function (e) {
        const editBtn = e.target.closest('[data-edit-item]');
        if (editBtn) {
          e.stopPropagation();
          openEditItemModal(editBtn.getAttribute('data-edit-item'));
          return;
        }

        const delBtn = e.target.closest('[data-delete-item]');
        if (delBtn) {
          e.stopPropagation();
          deleteItemById(delBtn.getAttribute('data-delete-item'));
          return;
        }

        const checkBtn = e.target.closest('[data-check-item]');
        if (checkBtn) {
          e.stopPropagation();
          openCheckoffModal(checkBtn.getAttribute('data-check-item'));
          return;
        }

        const row = e.target.closest('.item-row.is-shopping-clickable');
        if (row) {
          openCheckoffModal(row.getAttribute('data-row-id'));
        }
      });
    });

    // Check-off Modal Controls
    document.querySelectorAll('[data-pricing-mode]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setCheckoffPricingMode(btn.getAttribute('data-pricing-mode'));
      });
    });

    $('btn-qty-minus').addEventListener('click', function () {
      if (!state.checkoffContext) return;
      const step = state.checkoffContext.discrete ? 1 : 0.25;
      const cur = V.parseLocaleNumber($('checkoff-qty').value) || step;
      const next = V.roundQuantity(Math.max(step, cur - step));
      $('checkoff-qty').value = String(next);
      updateCheckoffImpactPreview();
    });

    $('btn-qty-plus').addEventListener('click', function () {
      if (!state.checkoffContext) return;
      const step = state.checkoffContext.discrete ? 1 : 0.25;
      const cur = V.parseLocaleNumber($('checkoff-qty').value) || 0;
      const next = V.roundQuantity(Math.min(V.LIMITS.MAX_QTY, cur + step));
      $('checkoff-qty').value = String(next);
      updateCheckoffImpactPreview();
    });

    $('checkoff-qty').addEventListener('input', updateCheckoffImpactPreview);
    $('checkoff-price').addEventListener('input', updateCheckoffImpactPreview);
    $('checkoff-is-free').addEventListener('change', function (e) {
      const checked = e.target.checked;
      $('checkoff-price').disabled = checked;
      if (checked) {
        $('checkoff-price').value = '0.00';
        setFieldError('checkoff-price', '');
      } else {
        $('checkoff-price').value = '';
        $('checkoff-price').focus();
      }
      updateCheckoffImpactPreview();
    });

    $('checkoff-form').addEventListener('submit', handleCheckoffSubmit);
    $('btn-uncheck-item').addEventListener('click', handleUncheckItem);

    // Unplanned Item Modal
    $('btn-open-unplanned').addEventListener('click', openUnplannedModal);
    $('unp-is-free').addEventListener('change', function (e) {
      $('unp-price').disabled = e.target.checked;
      if (e.target.checked) {
        $('unp-price').value = '0.00';
        setFieldError('unp-price', '');
      } else {
        $('unp-price').value = '';
      }
    });
    $('unplanned-form').addEventListener('submit', handleUnplannedSubmit);

    // Edit Item Modal
    $('edit-item-form').addEventListener('submit', handleEditItemSubmit);
    $('btn-delete-editing-item').addEventListener('click', function () {
      const id = state.editingItemId;
      closeModal('modal-edit-item');
      deleteItemById(id);
    });

    // Finalize Purchase Modal
    $('btn-open-finalize').addEventListener('click', openFinalizeModal);
    $('finalize-form').addEventListener('submit', handleFinalizeSubmit);

    // History Filters & Actions
    $('hist-search').addEventListener('input', function (e) {
      state.histSearch = e.target.value;
      renderHistoryView();
    });

    $('hist-from').addEventListener('change', function (e) {
      state.histFrom = e.target.value;
      state.histPreset = 'custom';
      document.querySelectorAll('[data-hist-range]').forEach(function (b) {
        b.classList.remove('is-active');
      });
      renderHistoryView();
    });

    $('hist-to').addEventListener('change', function (e) {
      state.histTo = e.target.value;
      state.histPreset = 'custom';
      document.querySelectorAll('[data-hist-range]').forEach(function (b) {
        b.classList.remove('is-active');
      });
      renderHistoryView();
    });

    document.querySelectorAll('[data-hist-range]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        applyHistoryPreset(btn.getAttribute('data-hist-range'));
      });
    });

    $('btn-export-csv').addEventListener('click', exportHistoryCsv);

    $('history-timeline').addEventListener('click', function (e) {
      const card = e.target.closest('[data-open-receipt]');
      if (!card) return;
      openReceiptModal(card.getAttribute('data-open-receipt'));
    });

    $('btn-receipt-reuse').addEventListener('click', handleReuseReceipt);
    $('btn-receipt-delete').addEventListener('click', handleDeleteReceipt);

    // Account View
    $('profile-form').addEventListener('submit', handleProfileSubmit);
    $('btn-export-backup').addEventListener('click', exportBackupJson);
    $('input-import-backup').addEventListener('change', handleImportBackupFile);

    $('btn-sign-out').addEventListener('click', function () {
      openConfirm(
        'Cerrar sesión',
        '¿Deseas salir de esta cuenta? Tus datos permanecerán guardados de forma segura.',
        'Cerrar sesión',
        async function () {
          await adapter.signOut();
          showToast('Sesión cerrada.', 'success');
        }
      );
    });

    // Generic Confirm Modal
    $('btn-confirm-cancel').addEventListener('click', function () {
      state.confirmCallback = null;
      closeModal('modal-confirm');
    });
    $('btn-confirm-ok').addEventListener('click', function () {
      const cb = state.confirmCallback;
      state.confirmCallback = null;
      closeModal('modal-confirm');
      if (typeof cb === 'function') cb();
    });

    // Close Modal Buttons & Backdrop Click
    document.querySelectorAll('[data-close-modal]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        closeModal(btn.getAttribute('data-close-modal'));
      });
    });

    document.querySelectorAll('.modal-backdrop').forEach(function (backdrop) {
      backdrop.addEventListener('click', function (e) {
        if (e.target === backdrop) {
          closeModal(backdrop.id);
        }
      });
    });

    // ESC closes topmost modal
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      const openModals = Array.from(document.querySelectorAll('.modal-backdrop:not(.hidden)'));
      if (openModals.length > 0) {
        closeModal(openModals[openModals.length - 1].id);
      }
    });
  }

  // =========================================================================
  // Bootstrap (with fail-safe error guard so screen is never stuck blank)
  // =========================================================================

  window.addEventListener('error', function (evt) {
    console.error('KART runtime error:', evt.error || evt.message);
    const auth = $('auth-screen');
    const app = $('app-shell');
    if (auth && app && auth.classList.contains('hidden') && app.classList.contains('hidden')) {
      auth.classList.remove('hidden');
    }
  });

  document.addEventListener('DOMContentLoaded', function () {
    try {
      populateSelects();
      bindEvents();
      bindAuthListener();
    } catch (err) {
      console.error('KART init error:', err);
      const auth = $('auth-screen');
      if (auth) auth.classList.remove('hidden');
      showToast('Error al inicializar: ' + (err && err.message ? err.message : 'desconocido'), 'error');
    }
  });
})();
