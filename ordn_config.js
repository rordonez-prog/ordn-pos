// ══════════════════════════════════════════════════════════════
// ordn_config.js — ORDN POS v1.0
// Archivo de configuración central — importar en todos los HTML
// ══════════════════════════════════════════════════════════════

const ORDN = {
  supabaseUrl: 'https://ftdlfuzmyltdgisaevlf.supabase.co',
  supabaseKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZ0ZGxmdXpteWx0ZGdpc2FldmxmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY1Nzc2MDksImV4cCI6MjA5MjE1MzYwOX0.hXrxatR_r0aMBwMFHerqcsisk-GSPxGWoI5z28IciTI',
  version:     '1.0.0',
  appName:     'ORDN POS',
  logoUrl:     './Or_DN.PNG'
};

// ── Cliente Supabase global ────────────────────────────────────
const { createClient } = supabase;
const db = createClient(ORDN.supabaseUrl, ORDN.supabaseKey);

// ── Auth helpers ───────────────────────────────────────────────

// Obtener sesión activa
async function getSession() {
  const { data: { session } } = await db.auth.getSession();
  return session;
}

// Obtener usuario actual con su perfil ORDN
async function getCurrentUser() {
  const session = await getSession();
  if (!session) return null;

  const { data: user } = await db
    .from('users')
    .select('*, restaurants(*)')
    .eq('id', session.user.id)
    .single();

  return user;
}

// Verificar si hay sesión activa — redirige al login si no
async function requireAuth(redirectTo = './ordn_login_web.html') {
  const session = await getSession();
  if (!session) {
    window.location.href = redirectTo;
    return null;
  }
  return session;
}

// Cerrar sesión
async function signOut() {
  await db.auth.signOut();
  window.location.href = './ordn_login_web.html';
}

// ── Utilidades globales ────────────────────────────────────────

// Formatear moneda MXN
function formatMXN(amount) {
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN'
  }).format(amount || 0);
}

// Formatear fecha legible
function formatDate(dateStr) {
  if (!dateStr) return '—';
  return new Intl.DateTimeFormat('es-MX', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  }).format(new Date(dateStr));
}

// Mostrar toast de notificación
function showToast(message, type = 'success') {
  const colors = {
    success: '#30D158',
    error:   '#FF453A',
    warning: '#FFD60A',
    info:    '#0A84FF'
  };
  const toast = document.createElement('div');
  toast.style.cssText = `
    position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%);
    background: #1C1C1E; color: #fff; padding: 12px 20px;
    border-radius: 12px; font-size: 14px; font-weight: 500;
    border-left: 4px solid ${colors[type] || colors.info};
    box-shadow: 0 8px 32px rgba(0,0,0,0.4);
    z-index: 9999; opacity: 0; transition: opacity 0.2s;
    max-width: 320px; text-align: center;
  `;
  toast.textContent = message;
  document.body.appendChild(toast);
  requestAnimationFrame(() => toast.style.opacity = '1');
  setTimeout(() => {
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 200);
  }, 3000);
}

// Obtener restaurant_id del usuario actual (cacheado en sessionStorage)
async function getRestaurantId() {
  const cached = sessionStorage.getItem('ordn_restaurant_id');
  if (cached) return cached;

  const user = await getCurrentUser();
  if (user?.restaurant_id) {
    sessionStorage.setItem('ordn_restaurant_id', user.restaurant_id);
    return user.restaurant_id;
  }
  return null;
}

// ── Realtime helper ────────────────────────────────────────────
function subscribeToTable(table, restaurantId, callback) {
  return db
    .channel(`${table}_changes`)
    .on('postgres_changes', {
      event: '*',
      schema: 'public',
      table: table,
      filter: `restaurant_id=eq.${restaurantId}`
    }, callback)
    .subscribe();
}

// ── Facturapi ──────────────────────────────────────────────────
// IMPORTANTE: La User Secret Key NUNCA debe exponerse en frontend.
// En producción, estas llamadas deben ir a través de un Edge Function
// de Supabase (server-side). Aquí se documenta el flujo completo.
//
// Arquitectura recomendada:
//   Browser → Supabase Edge Function → Facturapi API
//
// Edge Functions disponibles (crear en Supabase Dashboard):
//   POST /functions/v1/facturapi-crear-org     → crea organización
//   POST /functions/v1/facturapi-emitir        → timbra CFDI
//   POST /functions/v1/facturapi-cancelar      → cancela CFDI

