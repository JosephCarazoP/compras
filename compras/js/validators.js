/**
 * KART. — Validation & Financial Precision Engine
 * Zero external dependencies. Runs identically in Browser (window.KartValidators)
 * and Node.js (module.exports) for automated unit testing.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.KartValidators = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CURRENCIES = Object.freeze(['₡', '$', '€', 'MX$', 'COP$', 'S/', 'Q', 'ARS$', '£']);

  const UNITS = Object.freeze([
    { value: 'u', label: 'u (unidad)', discrete: true },
    { value: 'paq', label: 'paq (paquete)', discrete: true },
    { value: 'caja', label: 'caja', discrete: true },
    { value: 'bot', label: 'bot (botella)', discrete: true },
    { value: 'kg', label: 'kg', discrete: false },
    { value: 'g', label: 'g', discrete: false },
    { value: 'L', label: 'L (litro)', discrete: false },
    { value: 'ml', label: 'ml', discrete: false }
  ]);

  const UNIT_MAP = Object.freeze(
    UNITS.reduce(function (acc, item) {
      acc[item.value] = item;
      return acc;
    }, {})
  );

  const CATEGORIES = Object.freeze([]);

  const LIMITS = Object.freeze({
    MAX_MONEY: 100000000,
    MAX_LINE_TOTAL: 1000000000,
    MAX_QTY: 9999,
    MIN_QTY_DECIMAL: 0.001,
    MAX_ITEMS_PER_LIST: 200,
    NAME_MIN: 2,
    NAME_MAX: 60,
    CATEGORY_MAX: 35,
    DISPLAY_NAME_MIN: 2,
    DISPLAY_NAME_MAX: 40,
    STORE_MAX: 50,
    EMAIL_MAX: 120,
    PASSWORD_MIN: 6,
    PASSWORD_MAX: 128
  });

  // =========================================================================
  // Precision Financial Helpers (Integer Cents Arithmetic)
  // =========================================================================

  function toCents(amount) {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) return 0;
    return Math.round((amount + Number.EPSILON) * 100);
  }

  function fromCents(cents) {
    if (typeof cents !== 'number' || !Number.isFinite(cents)) return 0;
    return Math.round(cents) / 100;
  }

  function roundCurrency(amount) {
    return fromCents(toCents(amount));
  }

  function roundQuantity(qty) {
    if (typeof qty !== 'number' || !Number.isFinite(qty)) return 0;
    return Math.round((qty + Number.EPSILON) * 1000) / 1000;
  }

  function computeLineTotal(quantity, unitPrice) {
    if (
      typeof quantity !== 'number' ||
      typeof unitPrice !== 'number' ||
      !Number.isFinite(quantity) ||
      !Number.isFinite(unitPrice) ||
      quantity < 0 ||
      unitPrice < 0
    ) {
      return 0;
    }
    return roundCurrency(quantity * unitPrice);
  }

  function formatMoney(amount, currency) {
    const symbol = CURRENCIES.includes(currency) ? currency : '₡';
    const safe = typeof amount === 'number' && Number.isFinite(amount) ? roundCurrency(amount) : 0;
    const isNegative = safe < 0;
    const absVal = Math.abs(safe);
    const formatted = absVal.toLocaleString('es-MX', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
    return (isNegative ? '-' : '') + symbol + formatted;
  }

  function formatQuantity(qty, unit) {
    const safeQty = roundQuantity(Number(qty) || 0);
    const str = Number.isInteger(safeQty) ? String(safeQty) : String(safeQty);
    return unit ? str + ' ' + unit : str;
  }

  // =========================================================================
  // Sanitization & Normalization
  // =========================================================================

  function cleanText(raw) {
    if (typeof raw !== 'string') return '';
    return raw.replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim();
  }

  function normalizeForComparison(raw) {
    return cleanText(raw)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }

  function escapeHtml(raw) {
    if (raw === null || raw === undefined) return '';
    return String(raw)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeCsvCell(raw) {
    if (raw === null || raw === undefined) return '';
    let str = String(raw);
    // Prevent CSV formula injection in spreadsheet apps
    if (/^[=+\-@\t\r]/.test(str)) {
      str = "'" + str;
    }
    if (/[",\r\n]/.test(str)) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }

  // Strict decimal parser supporting both "." and "," for Spanish locales
  function parseLocaleNumber(raw) {
    if (typeof raw === 'number') {
      return Number.isFinite(raw) ? raw : NaN;
    }
    if (typeof raw !== 'string') return NaN;
    let s = raw.trim();
    if (!s) return NaN;
    // Reject scientific notation, spaces inside numbers, or currency symbols
    if (/[eE]/.test(s)) return NaN;
    // If both comma and dot exist, determine thousands vs decimal separator
    if (s.includes(',') && s.includes('.')) {
      if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
        // e.g. 1.250,50 -> 1250.50
        s = s.replace(/\./g, '').replace(',', '.');
      } else {
        // e.g. 1,250.50 -> 1250.50
        s = s.replace(/,/g, '');
      }
    } else if (s.includes(',')) {
      // Single comma treated as decimal separator (e.g. 12,50 -> 12.50)
      if ((s.match(/,/g) || []).length > 1) return NaN;
      s = s.replace(',', '.');
    }
    if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
    const num = Number(s);
    return Number.isFinite(num) ? num : NaN;
  }

  // =========================================================================
  // Auth & Profile Validations
  // =========================================================================

  function validateEmail(raw) {
    const value = cleanText(raw).toLowerCase();
    if (!value) {
      return { valid: false, error: 'El correo electrónico es obligatorio.' };
    }
    if (value.length > LIMITS.EMAIL_MAX) {
      return { valid: false, error: 'El correo electrónico es demasiado largo.' };
    }
    const emailRegex = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
    if (!emailRegex.test(value)) {
      return { valid: false, error: 'Ingresa un correo electrónico válido (ej. nombre@correo.com).' };
    }
    return { valid: true, value: value };
  }

  function validatePassword(raw, options) {
    const opts = options || {};
    if (typeof raw !== 'string' || raw.length === 0) {
      return { valid: false, error: 'La contraseña es obligatoria.' };
    }
    if (raw.trim().length === 0) {
      return { valid: false, error: 'La contraseña no puede contener solo espacios.' };
    }
    if (raw.length < LIMITS.PASSWORD_MIN) {
      return {
        valid: false,
        error: 'La contraseña debe tener al menos ' + LIMITS.PASSWORD_MIN + ' caracteres.'
      };
    }
    if (raw.length > LIMITS.PASSWORD_MAX) {
      return { valid: false, error: 'La contraseña supera el límite permitido.' };
    }
    if (opts.confirm !== undefined && raw !== opts.confirm) {
      return { valid: false, error: 'Las contraseñas no coinciden.' };
    }
    return { valid: true, value: raw };
  }

  function getPasswordStrength(raw) {
    if (typeof raw !== 'string' || !raw.length) {
      return { score: 0, label: '', level: 'none' };
    }
    let score = 0;
    if (raw.length >= 6) score += 1;
    if (raw.length >= 10) score += 1;
    if (/[a-z]/.test(raw) && /[A-Z]/.test(raw)) score += 1;
    if (/\d/.test(raw)) score += 1;
    if (/[^A-Za-z0-9]/.test(raw)) score += 1;

    if (raw.length < 6 || score <= 1) return { score: 1, label: 'Débil', level: 'weak' };
    if (score <= 3) return { score: 2, label: 'Media', level: 'medium' };
    return { score: 3, label: 'Fuerte', level: 'strong' };
  }

  function validateDisplayName(raw) {
    const value = cleanText(raw);
    if (!value) {
      return { valid: false, error: 'El nombre es obligatorio.' };
    }
    if (value.length < LIMITS.DISPLAY_NAME_MIN) {
      return {
        valid: false,
        error: 'El nombre debe tener al menos ' + LIMITS.DISPLAY_NAME_MIN + ' caracteres.'
      };
    }
    if (value.length > LIMITS.DISPLAY_NAME_MAX) {
      return {
        valid: false,
        error: 'El nombre no puede superar ' + LIMITS.DISPLAY_NAME_MAX + ' caracteres.'
      };
    }
    return { valid: true, value: value };
  }

  function validateCurrency(raw) {
    if (!CURRENCIES.includes(raw)) {
      return { valid: false, error: 'Selecciona una moneda válida.' };
    }
    return { valid: true, value: raw };
  }

  // =========================================================================
  // Budget, List & Item Validations
  // =========================================================================

  function validateBudget(raw) {
    const num = parseLocaleNumber(raw);
    if (Number.isNaN(num)) {
      return { valid: false, error: 'Ingresa un monto numérico válido para tu presupuesto.' };
    }
    if (num <= 0) {
      return { valid: false, error: 'El presupuesto debe ser mayor a 0.' };
    }
    if (num > LIMITS.MAX_MONEY) {
      return {
        valid: false,
        error: 'El presupuesto máximo permitido es ' + LIMITS.MAX_MONEY.toLocaleString('es-MX') + '.'
      };
    }
    return { valid: true, value: roundCurrency(num) };
  }

  function validateListTitle(raw) {
    const value = cleanText(raw);
    if (!value) {
      return { valid: false, error: 'El nombre de la lista es obligatorio.' };
    }
    if (value.length < LIMITS.NAME_MIN) {
      return { valid: false, error: 'El nombre debe tener al menos ' + LIMITS.NAME_MIN + ' caracteres.' };
    }
    if (value.length > LIMITS.NAME_MAX) {
      return { valid: false, error: 'El nombre no puede superar ' + LIMITS.NAME_MAX + ' caracteres.' };
    }
    return { valid: true, value: value };
  }

  function validateQuantity(raw, unit) {
    const unitInfo = UNIT_MAP[unit] || UNIT_MAP.u;
    const num = parseLocaleNumber(raw);
    if (Number.isNaN(num)) {
      return { valid: false, error: 'Ingresa una cantidad numérica válida.' };
    }
    if (num <= 0) {
      return { valid: false, error: 'La cantidad debe ser mayor a 0.' };
    }
    if (num > LIMITS.MAX_QTY) {
      return { valid: false, error: 'La cantidad máxima permitida es ' + LIMITS.MAX_QTY + '.' };
    }
    if (unitInfo.discrete && !Number.isInteger(num)) {
      return {
        valid: false,
        error: 'Para "' + unitInfo.value + '" usa números enteros (ej. 1, 2, 3). Usa kg/g/L para decimales.'
      };
    }
    if (!unitInfo.discrete && num < LIMITS.MIN_QTY_DECIMAL) {
      return { valid: false, error: 'La cantidad mínima es ' + LIMITS.MIN_QTY_DECIMAL + '.' };
    }
    return { valid: true, value: roundQuantity(num) };
  }

  function validatePrice(raw, options) {
    const opts = options || {};
    const isEmpty = raw === null || raw === undefined || String(raw).trim() === '';

    if (isEmpty) {
      if (opts.optional) {
        return { valid: true, value: null };
      }
      if (opts.allowZero) {
        return { valid: true, value: 0 };
      }
      return { valid: false, error: 'Ingresa el precio del producto.' };
    }

    const num = parseLocaleNumber(raw);
    if (Number.isNaN(num)) {
      return { valid: false, error: 'Ingresa un precio numérico válido (ej. 24.50).' };
    }
    if (num < 0) {
      return { valid: false, error: 'El precio no puede ser negativo.' };
    }
    if (num === 0 && !opts.allowZero) {
      return {
        valid: false,
        error: 'El precio debe ser mayor a 0 (o marca la casilla "Gratis / Promo").'
      };
    }
    if (num > LIMITS.MAX_MONEY) {
      return {
        valid: false,
        error: 'El precio no puede superar ' + LIMITS.MAX_MONEY.toLocaleString('es-MX') + '.'
      };
    }
    return { valid: true, value: roundCurrency(num) };
  }

  function validateCategoryName(raw) {
    const value = cleanText(raw || '');
    if (!value) {
      return { valid: true, value: 'General' };
    }
    if (value.length > LIMITS.CATEGORY_MAX) {
      return {
        valid: false,
        error: 'La categoría no puede superar ' + LIMITS.CATEGORY_MAX + ' caracteres.'
      };
    }
    return { valid: true, value: value };
  }

  function validateItemInput(input, existingItems, options) {
    const opts = options || {};
    const items = Array.isArray(existingItems) ? existingItems : [];
    const errors = {};

    if (!opts.editingId && items.length >= LIMITS.MAX_ITEMS_PER_LIST) {
      errors._form = 'Has alcanzado el límite de ' + LIMITS.MAX_ITEMS_PER_LIST + ' artículos en esta lista.';
    }

    const name = cleanText(input.name);
    if (!name) {
      errors.name = 'Escribe el nombre del producto.';
    } else if (name.length < LIMITS.NAME_MIN) {
      errors.name = 'Usa al menos ' + LIMITS.NAME_MIN + ' caracteres.';
    } else if (name.length > LIMITS.NAME_MAX) {
      errors.name = 'Máximo ' + LIMITS.NAME_MAX + ' caracteres.';
    }

    const unit = UNIT_MAP[input.unit] ? input.unit : null;
    if (!unit) {
      errors.unit = 'Unidad no válida.';
    }

    const catRes = validateCategoryName(input.category);
    const category = catRes.valid ? catRes.value : null;
    if (!catRes.valid) {
      errors.category = catRes.error;
    }

    const qtyRes = validateQuantity(input.quantity, unit || 'u');
    if (!qtyRes.valid) {
      errors.quantity = qtyRes.error;
    }

    const priceRes = validatePrice(input.estimatedUnitPrice, {
      optional: opts.priceOptional !== false,
      allowZero: opts.allowZero !== false
    });
    if (!priceRes.valid) {
      errors.estimatedUnitPrice = priceRes.error;
    }

    if (qtyRes.valid && priceRes.valid && priceRes.value !== null) {
      const lineTotal = computeLineTotal(qtyRes.value, priceRes.value);
      if (lineTotal > LIMITS.MAX_LINE_TOTAL) {
        errors.estimatedUnitPrice = 'El subtotal excede el límite máximo permitido.';
      }
    }

    const normalizedName = normalizeForComparison(name);
    let duplicate = null;
    if (name && !errors.name) {
      duplicate =
        items.find(function (it) {
          if (opts.editingId && it.id === opts.editingId) return false;
          return normalizeForComparison(it.name) === normalizedName;
        }) || null;
    }

    const valid = Object.keys(errors).length === 0;
    return {
      valid: valid,
      errors: errors,
      duplicate: duplicate,
      value: valid
        ? {
            name: name,
            normalizedName: normalizedName,
            quantity: qtyRes.value,
            unit: unit,
            category: category,
            estimatedUnitPrice: priceRes.value
          }
        : null
    };
  }

  /**
   * Validates checking off an item in Live Shopping mode.
   * Supports entering either unit price ('unit') or package total price ('total').
   */
  function validateCheckOffInput(input) {
    const errors = {};
    const unit = UNIT_MAP[input.unit] ? input.unit : 'u';
    const pricingMode = input.pricingMode === 'total' ? 'total' : 'unit';
    const isFree = Boolean(input.isFree);

    const qtyRes = validateQuantity(input.quantity, unit);
    if (!qtyRes.valid) {
      errors.quantity = qtyRes.error;
    }

    let priceRes;
    if (isFree) {
      priceRes = { valid: true, value: 0 };
    } else {
      priceRes = validatePrice(input.priceInput, { optional: false, allowZero: false });
      if (!priceRes.valid) {
        errors.priceInput = priceRes.error;
      }
    }

    let actualUnitPrice = 0;
    let lineTotal = 0;

    if (qtyRes.valid && priceRes.valid) {
      if (isFree) {
        actualUnitPrice = 0;
        lineTotal = 0;
      } else if (pricingMode === 'total') {
        lineTotal = roundCurrency(priceRes.value);
        actualUnitPrice = roundCurrency(lineTotal / qtyRes.value);
      } else {
        actualUnitPrice = roundCurrency(priceRes.value);
        lineTotal = computeLineTotal(qtyRes.value, actualUnitPrice);
      }

      if (lineTotal > LIMITS.MAX_LINE_TOTAL) {
        errors.priceInput = 'El subtotal supera el límite máximo permitido.';
      }
    }

    const valid = Object.keys(errors).length === 0;
    return {
      valid: valid,
      errors: errors,
      value: valid
        ? {
            quantity: qtyRes.value,
            pricingMode: pricingMode,
            isFree: isFree,
            actualUnitPrice: actualUnitPrice,
            actualLineTotal: lineTotal
          }
        : null
    };
  }

  // =========================================================================
  // Session Totals & Finalization Validations
  // =========================================================================

  function computeSessionSummary(session) {
    const items = Array.isArray(session && session.items) ? session.items : [];
    const hasBudget = typeof (session && session.budget) === 'number' && Number.isFinite(session.budget) && session.budget > 0;
    const budget = hasBudget ? roundCurrency(session.budget) : null;

    let spentCents = 0;
    let projectedCents = 0;
    let estimatedTotalCents = 0;
    let checkedCount = 0;
    let pendingCount = 0;
    let unpricedPendingCount = 0;

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const estLine =
        typeof it.estimatedUnitPrice === 'number' && Number.isFinite(it.estimatedUnitPrice)
          ? computeLineTotal(it.quantity, it.estimatedUnitPrice)
          : null;

      if (estLine !== null) {
        estimatedTotalCents += toCents(estLine);
      }

      if (it.checked) {
        checkedCount++;
        const actualLine =
          typeof it.actualLineTotal === 'number' && Number.isFinite(it.actualLineTotal)
            ? roundCurrency(it.actualLineTotal)
            : computeLineTotal(it.quantity, it.actualUnitPrice || 0);
        const lineCents = toCents(actualLine);
        spentCents += lineCents;
        projectedCents += lineCents;
      } else {
        pendingCount++;
        if (estLine !== null) {
          projectedCents += toCents(estLine);
        } else {
          unpricedPendingCount++;
        }
      }
    }

    const budgetCents = hasBudget ? toCents(budget) : 0;
    const remainingCents = hasBudget ? budgetCents - spentCents : 0;
    const spent = fromCents(spentCents);
    const remaining = hasBudget ? fromCents(remainingCents) : null;
    const projected = fromCents(projectedCents);
    const estimatedTotal = fromCents(estimatedTotalCents);
    const percentUsed = hasBudget && budgetCents > 0 ? Math.round((spentCents / budgetCents) * 1000) / 10 : 0;

    let status = hasBudget ? 'healthy' : 'none';
    if (hasBudget && budgetCents > 0) {
      if (spentCents > budgetCents) status = 'over';
      else if (spentCents / budgetCents >= 0.85) status = 'warning';
    }

    return {
      hasBudget: hasBudget,
      budget: budget,
      spent: spent,
      remaining: remaining,
      isOverBudget: hasBudget && remainingCents < 0,
      overAmount: hasBudget && remainingCents < 0 ? fromCents(Math.abs(remainingCents)) : 0,
      projected: projected,
      projectedOver: hasBudget && budgetCents > 0 && projectedCents > budgetCents,
      estimatedTotal: estimatedTotal,
      percentUsed: percentUsed,
      status: status,
      totalCount: items.length,
      checkedCount: checkedCount,
      pendingCount: pendingCount,
      unpricedPendingCount: unpricedPendingCount
    };
  }

  function validateFinalizePurchase(input, session) {
    const errors = {};
    const summary = computeSessionSummary(session);

    if (summary.checkedCount === 0) {
      errors._form = 'Tacha al menos 1 artículo comprado antes de finalizar y guardar.';
    }

    const titleRes = validateListTitle(input.title);
    if (!titleRes.valid) {
      errors.title = titleRes.error;
    }

    const storeName = cleanText(input.storeName || '');
    if (storeName.length > LIMITS.STORE_MAX) {
      errors.storeName = 'El nombre del lugar no puede superar ' + LIMITS.STORE_MAX + ' caracteres.';
    }

    const dateStr = cleanText(input.date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      errors.date = 'Selecciona una fecha válida (AAAA-MM-DD).';
    } else {
      const parts = dateStr.split('-').map(Number);
      const parsed = new Date(parts[0], parts[1] - 1, parts[2]);
      const validCalendar =
        parsed.getFullYear() === parts[0] &&
        parsed.getMonth() === parts[1] - 1 &&
        parsed.getDate() === parts[2];
      if (!validCalendar || parts[0] < 2000 || parts[0] > 2100) {
        errors.date = 'La fecha seleccionada no es válida.';
      }
    }

    const valid = Object.keys(errors).length === 0;
    return {
      valid: valid,
      errors: errors,
      value: valid
        ? {
            title: titleRes.value,
            storeName: storeName,
            date: dateStr,
            keepPending: Boolean(input.keepPending)
          }
        : null
    };
  }

  function validateDateRange(fromDate, toDate) {
    if (fromDate && !/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) {
      return { valid: false, error: 'La fecha "Desde" no tiene un formato válido.' };
    }
    if (toDate && !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
      return { valid: false, error: 'La fecha "Hasta" no tiene un formato válido.' };
    }
    if (fromDate && toDate && fromDate > toDate) {
      return { valid: false, error: 'La fecha "Desde" no puede ser posterior a "Hasta".' };
    }
    return { valid: true };
  }

  // =========================================================================
  // Firebase Config Validation (Handles JSON & JS Object Literal Snippets)
  // =========================================================================

  function parseAndValidateFirebaseConfig(raw) {
    if (typeof raw !== 'string' || !raw.trim()) {
      return { valid: false, error: 'Pega el objeto firebaseConfig de tu consola de Firebase.' };
    }

    let text = raw.trim();
    // Strip optional `const firebaseConfig =` prefix and trailing semicolon
    text = text.replace(/^(?:export\s+)?(?:const|let|var)\s+\w+\s*=\s*/, '').replace(/;\s*$/, '');

    // Extract first {...} block if extra wrapper text was pasted
    const firstBrace = text.indexOf('{');
    const lastBrace = text.lastIndexOf('}');
    if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
      return { valid: false, error: 'No se encontró un objeto JSON válido entre llaves { ... }.' };
    }
    text = text.slice(firstBrace, lastBrace + 1);

    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch (_err) {
      // Attempt safe conversion of Firebase Console JS snippet (unquoted keys, single quotes, trailing commas)
      try {
        const normalized = text
          .replace(/\/\/[^\n]*/g, '')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/([{,]\s*)([a-zA-Z0-9_$]+)\s*:/g, '$1"$2":')
          .replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, '"$1"')
          .replace(/,\s*([}\]])/g, '$1');
        parsed = JSON.parse(normalized);
      } catch (_err2) {
        return {
          valid: false,
          error: 'Formato inválido. Verifica que copiaste correctamente el bloque firebaseConfig.'
        };
      }
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { valid: false, error: 'La configuración debe ser un objeto JSON.' };
    }

    const requiredKeys = ['apiKey', 'authDomain', 'projectId', 'appId'];
    const missing = requiredKeys.filter(function (k) {
      return typeof parsed[k] !== 'string' || parsed[k].trim().length < 3;
    });

    if (missing.length > 0) {
      return {
        valid: false,
        error: 'Faltan campos obligatorios en firebaseConfig: ' + missing.join(', ') + '.'
      };
    }

    const cleanConfig = {
      apiKey: parsed.apiKey.trim(),
      authDomain: parsed.authDomain.trim(),
      projectId: parsed.projectId.trim(),
      appId: parsed.appId.trim()
    };
    if (typeof parsed.storageBucket === 'string' && parsed.storageBucket.trim()) {
      cleanConfig.storageBucket = parsed.storageBucket.trim();
    }
    if (typeof parsed.messagingSenderId === 'string' && parsed.messagingSenderId.trim()) {
      cleanConfig.messagingSenderId = parsed.messagingSenderId.trim();
    }

    return { valid: true, value: cleanConfig };
  }

  function validateBackupPayload(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { valid: false, error: 'El archivo no tiene un formato JSON de respaldo válido.' };
    }
    if (payload.app !== 'KART' || !payload.version) {
      return { valid: false, error: 'Este archivo no parece ser un respaldo exportado desde KART.' };
    }

    const sanitized = { app: 'KART', version: payload.version };

    if (payload.profile && typeof payload.profile === 'object') {
      const nameRes = validateDisplayName(payload.profile.displayName || 'Usuario');
      const currRes = validateCurrency(payload.profile.currency || '₡');
      sanitized.profile = {
        displayName: nameRes.valid ? nameRes.value : 'Usuario',
        currency: currRes.valid ? currRes.value : '₡'
      };
    }

    if (payload.activeSession) {
      const s = payload.activeSession;
      if (typeof s !== 'object' || !Array.isArray(s.items) || s.items.length > LIMITS.MAX_ITEMS_PER_LIST) {
        return { valid: false, error: 'La lista activa en el respaldo está dañada o supera el límite.' };
      }
      const titleRes = validateListTitle(s.title || 'Compra del día');
      let cleanBudget = null;
      if (s.budget !== null && s.budget !== undefined && s.budget !== '') {
        const budRes = validateBudget(s.budget);
        if (!budRes.valid) {
          return { valid: false, error: 'El presupuesto de la lista activa en el respaldo no es válido.' };
        }
        cleanBudget = budRes.value;
      }
      const cleanItems = [];
      for (let i = 0; i < s.items.length; i++) {
        const rawIt = s.items[i];
        if (!rawIt || typeof rawIt !== 'object') {
          return { valid: false, error: 'Uno de los artículos de la lista activa está dañado.' };
        }
        const unit = UNIT_MAP[rawIt.unit] ? rawIt.unit : 'u';
        const catRes = validateCategoryName(rawIt.category);
        const category = catRes.valid ? catRes.value : 'General';
        const name = cleanText(rawIt.name);
        const qtyRes = validateQuantity(rawIt.quantity, unit);
        if (!name || name.length < LIMITS.NAME_MIN || !qtyRes.valid) {
          return { valid: false, error: 'Artículo inválido en el respaldo: "' + (name || '#' + (i + 1)) + '".' };
        }
        const checked = Boolean(rawIt.checked);
        const isFree = Boolean(rawIt.isFree);
        const estRes = validatePrice(rawIt.estimatedUnitPrice, { optional: true, allowZero: true });
        const actUnit = checked && !isFree ? roundCurrency(Number(rawIt.actualUnitPrice) || 0) : checked ? 0 : null;
        const actLine = checked
          ? isFree
            ? 0
            : typeof rawIt.actualLineTotal === 'number' && Number.isFinite(rawIt.actualLineTotal) && rawIt.actualLineTotal >= 0
              ? roundCurrency(rawIt.actualLineTotal)
              : computeLineTotal(qtyRes.value, actUnit || 0)
          : null;

        cleanItems.push({
          id: typeof rawIt.id === 'string' && rawIt.id ? rawIt.id : 'itm_imp_' + i,
          name: name.slice(0, LIMITS.NAME_MAX),
          normalizedName: normalizeForComparison(name),
          category: category,
          quantity: qtyRes.value,
          unit: unit,
          estimatedUnitPrice: estRes.valid ? estRes.value : null,
          actualUnitPrice: actUnit,
          actualLineTotal: actLine,
          isFree: isFree,
          checked: checked,
          checkedAt: checked && typeof rawIt.checkedAt === 'string' ? rawIt.checkedAt : null
        });
      }
      sanitized.activeSession = {
        title: titleRes.valid ? titleRes.value : 'Compra del día',
        budget: cleanBudget,
        mode: s.mode === 'shopping' ? 'shopping' : 'planning',
        items: cleanItems,
        createdAt: typeof s.createdAt === 'string' ? s.createdAt : new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
    }

    if (payload.history !== undefined) {
      if (!Array.isArray(payload.history)) {
        return { valid: false, error: 'El historial en el respaldo no es válido.' };
      }
      const cleanHistory = [];
      for (let i = 0; i < payload.history.length; i++) {
        const rec = payload.history[i];
        if (!rec || typeof rec !== 'object' || !Array.isArray(rec.items)) {
          return { valid: false, error: 'Un registro del historial en el respaldo está dañado.' };
        }
        const tRes = validateListTitle(rec.title || 'Compra');
        const bRes = validateBudget(rec.budget);
        const spentRes = validatePrice(rec.totalSpent, { optional: false, allowZero: true });
        if (!bRes.valid || !spentRes.valid) {
          return { valid: false, error: 'Montos inválidos en el historial del respaldo.' };
        }
        const dateStr = typeof rec.dateISO === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rec.dateISO.slice(0, 10))
          ? rec.dateISO.slice(0, 10)
          : new Date().toISOString().slice(0, 10);
        cleanHistory.push({
          id: typeof rec.id === 'string' && rec.id ? rec.id : 'pur_imp_' + i,
          title: tRes.valid ? tRes.value : 'Compra',
          storeName: cleanText(rec.storeName || '').slice(0, LIMITS.STORE_MAX),
          dateISO: dateStr,
          completedAt: typeof rec.completedAt === 'string' ? rec.completedAt : dateStr + 'T12:00:00.000Z',
          budget: bRes.value,
          totalSpent: spentRes.value,
          totalSavedOrOver: roundCurrency(bRes.value - spentRes.value),
          itemsBoughtCount: rec.items.length,
          itemsPendingCount: Number(rec.itemsPendingCount) || 0,
          items: rec.items,
          pendingItemsSnapshot: Array.isArray(rec.pendingItemsSnapshot) ? rec.pendingItemsSnapshot : []
        });
      }
      sanitized.history = cleanHistory;
    }

    return { valid: true, value: sanitized };
  }

  return {
    CURRENCIES: CURRENCIES,
    UNITS: UNITS,
    UNIT_MAP: UNIT_MAP,
    CATEGORIES: CATEGORIES,
    LIMITS: LIMITS,
    toCents: toCents,
    fromCents: fromCents,
    roundCurrency: roundCurrency,
    roundQuantity: roundQuantity,
    computeLineTotal: computeLineTotal,
    formatMoney: formatMoney,
    formatQuantity: formatQuantity,
    cleanText: cleanText,
    normalizeForComparison: normalizeForComparison,
    escapeHtml: escapeHtml,
    escapeCsvCell: escapeCsvCell,
    parseLocaleNumber: parseLocaleNumber,
    validateEmail: validateEmail,
    validatePassword: validatePassword,
    getPasswordStrength: getPasswordStrength,
    validateDisplayName: validateDisplayName,
    validateCurrency: validateCurrency,
    validateBudget: validateBudget,
    validateListTitle: validateListTitle,
    validateCategoryName: validateCategoryName,
    validateQuantity: validateQuantity,
    validatePrice: validatePrice,
    validateItemInput: validateItemInput,
    validateCheckOffInput: validateCheckOffInput,
    computeSessionSummary: computeSessionSummary,
    validateFinalizePurchase: validateFinalizePurchase,
    validateDateRange: validateDateRange,
    parseAndValidateFirebaseConfig: parseAndValidateFirebaseConfig,
    validateBackupPayload: validateBackupPayload
  };
});