const FACTURAPI = {
  // Sandbox (pruebas — timbres no tienen validez fiscal)
  sandboxUrl:    'https://www.facturapi.io/v2',
  // Producción (descomentar cuando estés listo)
  // prodUrl:    'https://www.facturapi.io/v2',

  // Keys (guardar en Supabase Secrets, NO aquí en producción)
  // sandboxUserKey: 'sk_test_...',   // User Key para crear organizaciones
  // sandboxOrgKey:  'sk_test_...',   // Org Key para timbrar (por restaurante)

  // Ambiente activo
  sandbox: true,
};

/**
 * Crear organización Facturapi para un restaurante nuevo
 * Llamar desde ordn_registro.html después de INSERT en restaurants
 *
 * @param {string} restaurantName - Nombre del restaurante
 * @param {string} restaurantId   - UUID del restaurante en Supabase
 * @returns {string|null}         - facturapi_org_id o null si falla
 *
 * EN PRODUCCIÓN: esto va en una Supabase Edge Function, no en el browser.
 * La USER SECRET KEY nunca debe estar en el frontend.
 */
async function facturapi_crearOrganizacion(restaurantName, restaurantId) {
  try {
    // En producción: llamar al Edge Function
    // const res = await fetch('/functions/v1/facturapi-crear-org', {
    //   method: 'POST',
    //   headers: { 'Content-Type': 'application/json',
    //              'Authorization': `Bearer ${(await getSession()).access_token}` },
    //   body: JSON.stringify({ name: restaurantName, restaurant_id: restaurantId })
    // });

    // SIMULACIÓN (sandbox sin key expuesta):
    console.log(`[Facturapi] Crear org para: ${restaurantName}`);
    const mockOrgId = 'org_' + Math.random().toString(36).substr(2, 16);

    // Guardar facturapi_org_id en la tabla restaurants
    await db.from('restaurants')
      .update({ facturapi_org_id: mockOrgId })
      .eq('id', restaurantId);

    console.log(`[Facturapi] Org creada: ${mockOrgId}`);
    return mockOrgId;
  } catch (e) {
    console.error('[Facturapi] Error al crear org:', e);
    return null;
  }
}

/**
 * Emitir CFDI 4.0 para una orden pagada
 *
 * @param {object} params
 *   - orgId:       facturapi_org_id del restaurante
 *   - orgApiKey:   API key de la organización (de Supabase Secrets)
 *   - orderId:     UUID de la orden en Supabase
 *   - total:       monto total de la factura
 *   - items:       array de { description, product_key, unit_key, quantity, price }
 *   - customer:    { legal_name, tax_id, email, address: { zip, country } }
 *   - paymentForm: clave SAT (ver FACTURAPI_FORMAS_PAGO)
 *   - usoCFDI:     clave SAT (ver FACTURAPI_USOS_CFDI)
 *
 * @returns {object|null} CFDI timbrado o null si falla
 */
async function facturapi_emitirCFDI(params) {
  const { orgId, orderId, total, items, customer, paymentForm, usoCFDI } = params;

  try {
    // En producción: Edge Function que tiene la org API key en Supabase Secrets
    // const res = await fetch('/functions/v1/facturapi-emitir', {
    //   method: 'POST',
    //   headers: {
    //     'Content-Type': 'application/json',
    //     'Authorization': `Bearer ${(await getSession()).access_token}`
    //   },
    //   body: JSON.stringify({ org_id: orgId, order_id: orderId, customer, items, payment_form: paymentForm, use: usoCFDI })
    // });
    // const cfdi = await res.json();

    // ── Estructura real del POST a Facturapi ──
    // POST https://www.facturapi.io/v2/invoices
    // Authorization: Bearer {org_api_key}
    // {
    //   "customer": {
    //     "legal_name": customer.legal_name,
    //     "tax_id":     customer.tax_id,   // RFC
    //     "tax_system": "601",             // Régimen fiscal
    //     "email":      customer.email,
    //     "address":    { "zip": customer.zip, "country": "MEX" }
    //   },
    //   "items": items.map(i => ({
    //     "quantity":     i.quantity,
    //     "product": {
    //       "description":   i.description,
    //       "product_key":   i.product_key || "90101501",  // Alimentos preparados
    //       "unit_key":      i.unit_key    || "E48",       // Unidad de servicio
    //       "price":         i.price,
    //       "tax_included":  true
    //     }
    //   })),
    //   "payment_form": paymentForm || "03",  // 03=Transferencia, 01=Efectivo, 28=Tarjeta
    //   "use":          usoCFDI    || "G03",  // G03=Gastos generales
    // }

    // SIMULACIÓN sandbox:
    console.log('[Facturapi] Emitir CFDI para orden:', orderId, 'total:', total);
    const mockCFDI = {
      id:               'cfdi_' + Math.random().toString(36).substr(2, 16),
      folio_number:     Math.floor(Math.random() * 9000) + 1000,
      uuid:             'XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX'.replace(/X/g, ()=>'0123456789ABCDEF'[Math.floor(Math.random()*16)]),
      total,
      status:           'valid',
      verification_url: 'https://verificacfdi.facturaelectronica.sat.gob.mx',
      pdf_url:          '#',
      xml_url:          '#',
    };

    // Registrar en Supabase
    await db.from('invoices').insert({
      restaurant_id:    (await getCurrentUser())?.restaurant_id,
      order_id:         orderId,
      facturapi_id:     mockCFDI.id,
      folio:            mockCFDI.folio_number,
      uuid:             mockCFDI.uuid,
      total,
      status:           'valid',
      customer_rfc:     customer?.tax_id,
      customer_name:    customer?.legal_name,
    }).select().single();

    return mockCFDI;

  } catch (e) {
    console.error('[Facturapi] Error al emitir CFDI:', e);
    return null;
  }
}

/**
 * Cancelar CFDI
 * @param {string} cfdiId        - facturapi invoice id
 * @param {string} motivo        - "01" Comprobante con errores / "02" No se llevó a cabo op. / "03" No se encontró / "04" Sustitución
 * @param {string} uuid_sust     - UUID del CFDI sustituto (solo motivo 01)
 */
async function facturapi_cancelarCFDI(cfdiId, motivo = '02', uuid_sust = null) {
  try {
    console.log('[Facturapi] Cancelar:', cfdiId, 'motivo:', motivo);
    // En producción: Edge Function
    // DELETE https://www.facturapi.io/v2/invoices/{id}/cancel?motive={motivo}
    return { status: 'cancelled' };
  } catch (e) {
    console.error('[Facturapi] Error al cancelar:', e);
    return null;
  }
}

// Catálogos SAT más usados en restaurantes
const FACTURAPI_FORMAS_PAGO = {
  'Efectivo':     '01',
  'Cheque':       '02',
  'Transferencia':'03',
  'Tarjeta crédito': '04',
  'Monedero elec':'05',
  'Tarjeta débito':'28',
  'Vales de despensa':'08',
};

const FACTURAPI_USOS_CFDI = [
  { clave:'G01', desc:'Adquisición de mercancias' },
  { clave:'G03', desc:'Gastos en general' },
  { clave:'D01', desc:'Honorarios médicos y dentales' },
  { clave:'S01', desc:'Sin efectos fiscales' },
  { clave:'CP01', desc:'Pagos' },
];

// Clave de producto SAT para restaurantes (alimentos y bebidas preparadas)
const FACTURAPI_CLAVES_PRODUCTO = {
  'alimentos':    '90101501',
  'bebidas':      '50202201',
  'alcohol':      '50201701',
  'servicio':     '90101803',
};

console.log(`%c ORDN POS v${ORDN.version} — Supabase conectado ✓`, 
  'background:#FF8660;color:#000;padding:4px 8px;border-radius:4px;font-weight:bold');
console.log('%c Facturapi: modo ' + (FACTURAPI.sandbox ? 'SANDBOX' : 'PRODUCCIÓN'),
  'background:#0A84FF;color:#fff;padding:4px 8px;border-radius:4px;font-weight:bold');
