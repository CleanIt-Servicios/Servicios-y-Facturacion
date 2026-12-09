// ============================================================
// CLEAN IT v2 — Estructura fragmentada
// Andamiaje base. Sin funciones de negocio todavía.
//
// MODELO DE DATOS (refleja las 8 hojas):
//   servicios      hoja 1 → S001: nombre, tipo, cuit, mail, razonSocial, estado, fechaBaja, motivoBaja
//   facturacion    hoja 2 → S001: valorHora, tipoFactura, tipoContrato, montoFijo
//   operarios      hoja 3 → O001: nombreCompleto, jornada, estado
//   supervisores   hoja 4 → P001: nombreCompleto, cargo, estado
//   distribucion   hoja 5 → S001: [turnos → cada turno con id, frecuencia, dias, entrada, salida]
//   movimientos    hoja 8 → M0001: svcId, turnoId, fecha/rango, tipo, quien(P), timestamp
//   (planilla hoja 6 y prefacturación hoja 7 se calculan en memoria)
// ============================================================

const APP = {
  screen: "servicios",
  mes: { y: new Date().getFullYear(), m: new Date().getMonth() },

  // --- Hojas base ---
  servicios: [],      // hoja 1
  facturacion: [],    // hoja 2  (1 fila por servicio, ligada por svcId)
  operarios: [],      // hoja 3
  supervisores: [],   // hoja 4
  distribucion: [],   // hoja 5  (1 fila por servicio, con array de turnos)
  movimientos: [],    // hoja 8
  reclamos: [],       // hoja 9  (reclamos de facturación)
  cobranzas: [],      // hoja 10 (facturas de Xubio + cobros)
  precios: [],        // hoja 11 (lista de precios: valores sin IVA)
  aumentos: [],       // hoja 12 (historial de aumentos de precios)
  planillaOp: [],     // hoja 13 (parte diario por operario — independiente del servicio)

  // --- Auth ---
  auth: {
    perfil: null,     // "rrhh" | "facturacion" | "jefe" | "supervisor"
    usuario: null,    // nombre mostrado
    supervisorId: null, // P-id si es supervisor
  },

  // --- Contadores de ID (para prefijos únicos) ---
  contadores: { S: 0, O: 0, P: 0, M: 0, R: 0, V: 0, A: 0 },
};

// ============================================================
// USUARIOS Y PERMISOS
// ============================================================
// Los supervisores reales viven en APP.supervisores (hoja 4) con su ID P.
// Estos son los accesos de login. Las claves se pueden cambiar desde Config.
const USUARIOS_LOGIN = {
  rrhh:        { nombre: "RRHH",           perfil: "rrhh",        clave: "cleanit2024" },
  facturacion: { nombre: "Facturación",    perfil: "facturacion", clave: "factura2024" },
  comercial:   { nombre: "Comercial",      perfil: "comercial",   clave: "comercial2024" },
};

const PERMISOS = {
  rrhh: {
    screens: ["servicios","bajas","operarios","personal","distribucion","control","movimientos","prefac","balance","comparativa","cobranzas","precios","reclamos","config"],
    editar: true, verValores: true, verFacturacion: true, darBaja: true, configurar: true, verTodo: true,
  },
  facturacion: {
    screens: ["servicios","prefac","balance","comparativa","cobranzas","precios","movimientos","reclamos","comercial","comercial-bajas"],
    editar: false, verValores: true, verFacturacion: true, darBaja: false, configurar: false, verTodo: true,
  },
  jefe: {
    screens: ["servicios","control","movimientos"],
    editar: false, verValores: false, verFacturacion: false, darBaja: false, configurar: false, verTodo: true,
  },
  supervisor: {
    screens: ["servicios","control"],
    editar: false, verValores: false, verFacturacion: false, darBaja: false, configurar: false, verTodo: false,
  },
  comercial: {
    screens: ["comercial","comercial-bajas"],
    editar: false, verValores: true, verFacturacion: false, darBaja: false, configurar: false, verTodo: true,
  },
};

function puedeVer(screen){ const p=APP.auth.perfil; return p ? PERMISOS[p].screens.includes(screen) : false; }
function tienePermiso(k){ const p=APP.auth.perfil; return p ? PERMISOS[p][k]===true : false; }

// ============================================================
// IDs CON PREFIJO — nunca se reutilizan, nunca se confunden
// ============================================================
function nuevoId(prefijo){
  APP.contadores[prefijo] = (APP.contadores[prefijo]||0) + 1;
  const n = String(APP.contadores[prefijo]).padStart(prefijo==="M"?4:3, "0");
  guardarLocal();
  return prefijo + n;
}

// ============================================================
// PERSISTENCIA — localStorage + Google Sheets
// ============================================================
const LS_KEY = "cleanit_v2";

// ============================================================
// SEGURIDAD DE ENTORNO  ← LEER ANTES DE SUBIR A GITHUB
// ------------------------------------------------------------
// Dos cosas tienen que ir SIEMPRE de la mano y apuntar al mismo lado:
//   1) SCRIPT_URL          → la URL del Apps Script de esa planilla
//   2) ENTORNO_ESPERADO    → qué planilla DEBE tocar esta app
//
// Cuando la app arranca, le pregunta a la base "¿quién sos?" y
// compara con ENTORNO_ESPERADO. Si no coinciden, se BLOQUEA sola y
// avisa en rojo — así nunca más la main termina escribiendo en la
// planilla de prueba (ni al revés).
//
//   rama MAIN (producción) → ENTORNO_ESPERADO = "PRODUCCION" + URL real
//   rama de pruebas        → ENTORNO_ESPERADO = "TESTEO"     + URL de prueba
// ============================================================

// ---- MAIN (PRODUCCIÓN) — la planilla real, donde se factura ----
const ENTORNO_ESPERADO = "PRODUCCION";
const SCRIPT_URL = "https://script.google.com/macros/s/AKfycbw6YtTBxJ3COqwxBWI2py1zNJuEP9SY8-7nhiv-2U-rEwCePKVp9QfKYHc5lEaTFeTx/exec";  // Base PRODUCCIÓN (la real)

// ---- Para la rama de PRUEBAS, reemplazá las 2 líneas de arriba por: ----
// const ENTORNO_ESPERADO = "TESTEO";
// const SCRIPT_URL = "https://script.google.com/macros/s/AKfycbw3whyuVsG4OwkQIMSoEc31lCDSdHqs-DiIN-bVYJq0Q4T26NNkGIyw_oFGer4kKnnH/exec";  // Base TESTEO

// Entorno confirmado por la base (se completa al cargar). null = sin verificar todavía.
let ENTORNO_REAL = null;
let ENTORNO_BLOQUEADO = false;

// Nota: si el entorno quedó bloqueado por no coincidir la identidad,
// driveActivo() devuelve false → se cortan TODAS las lecturas y escrituras
// a la planilla. La app sigue mostrando lo local, pero no toca la base.
function driveActivo(){ return !ENTORNO_BLOQUEADO && SCRIPT_URL && SCRIPT_URL.indexOf("/exec") > 0; }

// ============================================================
// VERIFICACIÓN DE ENTORNO + CARTEL VISIBLE
// ============================================================
// La base declara su identidad (entorno). Comparamos con lo que
// ESTA app espera (ENTORNO_ESPERADO):
//   - coincide           → cartel del color del entorno, todo normal
//   - NO coincide        → bloqueo total + alerta roja a pantalla completa
//   - la base no declara → cartel ámbar "sin verificar" (no bloquea)
function verificarEntorno(entornoBase){
  ENTORNO_REAL = entornoBase || null;

  // La base no declara identidad (Apps Script viejo): avisar pero no bloquear.
  if(!entornoBase){
    pintarBanner("warn");
    return true;
  }

  // Coincide: todo bien.
  if(String(entornoBase).toUpperCase() === String(ENTORNO_ESPERADO).toUpperCase()){
    ENTORNO_BLOQUEADO = false;
    pintarBanner("ok");
    return true;
  }

  // NO coincide: esta app apunta a la planilla equivocada. Bloquear.
  ENTORNO_BLOQUEADO = true;
  bloquearPorEntorno(entornoBase);
  return false;
}

// Cartel visible siempre en pantalla (esquina superior derecha).
// estado: "ok" | "warn" | "pending"
function pintarBanner(estado){
  let el = document.getElementById("env-badge");
  if(!el){
    el = document.createElement("div");
    el.id = "env-badge";
    document.body.appendChild(el);
  }
  const esProd = String(ENTORNO_ESPERADO).toUpperCase() === "PRODUCCION";
  const nombre = esProd ? "PRODUCCIÓN" : "TESTEO";
  el.className = "env-badge " + (esProd ? "env-prod" : "env-test") + (estado==="warn" ? " env-unver" : "");

  let marca = "";
  if(estado === "ok")        marca = "✓";
  else if(estado === "warn") marca = "⚠ sin verificar";
  else                       marca = "…";

  el.innerHTML = `<span class="env-dot"></span>${nombre} <span class="env-mark">${marca}</span>`;
  el.title = estado==="warn"
    ? "La base no confirmó su identidad. Actualizá el Apps Script para activar la verificación."
    : `Conectado a la planilla de ${nombre}`;
}

// Pantalla roja bloqueante cuando la identidad no coincide.
function bloquearPorEntorno(entornoBase){
  let ov = document.getElementById("env-block");
  if(!ov){
    ov = document.createElement("div");
    ov.id = "env-block";
    document.body.appendChild(ov);
  }
  const espProd = String(ENTORNO_ESPERADO).toUpperCase()==="PRODUCCION";
  const baseProd = String(entornoBase).toUpperCase()==="PRODUCCION";
  ov.innerHTML = `
    <div class="env-block-box">
      <div class="env-block-icon">⛔</div>
      <h2>Base equivocada — app bloqueada</h2>
      <p>Esta app está preparada para la planilla
         <b>${espProd?"PRODUCCIÓN":"TESTEO"}</b>,
         pero la base que respondió dice ser
         <b>${baseProd?"PRODUCCIÓN":"TESTEO"}</b>.</p>
      <p class="env-block-warn">No se cargó ni se guardó nada, para no mezclar datos.</p>
      <p class="env-block-hint">Revisá que la URL del Apps Script (SCRIPT_URL) sea la de la
         planilla correcta antes de usar la app. Si no sabés qué pasó, avisá a Manu
         <b>antes</b> de tocar nada.</p>
    </div>`;
  ov.style.display = "flex";
}

function guardarLocal(){
  try{
    localStorage.setItem(LS_KEY, JSON.stringify({
      servicios: APP.servicios,
      facturacion: APP.facturacion,
      operarios: APP.operarios,
      supervisores: APP.supervisores,
      distribucion: APP.distribucion,
      movimientos: APP.movimientos,
      reclamos: APP.reclamos,
      cobranzas: APP.cobranzas,
      precios: APP.precios,
      aumentos: APP.aumentos,
      planillaOp: APP.planillaOp,
      contadores: APP.contadores,
    }));
  }catch(e){ console.error("Error guardando local:", e); }
}

function cargarLocal(){
  try{
    const raw = localStorage.getItem(LS_KEY);
    if(!raw) return false;
    const d = JSON.parse(raw);
    APP.servicios    = d.servicios    || [];
    APP.facturacion  = d.facturacion  || [];
    APP.operarios    = d.operarios    || [];
    APP.supervisores = d.supervisores || [];
    APP.distribucion = d.distribucion || [];
    APP.movimientos  = d.movimientos  || [];
    APP.reclamos     = d.reclamos     || [];
    APP.cobranzas    = d.cobranzas    || [];
    APP.precios      = d.precios      || [];
    APP.aumentos     = d.aumentos     || [];
    APP.planillaOp   = (d.planillaOp   || []).map(normalizarParte);
    APP.contadores   = d.contadores   || { S:0, O:0, P:0, M:0, R:0 };
    return true;
  }catch(e){ console.error("Error cargando local:", e); return false; }
}

// ---- Sincronización con Drive ----
async function cargarDeDrive(){
  if(!driveActivo()) return false;
  try{
    showLoading("⏳ Cargando desde Drive...");
    const resp = await fetch(SCRIPT_URL + "?action=getData");
    const data = await resp.json();
    // --- VERIFICACIÓN DE IDENTIDAD ---
    // La base nos dice quién es (data.entorno). Si no es la que esta app
    // espera, NO cargamos ni guardamos nada: bloqueamos y avisamos.
    if(!verificarEntorno(data.entorno)){
      hideLoading();
      return false;
    }
    if(data.ok){
      APP.servicios    = (data.servicios || []).map(normalizarServicio);
      APP.facturacion  = data.facturacion  || [];
      APP.operarios    = data.operarios    || [];
      APP.supervisores = data.supervisores || [];
      APP.distribucion = data.distribucion || [];
      APP.movimientos  = (data.movimientos || []).map(normalizarMovimiento);
      APP.reclamos     = data.reclamos || [];
      APP.cobranzas    = (data.cobranzas || []).map(normalizarCobranza);
      APP.precios      = data.precios || [];
      APP.aumentos     = data.aumentos || [];
      APP.planillaOp   = (data.planillaOp || []).map(normalizarParte);
      // Recalcular contadores desde los IDs existentes (para no repetir)
      recalcularContadores();
      guardarLocal();
      hideLoading();
      return true;
    }
    hideLoading();
    return false;
  }catch(e){
    console.error("Error cargando de Drive:", e);
    hideLoading();
    return false;
  }
}

function recalcularContadores(){
  const maxId = (arr, pref) => arr.reduce((mx,x) => {
    const s = String(x.id||x.svcId||"");
    if(s.startsWith(pref)){ const n=parseInt(s.slice(pref.length))||0; return Math.max(mx,n); }
    return mx;
  }, 0);
  APP.contadores = {
    S: maxId(APP.servicios, "S"),
    O: maxId(APP.operarios, "O"),
    P: maxId(APP.supervisores, "P"),
    M: maxId(APP.movimientos, "M"),
    R: maxId(APP.reclamos, "R"),
    V: maxId(APP.precios, "V"),
    A: maxId(APP.aumentos, "A"),
  };
}

// Guardar un servicio completo (servicios + facturacion + distribucion) en Drive
async function driveSaveServicio(svcId){
  if(!driveActivo()) return;
  const s = APP.servicios.find(x => x.id === svcId);
  if(!s) return;
  const fac = APP.facturacion.find(x => x.svcId === svcId) || {};
  const dist = APP.distribucion.find(x => x.svcId === svcId) || {turnos:[]};
  try{
    await fetch(SCRIPT_URL, { method:"POST", body: JSON.stringify({
      action:"upsertServicio",
      servicio: {...s, facturacion: fac, distribucion: dist},
    })});
  }catch(e){ console.error("driveSaveServicio:", e); }
}

async function driveBajaServicio(id, estado, fechaBaja, motivoBaja){
  if(!driveActivo()) return;
  try{
    await fetch(SCRIPT_URL, { method:"POST", body: JSON.stringify({
      action:"bajaServicio", id, estado, fechaBaja, motivoBaja,
    })});
  }catch(e){ console.error("driveBajaServicio:", e); }
}

async function driveSaveOperario(id){
  if(!driveActivo()) return;
  const o = APP.operarios.find(x => x.id === id);
  if(!o) return;
  try{
    await fetch(SCRIPT_URL, { method:"POST", body: JSON.stringify({ action:"upsertOperario", operario:o })});
  }catch(e){ console.error(e); }
}

// ID propio para los partes diarios de operario (independiente de contadores)
function nuevoIdParte(){ return "J" + Date.now() + Math.floor(Math.random()*1000); }

async function drivePlanillaOpSave(id){
  if(!driveActivo()) return;
  const p = APP.planillaOp.find(x => x.id === id);
  if(!p) return;
  try{
    await fetch(SCRIPT_URL, { method:"POST", body: JSON.stringify({ action:"upsertPlanillaOp", parte:p })});
  }catch(e){ console.error(e); }
}
async function drivePlanillaOpDelete(id){
  if(!driveActivo()) return;
  try{
    await fetch(SCRIPT_URL, { method:"POST", body: JSON.stringify({ action:"deletePlanillaOp", id:id })});
  }catch(e){ console.error(e); }
}
// Guardado en LOTE: todas las filas en una sola llamada (evita que se pierdan al mandar en paralelo)
async function drivePlanillaOpBulk(lista){
  if(!driveActivo() || !lista || !lista.length) return;
  try{
    showLoading(`💾 Guardando ${lista.length} día(s)...`);
    const resp = await fetch(SCRIPT_URL, { method:"POST", body: JSON.stringify({ action:"upsertPlanillaOpBulk", partes:lista })});
    await resp.json();
  }catch(e){ console.error(e); alert("Hubo un problema guardando. Revisá la conexión y probá de nuevo."); }
  hideLoading();
}

async function driveSaveSupervisor(id){
  if(!driveActivo()) return;
  const s = APP.supervisores.find(x => x.id === id);
  if(!s) return;
  try{
    await fetch(SCRIPT_URL, { method:"POST", body: JSON.stringify({ action:"upsertSupervisor", supervisor:s })});
  }catch(e){ console.error(e); }
}

async function driveAddMovimiento(mov){
  if(!driveActivo()) return;
  try{
    await fetch(SCRIPT_URL, { method:"POST", body: JSON.stringify({ action:"addMovimiento", movimiento:mov })});
  }catch(e){ console.error(e); }
}

async function driveDeleteMovimiento(movId){
  if(!driveActivo()) return;
  try{
    await fetch(SCRIPT_URL, { method:"POST", body: JSON.stringify({ action:"deleteMovimiento", id:movId })});
  }catch(e){ console.error(e); }
}

async function driveSaveReclamo(id){
  if(!driveActivo()) return;
  const r = APP.reclamos.find(x => x.id === id);
  if(!r) return;
  try{
    await fetch(SCRIPT_URL, { method:"POST", body: JSON.stringify({ action:"upsertReclamo", reclamo:r })});
  }catch(e){ console.error(e); }
}

async function driveDeleteReclamo(id){
  if(!driveActivo()) return;
  try{
    await fetch(SCRIPT_URL, { method:"POST", body: JSON.stringify({ action:"deleteReclamo", id:id })});
  }catch(e){ console.error(e); }
}

// Guarda una factura de cobranza (upsert por número de factura = id)
async function driveSaveCobranza(id){
  if(!driveActivo()) return;
  const c = APP.cobranzas.find(x => x.id === id);
  if(!c) return;
  try{
    await fetch(SCRIPT_URL, { method:"POST", body: JSON.stringify({ action:"upsertCobranza", cobranza:c })});
  }catch(e){ console.error(e); }
}

// Guarda muchas facturas de cobranza de una (para la importación del Excel)
async function driveSaveCobranzasBulk(lista){
  if(!driveActivo()) return {ok:0, fail:0};
  let ok=0, fail=0;
  for(let i=0; i<lista.length; i++){
    showLoading(`💾 Guardando factura ${i+1}/${lista.length}...`);
    try{
      const resp = await fetch(SCRIPT_URL, { method:"POST", body: JSON.stringify({ action:"upsertCobranza", cobranza:lista[i] })});
      const d = await resp.json();
      d.ok ? ok++ : fail++;
    }catch(e){ fail++; }
  }
  hideLoading();
  return {ok, fail};
}

async function driveDeleteCobranza(id){
  if(!driveActivo()) return;
  try{
    await fetch(SCRIPT_URL, { method:"POST", body: JSON.stringify({ action:"deleteCobranza", id:id })});
  }catch(e){ console.error(e); }
}

async function driveSavePrecio(id){
  if(!driveActivo()) return;
  const p = APP.precios.find(x => x.id === id);
  if(!p) return;
  try{
    await fetch(SCRIPT_URL, { method:"POST", body: JSON.stringify({ action:"upsertPrecio", precio:p })});
  }catch(e){ console.error(e); }
}

async function driveDeletePrecio(id){
  if(!driveActivo()) return;
  try{
    await fetch(SCRIPT_URL, { method:"POST", body: JSON.stringify({ action:"deletePrecio", id:id })});
  }catch(e){ console.error(e); }
}

async function driveSaveAumento(id){
  if(!driveActivo()) return;
  const a = APP.aumentos.find(x => x.id === id);
  if(!a) return;
  try{
    await fetch(SCRIPT_URL, { method:"POST", body: JSON.stringify({ action:"upsertAumento", aumento:a })});
  }catch(e){ console.error(e); }
}

async function driveDeleteAumento(id){
  if(!driveActivo()) return;
  try{
    await fetch(SCRIPT_URL, { method:"POST", body: JSON.stringify({ action:"deleteAumento", id:id })});
  }catch(e){ console.error(e); }
}

// ============================================================
// AUTH
// ============================================================
function intentarLogin(){
  const userKey = document.getElementById("login-usuario").value;
  const clave   = document.getElementById("login-clave").value;
  const err     = document.getElementById("login-error");

  let usr = USUARIOS_LOGIN[userKey];
  // Si no es un usuario fijo, buscar entre supervisores (hoja 4) por su ID
  if(!usr){
    const sup = APP.supervisores.find(s => s.id === userKey && s.estado === "activo");
    if(sup){
      usr = {
        nombre: sup.nombreCompleto,
        perfil: sup.cargo === "jefe" ? "jefe" : "supervisor",
        clave: sup.clave || "super2024",
        supervisorId: sup.id,
      };
    }
  }

  if(!usr || clave !== usr.clave){
    err.textContent = "Contraseña incorrecta";
    err.style.display = "block";
    return;
  }

  APP.auth.perfil = usr.perfil;
  APP.auth.usuario = usr.nombre;
  APP.auth.supervisorId = usr.supervisorId || null;
  sessionStorage.setItem("cleanit_v2_sesion", JSON.stringify(APP.auth));

  APP.screen = PERMISOS[usr.perfil].screens[0];
  render();

  // Ahora que entró, traer lo último de Drive (ya no molesta al login)
  if(driveActivo()){
    cargarDeDrive().then(ok => { if(ok) render(); });
  }
}

function cerrarSesion(){
  APP.auth = { perfil:null, usuario:null, supervisorId:null };
  sessionStorage.removeItem("cleanit_v2_sesion");
  render();
}

function restaurarSesion(){
  try{
    const raw = sessionStorage.getItem("cleanit_v2_sesion");
    if(raw){
      const s = JSON.parse(raw);
      if(s && s.perfil){ APP.auth = s; }
    }
  }catch(e){}
}

// ============================================================
// NAVEGACIÓN
// ============================================================
const SCREENS = {
  servicios:    { titulo: "Servicios",        icono: "M4 6a2 2 0 012-2h12a2 2 0 012 2v12a2 2 0 01-2 2H6a2 2 0 01-2-2z M4 10h16" },
  operarios:    { titulo: "Operarios",        icono: "M17 20h5v-2a4 4 0 00-3-3.87M9 20H4v-2a4 4 0 013-3.87m6-1.13a4 4 0 100-8 4 4 0 000 8z" },
  personal:     { titulo: "Supervisores",     icono: "M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" },
  distribucion: { titulo: "Distribución",     icono: "M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" },
  control:      { titulo: "Control de horas", icono: "M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" },
  movimientos:  { titulo: "Movimientos",      icono: "M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" },
  prefac:       { titulo: "Prefacturación",   icono: "M9 7h6m-6 4h6m-6 4h4m-8 4h12a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v14a2 2 0 002 2z" },
  balance:      { titulo: "Balance de horas", icono: "M3 6l3 1m0 0l-3 9a5 5 0 006 0M6 7l3 9M6 7l6-2m6 2l3-1m-3 1l-3 9a5 5 0 006 0m-6-9l6-2m0-2v2m0 16V5" },
  comparativa:  { titulo: "Vendido vs facturado", icono: "M9 17V9m4 8V5m4 12v-7M3 21h18" },
  cobranzas:    { titulo: "Cobranzas",        icono: "M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" },
  precios:      { titulo: "Lista de precios", icono: "M7 7h.01M7 3h5a1.99 1.99 0 011.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.99 1.99 0 013 12V7a4 4 0 014-4z" },
  reclamos:     { titulo: "Reclamos",         icono: "M12 9v2m0 4h.01M5 19h14a2 2 0 001.84-2.75L13.74 4a2 2 0 00-3.5 0L3.16 16.25A2 2 0 005 19z" },
  comercial:    { titulo: "Comercial",        icono: "M3 3v18h18M18 17V9M13 17V5M8 17v-3" },
  bajas:        { titulo: "Bajas",             icono: "M18 6L6 18M6 6l12 12" },
  "comercial-bajas": { titulo: "Bajas", icono: "M18 6L6 18M6 6l12 12" },
  config:       { titulo: "Configuración",    icono: "M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" },
};

const NAV_GROUPS = [
  { label: "Operaciones", items: ["servicios","bajas","distribucion","control"] },
  { label: "Personal",    items: ["operarios","personal"] },
  { label: "Gestión",     items: ["movimientos","prefac","balance","comparativa","cobranzas","precios","reclamos"] },
  { label: "Comercial",   items: ["comercial","comercial-bajas"] },
  { label: "Sistema",     items: ["config"] },
];

function go(screen){
  if(!puedeVer(screen)) return;
  APP.screen = screen;
  render();
  closeSidebar();
}

function renderNav(){
  const nav = document.getElementById("nav");
  let html = "";
  NAV_GROUPS.forEach(grupo => {
    const visibles = grupo.items.filter(s => puedeVer(s));
    if(!visibles.length) return;
    html += `<div class="nav-section">${grupo.label}</div>`;
    visibles.forEach(s => {
      const sc = SCREENS[s];
      html += `<div class="nav-item ${APP.screen===s?"active":""}" onclick="go('${s}')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="${sc.icono}"/></svg>
        ${sc.titulo}
      </div>`;
    });
  });
  nav.innerHTML = html;
}

function closeSidebar(){ document.getElementById("sidebar").classList.remove("open"); }

function cerrarModal(){
  const m = document.getElementById("modal");
  if(m){ m.style.display = "none"; m.innerHTML = ""; }
}

// ============================================================
// LOADING
// ============================================================
let _loadingTimer = null;
function showLoading(msg){
  const el = document.getElementById("loading");
  el.textContent = msg;
  el.style.display = "block";
}
function hideLoading(){
  document.getElementById("loading").style.display = "none";
}

// ============================================================
// PANTALLAS — placeholders por ahora (sin funciones de negocio)
// ============================================================
function placeholder(titulo, desc, extra){
  return `<div class="card"><div class="placeholder">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
    <h3>${titulo}</h3>
    <p>${desc}</p>
    ${extra||`<span class="empty-tag">Pantalla lista — función por agregar</span>`}
  </div></div>`;
}

function facDe(svcId){ return APP.facturacion.find(f => f.svcId === svcId) || {}; }

// Período de facturación del servicio: "30" (día 30, la mayoría) o "15" (día 15, los nuevos).
// Si el servicio no tiene período guardado, se asume "30".
function periodoDe(svcId){ return (String(facDe(svcId).periodoFac).trim() === "15") ? "15" : "30"; }
const PERIODO_LABEL = { "30":"Día 30", "15":"Día 15" };
function distDe(svcId){ return APP.distribucion.find(d => d.svcId === svcId) || { svcId, turnos:[] }; }

// ============================================================
// BALANCE DE HORAS
// ============================================================
// Multiplicador teórico semanal → mensual (acordado: ×4 parejo).
const BAL_X = 4;

// Qué detalle está desplegado en Balance: "contratadas" | "vendidas" | null
let BAL_ABIERTO = null;
function setBalAbierto(k){ BAL_ABIERTO = (BAL_ABIERTO === k) ? null : k; render(); }

// Horas semanales teóricas de un servicio, salen de su distribución de turnos
// (cada día de cada turno por su horario). Sirve igual para abonos y por hora.
function horasSemanalesServicio(svcId){
  const turnos = (distDe(svcId).turnos) || [];
  let hs = 0;
  turnos.forEach(t => (t.dias||[]).forEach(dw => {
    const hd = horarioDia(t, dw);
    hs += hsEntreHorarios(hd.entrada, hd.salida);
  }));
  return hs;
}

// Horas pagadas = suma de las planillas de operario del mes (fuente de verdad del pago).
// Feriado trabajado cuenta sus horas x1; feriado no trabajado y ausente = 0 hs.
function consolidadoPagadas(y,m){
  const pref = `${y}-${String(m+1).padStart(2,"0")}`;
  const porOp={};
  APP.planillaOp.filter(p=>String(p.fecha||"").startsWith(pref)).forEach(p=>{
    const opp=APP.operarios.find(o=>o.id===p.opId);
    if(opp && !dentroDeRango(opp, p.fecha)) return;   // fuera del período de empleo (alta/baja): no cuenta
    if(!porOp[p.opId]){ porOp[p.opId]={op:opp||{id:p.opId,nombreCompleto:"(operario borrado)"},hs:0,feriado:0,feriadoNT:0,ausJust:0,ausencias:0,_ferDias:new Set(),_ferNTDias:new Set(),_ajDias:new Set()}; }
    const R=porOp[p.opId];
    if(p.tipo==="ausente"){ R.ausencias++; return; }
    if(p.tipo==="feriado_nt"){                 // feriado no trabajado: jornada del operario, una vez por día
      if(R._ferNTDias.has(p.fecha)) return;
      R._ferNTDias.add(p.fecha);
      const h=hsParte(p); R.hs+=h; R.feriadoNT+=h;
      return;
    }
    if(p.tipo==="feriado"){                     // feriado trabajado: jornada del operario, una vez por día
      if(R._ferDias.has(p.fecha)) return;
      R._ferDias.add(p.fecha);
      const h=hsParte(p); R.hs+=h; R.feriado+=h;
      return;
    }
    if(p.tipo==="aus_justif"){                   // ausencia justificada: jornada, día pagado no facturado, una vez por día
      if(R._ajDias.has(p.fecha)) return;
      R._ajDias.add(p.fecha);
      const h=hsParte(p); R.hs+=h; R.ausJust+=h;
      return;
    }
    R.hs += hsParte(p);                          // trabajado normal / reemplazo
  });
  const lista=Object.values(porOp).sort((a,b)=>String(a.op.nombreCompleto).localeCompare(String(b.op.nombreCompleto),"es"));
  lista.forEach(x=>{ const s=saldoHorasMes(x.op,y,m); x.extras=s>0?s:0; x.faltantes=s<0?-s:0; x.contrat=horasContratadasMes(x.op,y,m); x.pagado=x.hs+x.faltantes; }); // pagado = trabajado + faltantes (contrato que igual se abona)
  return { lista, total:lista.reduce((a,x)=>a+x.hs,0), pagado:lista.reduce((a,x)=>a+x.pagado,0), feriado:lista.reduce((a,x)=>a+x.feriado,0), feriadoNT:lista.reduce((a,x)=>a+x.feriadoNT,0), ausJust:lista.reduce((a,x)=>a+x.ausJust,0), ausencias:lista.reduce((a,x)=>a+x.ausencias,0), extras:lista.reduce((a,x)=>a+x.extras,0), faltantes:lista.reduce((a,x)=>a+x.faltantes,0), contratadas:lista.reduce((a,x)=>a+x.contrat,0) };
}
// Horas facturadas de UN servicio en el mes.
//   · Por hora: horas reales de la prefacturación (planilla del servicio, feriado x1).
//   · Abono (monto fijo): se factura fijo, no por hora → se toman sus horas contratadas (semanal × 4), igual que el vendido.
function horasFacturadasServicio(svcId, y, m){
  const esFijo = (facDe(svcId).tipoContrato||"horas") === "fijo";
  if(esFijo) return horasSemanalesServicio(svcId) * BAL_X;
  const f = calcFacturacion(svcId, y, m);
  return (f.hsSimples||0) + (f.hsFeriado||0);
}
// Horas facturadas = suma de todos los servicios activos (por hora reales + abonos por sus horas contratadas).
function horasFacturadasMes(y,m){
  let t=0;
  APP.servicios.filter(s=>activoEnMes(s,y,m)).forEach(s=>{ t += horasFacturadasServicio(s.id, y, m); });
  return t;
}

// Comparación vendido (teórico) vs facturado (real), por servicio y agrupado por supervisor.
function renderComparativa(){
  const y=APP.mes.y, m=APP.mes.m;
  const navMes = `<div style="display:flex;align-items:center;gap:10px">
    <button class="btn btn-sm" onclick="cambiarMes(-1)">‹</button>
    <span style="font-size:14px;font-weight:500;min-width:130px;text-align:center">${MESES[m]} ${y}</span>
    <button class="btn btn-sm" onclick="cambiarMes(1)">›</button>
  </div>`;

  const svcs = APP.servicios.filter(s => activoEnMes(s, y, m));
  const grupos = {};
  svcs.forEach(s=>{
    const vendido = horasSemanalesServicio(s.id) * BAL_X;
    const facturado = horasFacturadasServicio(s.id, y, m);
    const supId = s.supervisorId || "";
    if(!grupos[supId]){ const sup=APP.supervisores.find(x=>x.id===supId); grupos[supId]={nombre: sup?sup.nombreCompleto:"Sin supervisor", filas:[]}; }
    grupos[supId].filas.push({ svc:s, vendido, facturado, dif:facturado-vendido });
  });
  const listaGrupos = Object.values(grupos).sort((a,b)=>a.nombre.localeCompare(b.nombre,"es"));
  listaGrupos.forEach(g=>g.filas.sort((a,b)=>a.svc.nombre.localeCompare(b.svc.nombre,"es")));

  let tVend=0,tFact=0;
  listaGrupos.forEach(g=>g.filas.forEach(r=>{tVend+=r.vendido;tFact+=r.facturado;}));
  const tDif=tFact-tVend;
  const colDif = d => d<0?"var(--red-txt)":d>0?"var(--green-txt)":"var(--text2)";
  const signo = d => (d>0?"+":"")+fmtHoras(d);

  const bloques = listaGrupos.map(g=>{
    let gv=0,gf=0;
    const filas = g.filas.map(r=>{ gv+=r.vendido; gf+=r.facturado;
      const pct = r.vendido>0 ? (r.dif/r.vendido*100) : 0;
      return `<tr>
        <td style="padding:7px 12px;font-size:12px"><strong>${r.svc.nombre}</strong></td>
        <td style="padding:7px 12px;text-align:right;font-family:monospace;font-size:12px">${fmtHoras(r.vendido)}</td>
        <td style="padding:7px 12px;text-align:right;font-family:monospace;font-size:12px">${fmtHoras(r.facturado)}</td>
        <td style="padding:7px 12px;text-align:right;font-family:monospace;font-size:13px;font-weight:600;color:${colDif(r.dif)}">${signo(r.dif)}</td>
        <td style="padding:7px 12px;text-align:right;font-family:monospace;font-size:11px;color:${colDif(r.dif)}">${r.vendido>0?(r.dif>0?"+":"")+Math.round(pct)+"%":"—"}</td>
      </tr>`;
    }).join("");
    const gd=gf-gv;
    return `<div class="card" style="overflow:hidden">
      <div class="card-header" style="background:var(--surface2)"><h3>${g.nombre}</h3>
        <span style="font-size:11px;color:var(--text3)">${g.filas.length} servicio(s)</span></div>
      <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
        <thead><tr style="background:var(--surface2)">
          <th style="text-align:left;padding:7px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Servicio</th>
          <th style="text-align:right;padding:7px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Vendido</th>
          <th style="text-align:right;padding:7px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Facturado</th>
          <th style="text-align:right;padding:7px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Diferencia</th>
          <th style="text-align:right;padding:7px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">%</th>
        </tr></thead>
        <tbody>${filas}</tbody>
        <tfoot><tr style="background:var(--surface2);border-top:1px solid var(--border)">
          <td style="padding:8px 12px;font-weight:600">Subtotal</td>
          <td style="padding:8px 12px;text-align:right;font-family:monospace;font-weight:600">${fmtHoras(gv)}</td>
          <td style="padding:8px 12px;text-align:right;font-family:monospace;font-weight:600">${fmtHoras(gf)}</td>
          <td style="padding:8px 12px;text-align:right;font-family:monospace;font-weight:600;color:${colDif(gd)}">${signo(gd)}</td>
          <td></td>
        </tr></tfoot>
      </table></div></div>`;
  }).join("");

  const card=(t,v,c)=>`<div class="card" style="margin:0;padding:14px 20px;flex:1;min-width:180px"><div style="font-size:10px;color:var(--text3);text-transform:uppercase">${t}</div><div style="font-size:24px;font-weight:600;${c?`color:${c}`:''}">${v}</div></div>`;

  return `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:10px">
      <div style="font-size:12px;color:var(--text2);max-width:560px">Por servicio y supervisor: <strong>vendido</strong> (teórico, semanal×${BAL_X}) vs <strong>facturado</strong> (horas reales del mes). La diferencia es el margen de ${MESES[m]} ${y}.</div>
      ${navMes}
    </div>
    <div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:16px">
      ${card("Vendido total", fmtHoras(tVend))}
      ${card("Facturado total", fmtHoras(tFact), "var(--primary)")}
      ${card("Diferencia total", signo(tDif), colDif(tDif))}
    </div>
    ${bloques || `<div class="card"><div class="placeholder"><h3>Sin servicios</h3><p>No hay servicios activos en ${MESES[m]} ${y}.</p></div></div>`}`;
}

function renderBalance(){
  const y = APP.mes.y, m = APP.mes.m;
  // --- Horas contratadas (personal): jornada de cada operario activo ---
  const ops = APP.operarios.filter(o => operarioActivoEnMes(o, y, m));
  const nCompletas = ops.filter(o => o.jornada === "completa").length;
  const nReducidas = ops.length - nCompletas;
  const contratadasMes = ops.reduce((a,o)=> a + horasContratadasMes(o, y, m), 0);  // calendario real + altas/bajas
  const refCompleta = jornadaMensualRef("completa", y, m);                          // mes completo c/u
  const refReducida = jornadaMensualRef("reducida", y, m);
  const totCompleta = ops.filter(o=>o.jornada==="completa").reduce((a,o)=> a + horasContratadasMes(o,y,m), 0);
  const totReducida = contratadasMes - totCompleta;

  // --- Horas vendidas (servicios activos, incluye abonos) ---
  const svcs = APP.servicios.filter(s => activoEnMes(s, y, m)).map(s => {
    const hsSem = horasSemanalesServicio(s.id);
    const esFijo = (facDe(s.id).tipoContrato||"horas") === "fijo";
    return { svc:s, hsSem, hsMes: hsSem*BAL_X, esFijo };
  }).sort((a,b)=> b.hsSem - a.hsSem);
  const vendidasSem = svcs.reduce((a,r)=> a + r.hsSem, 0);
  const vendidasMes = vendidasSem * BAL_X;
  const sinTurnos = svcs.filter(r => r.hsSem === 0);

  const pctCV = vendidasMes>0 ? (contratadasMes/vendidasMes*100) : 0;
  const diffHs = Math.abs(vendidasMes - contratadasMes);
  const pctTxt = vendidasMes<=0 ? "Sin ventas cargadas todavía."
    : pctCV >= 100
      ? `Tu capacidad contratada es el <strong>${Math.round(pctCV)}%</strong> de lo vendido — <strong>${fmtHoras(diffHs)}</strong> por encima de las ventas (margen / capacidad ociosa).`
      : `Tu capacidad contratada es el <strong>${Math.round(pctCV)}%</strong> de lo vendido — vendés <strong>${fmtHoras(diffHs)}</strong> más de lo que cubre el plantel (se tapa con horas extra).`;

  const aviso = sinTurnos.length ? `
    <div style="background:var(--amber-bg);border:0.5px solid var(--amber-txt);border-radius:var(--radius);padding:10px 14px;font-size:12px;color:var(--amber-txt);margin-bottom:16px">
      ⚠️ <strong>${sinTurnos.length} servicio(s) sin turnos cargados</strong> no computan horas vendidas:
      ${sinTurnos.slice(0,8).map(r=>r.svc.nombre).join(", ")}${sinTurnos.length>8?"…":""}.
      ${sinTurnos.some(r=>r.esFijo)?"Hay abonos entre ellos — cargales la distribución para que sumen.":""}
    </div>` : "";

  // Tarjeta teórica seleccionable: al tocarla despliega su detalle abajo
  const cardSel = (key, titulo, sub, valor, color) => `
    <div class="card" onclick="setBalAbierto('${key}')" style="margin:0;padding:16px 22px;flex:1;min-width:220px;cursor:pointer;border:1.5px solid ${BAL_ABIERTO===key?'var(--primary)':'var(--border)'}">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <div style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px">${titulo}</div>
        <span style="font-size:12px;color:${BAL_ABIERTO===key?'var(--primary)':'var(--text3)'}">${BAL_ABIERTO===key?'▾':'▸'}</span>
      </div>
      <div style="font-size:30px;font-weight:600;line-height:1.2;${color?`color:${color}`:''}">${fmtHoras(valor)}</div>
      <div style="font-size:11px;color:var(--text3);margin-top:4px">${sub}</div>
    </div>`;

  const cardPct = `
    <div class="card" style="margin:0;padding:16px 22px;flex:1;min-width:220px">
      <div style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px">Desfasaje teórico · contratado / vendido</div>
      <div style="font-size:30px;font-weight:600;line-height:1.2;color:${vendidasMes<=0?'var(--text3)':pctCV>=100?'var(--green-txt)':'var(--amber-txt)'}">${vendidasMes>0?Math.round(pctCV)+'%':'—'}</div>
      <div style="font-size:11px;color:var(--text3);margin-top:4px">${pctTxt}</div>
    </div>`;

  const cardPend = (titulo) => `
    <div class="card" style="margin:0;padding:16px 22px;flex:1;min-width:220px;opacity:0.55;border:1px dashed var(--border2)">
      <div style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px">${titulo}</div>
      <div style="font-size:22px;font-weight:600;line-height:1.3;color:var(--text3)">Pendiente</div>
      <div style="font-size:11px;color:var(--text3);margin-top:4px">Lo sumamos en el paso real</div>
    </div>`;

  // Detalle desplegable: contratadas por jornada
  const detalleContratadas = `
    <div class="card"><div class="card-header"><h3>Contratadas — por jornada</h3>
      <span style="font-size:11px;color:var(--text3)">${ops.length} operarios activos</span></div>
      <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
        <thead><tr style="background:var(--surface2)">
          <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Jornada</th>
          <th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Operarios</th>
          <th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Hs / mes c/u</th>
          <th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Total mes</th>
        </tr></thead>
        <tbody>
          <tr style="border-bottom:0.5px solid var(--border)"><td style="padding:8px 12px;font-size:12px"><strong>Completa</strong> <span style="color:var(--text3);font-size:10px">(Lun-Vie 8h · Sáb 4h)</span></td>
            <td style="padding:8px 12px;text-align:right;font-family:monospace;font-size:12px">${nCompletas}</td>
            <td style="padding:8px 12px;text-align:right;font-family:monospace;font-size:12px">${fmtHoras(refCompleta)}</td>
            <td style="padding:8px 12px;text-align:right;font-family:monospace;font-size:13px;font-weight:600">${fmtHoras(totCompleta)}</td></tr>
          <tr style="border-bottom:0.5px solid var(--border)"><td style="padding:8px 12px;font-size:12px"><strong>Reducida</strong> <span style="color:var(--text3);font-size:10px">(Lun-Sáb 4h)</span></td>
            <td style="padding:8px 12px;text-align:right;font-family:monospace;font-size:12px">${nReducidas}</td>
            <td style="padding:8px 12px;text-align:right;font-family:monospace;font-size:12px">${fmtHoras(refReducida)}</td>
            <td style="padding:8px 12px;text-align:right;font-family:monospace;font-size:13px;font-weight:600">${fmtHoras(totReducida)}</td></tr>
        </tbody>
        <tfoot><tr style="background:var(--surface2);border-top:1px solid var(--border)">
          <td style="padding:10px 12px;font-weight:600">TOTAL CONTRATADO</td>
          <td style="padding:10px 12px;text-align:right;font-family:monospace;font-weight:600">${ops.length}</td>
          <td></td>
          <td style="padding:10px 12px;text-align:right;font-family:monospace;font-weight:600">${fmtHoras(contratadasMes)}</td>
        </tr></tfoot>
      </table></div></div>`;

  // Detalle desplegable: vendidas por servicio (con % sobre el total)
  const filas = svcs.map(r => {
    const pct = vendidasMes>0 ? (r.hsMes/vendidasMes*100) : 0;
    return `<tr style="border-bottom:0.5px solid var(--border);${r.hsSem===0?'opacity:0.55':''}">
    <td style="padding:8px 12px;font-size:12px"><strong>${r.svc.nombre}</strong></td>
    <td style="padding:8px 12px;text-align:center">
      <span style="font-size:10px;padding:2px 8px;border-radius:20px;background:${r.esFijo?'var(--purple-bg)':'var(--gray-bg)'};color:${r.esFijo?'var(--purple-txt)':'var(--gray-txt)'}">${r.esFijo?'Abono':'Hora'}</span>
    </td>
    <td style="padding:8px 12px;text-align:right;font-family:monospace;font-size:12px">${r.hsSem? fmtHoras(r.hsSem) : '<span style="color:var(--amber-txt)">0 — sin turnos</span>'}</td>
    <td style="padding:8px 12px;text-align:right;font-family:monospace;font-size:13px;font-weight:600">${fmtHoras(r.hsMes)}</td>
    <td style="padding:8px 12px;text-align:right;font-family:monospace;font-size:12px;color:var(--text2)">${r.hsSem?pct.toFixed(1)+'%':'—'}</td>
  </tr>`;
  }).join("");

  const detalleVendidas = `
    <div class="card"><div class="card-header"><h3>Vendidas — por servicio</h3>
      <span style="font-size:11px;color:var(--text3)">${svcs.length} servicios · ${fmtHoras(vendidasSem)}/semana</span></div>
      <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
        <thead><tr style="background:var(--surface2)">
          <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Servicio</th>
          <th style="text-align:center;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Tipo</th>
          <th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Hs / semana</th>
          <th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Hs / mes</th>
          <th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">% del total</th>
        </tr></thead>
        <tbody>${filas || `<tr><td colspan="5" style="text-align:center;padding:32px;color:var(--text3)">No hay servicios activos.</td></tr>`}</tbody>
        <tfoot><tr style="background:var(--surface2);border-top:1px solid var(--border)">
          <td colspan="2" style="padding:10px 12px;font-weight:600">TOTAL VENDIDO</td>
          <td style="padding:10px 12px;text-align:right;font-family:monospace;font-weight:600">${fmtHoras(vendidasSem)}</td>
          <td style="padding:10px 12px;text-align:right;font-family:monospace;font-weight:600">${fmtHoras(vendidasMes)}</td>
          <td style="padding:10px 12px;text-align:right;font-family:monospace;font-weight:600">100%</td>
        </tr></tfoot>
      </table></div></div>`;

  const pag = consolidadoPagadas(y,m);
  const trabajadasMes = pag.total;       // cubierto (trab + feriados + a.just)
  const pagadasMes = pag.pagado;         // lo que realmente se abona (trabajado + faltantes)
  const facturadasMes = horasFacturadasMes(y,m);
  const pctFP = pagadasMes>0 ? (facturadasMes/pagadasMes*100) : 0;
  const pctFPTxt = pagadasMes<=0 ? "Cargá las planillas de operario para ver lo pagado."
    : `Facturás el <strong>${Math.round(pctFP)}%</strong> de las horas que pagás` + (pctFP<100 ? " — pagás más de lo que facturás (faltantes, feriados, ausencias justificadas…)." : " — facturás igual o más de lo que pagás.");

  const thR='text-align:right;padding:8px 10px;font-size:10px;color:var(--text3);text-transform:uppercase';
  const detallePagadas = `
    <div class="card"><div class="card-header"><h3>Pagadas y saldo — por operario</h3>
      <span style="font-size:11px;color:var(--text3)">${pag.lista.length} operario(s) con horas · ${MESES[m]} ${y}</span></div>
      <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
        <thead><tr style="background:var(--surface2)">
          <th style="text-align:left;padding:8px 10px;font-size:10px;color:var(--text3);text-transform:uppercase">Operario</th>
          <th style="${thR}">Contrat.</th>
          <th style="${thR}">Trabajado</th>
          <th style="${thR}">Pagado</th>
          <th style="${thR}">Extras</th>
          <th style="${thR}">Faltantes</th>
          <th style="${thR}">Fer. NT</th>
          <th style="${thR}">A. just</th>
          <th style="text-align:center;padding:8px 10px;font-size:10px;color:var(--text3);text-transform:uppercase">Ausenc.</th>
        </tr></thead>
        <tbody>${pag.lista.map(x=>`<tr style="border-bottom:0.5px solid var(--border)">
          <td style="padding:8px 10px;font-size:12px"><strong>${x.op.nombreCompleto}</strong></td>
          <td style="padding:8px 10px;text-align:right;font-family:monospace;font-size:12px;color:var(--text2)">${fmtHoras(x.contrat)}</td>
          <td style="padding:8px 10px;text-align:right;font-family:monospace;font-size:12px">${fmtHoras(x.hs)}</td>
          <td style="padding:8px 10px;text-align:right;font-family:monospace;font-size:13px;font-weight:600;color:var(--green-txt)">${fmtHoras(x.pagado)}</td>
          <td style="padding:8px 10px;text-align:right;font-family:monospace;font-size:12px;color:var(--green-txt)">${x.extras?'+'+fmtHoras(x.extras):'—'}</td>
          <td style="padding:8px 10px;text-align:right;font-family:monospace;font-size:12px;color:var(--red-txt)">${x.faltantes?'−'+fmtHoras(x.faltantes):'—'}</td>
          <td style="padding:8px 10px;text-align:right;font-family:monospace;font-size:12px;color:var(--amber-txt)">${x.feriadoNT?fmtHoras(x.feriadoNT):'—'}</td>
          <td style="padding:8px 10px;text-align:right;font-family:monospace;font-size:12px;color:var(--primary)">${x.ausJust?fmtHoras(x.ausJust):'—'}</td>
          <td style="padding:8px 10px;text-align:center;font-size:12px">${x.ausencias||'—'}</td>
        </tr>`).join("") || `<tr><td colspan="9" style="text-align:center;padding:28px;color:var(--text3)">Todavía no cargaste planillas de operario en ${MESES[m]} ${y}.</td></tr>`}</tbody>
        <tfoot><tr style="background:var(--surface2);border-top:1px solid var(--border)">
          <td style="padding:10px;font-weight:600">TOTAL</td>
          <td style="padding:10px;text-align:right;font-family:monospace;font-weight:600;color:var(--text2)">${fmtHoras(pag.contratadas)}</td>
          <td style="padding:10px;text-align:right;font-family:monospace;font-weight:600">${fmtHoras(trabajadasMes)}</td>
          <td style="padding:10px;text-align:right;font-family:monospace;font-weight:600;color:var(--green-txt)">${fmtHoras(pag.pagado)}</td>
          <td style="padding:10px;text-align:right;font-family:monospace;font-weight:600;color:var(--green-txt)">${pag.extras?'+'+fmtHoras(pag.extras):'—'}</td>
          <td style="padding:10px;text-align:right;font-family:monospace;font-weight:600;color:var(--red-txt)">${pag.faltantes?'−'+fmtHoras(pag.faltantes):'—'}</td>
          <td colspan="3"></td>
        </tr></tfoot>
      </table></div></div>`;

  // Detalle desplegable: facturadas por servicio (por hora = reales; abono = horas contratadas)
  const filasFact = APP.servicios.filter(s=>activoEnMes(s,y,m)).map(s=>{
    const esFijo = (facDe(s.id).tipoContrato||"horas")==="fijo";
    return { svc:s, esFijo, hs: horasFacturadasServicio(s.id, y, m) };
  }).sort((a,b)=> b.hs - a.hs);
  const nAbonos = filasFact.filter(r=>r.esFijo).length;
  const detalleFacturadas = `
    <div class="card"><div class="card-header"><h3>Facturadas — por servicio</h3>
      <span style="font-size:11px;color:var(--text3)">${filasFact.length} servicios · ${nAbonos} abono(s) · ${MESES[m]} ${y}</span></div>
      <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
        <thead><tr style="background:var(--surface2)">
          <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Servicio</th>
          <th style="text-align:center;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Tipo</th>
          <th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Hs facturadas</th>
          <th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">% del total</th>
        </tr></thead>
        <tbody>${filasFact.map(r=>{
          const pct = facturadasMes>0 ? (r.hs/facturadasMes*100) : 0;
          return `<tr style="border-bottom:0.5px solid var(--border);${r.hs===0?'opacity:0.55':''}">
            <td style="padding:8px 12px;font-size:12px"><strong>${r.svc.nombre}</strong></td>
            <td style="padding:8px 12px;text-align:center"><span style="font-size:10px;padding:2px 8px;border-radius:20px;background:${r.esFijo?'var(--purple-bg)':'var(--gray-bg)'};color:${r.esFijo?'var(--purple-txt)':'var(--gray-txt)'}">${r.esFijo?'Abono':'Hora'}</span></td>
            <td style="padding:8px 12px;text-align:right;font-family:monospace;font-size:13px;font-weight:600">${r.hs? fmtHoras(r.hs) : '<span style="color:var(--amber-txt);font-weight:400">0 — sin turnos</span>'}</td>
            <td style="padding:8px 12px;text-align:right;font-family:monospace;font-size:12px;color:var(--text2)">${r.hs?pct.toFixed(1)+'%':'—'}</td>
          </tr>`;}).join("") || `<tr><td colspan="4" style="text-align:center;padding:28px;color:var(--text3)">No hay servicios activos en ${MESES[m]} ${y}.</td></tr>`}</tbody>
        <tfoot><tr style="background:var(--surface2);border-top:1px solid var(--border)">
          <td colspan="2" style="padding:10px 12px;font-weight:600">TOTAL FACTURADO</td>
          <td style="padding:10px 12px;text-align:right;font-family:monospace;font-weight:600">${fmtHoras(facturadasMes)}</td>
          <td style="padding:10px 12px;text-align:right;font-family:monospace;font-weight:600">100%</td>
        </tr></tfoot>
      </table></div></div>`;

  const detalle = BAL_ABIERTO==="contratadas" ? detalleContratadas
    : BAL_ABIERTO==="vendidas" ? detalleVendidas
    : BAL_ABIERTO==="pagadas" ? detallePagadas
    : BAL_ABIERTO==="facturadas" ? detalleFacturadas
    : `<div style="text-align:center;color:var(--text3);font-size:12px;padding:18px;border:1px dashed var(--border2);border-radius:var(--radius)">Tocá una tarjeta (<strong>Contratadas</strong>, <strong>Vendidas</strong>, <strong>Trabajadas</strong> o <strong>Facturadas</strong>) para ver su detalle.</div>`;

  return `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:10px">
      <div style="font-size:12px;color:var(--text2);max-width:620px">Teórico = horas semanales × ${BAL_X}. Real = de las planillas de operario (pagadas) y de la prefacturación (facturadas), ambas de <strong>${MESES[m]} ${y}</strong>. Tocá una tarjeta para ver su detalle.</div>
      <div style="display:flex;align-items:center;gap:10px">
        <button class="btn btn-sm" onclick="cambiarMes(-1)">‹</button>
        <span style="font-size:14px;font-weight:500;min-width:130px;text-align:center">${MESES[m]} ${y}</span>
        <button class="btn btn-sm" onclick="cambiarMes(1)">›</button>
      </div>
    </div>
    ${aviso}
    <div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:12px">
      ${cardSel("contratadas","Horas contratadas (mes)", `${ops.length} operarios · ${nCompletas} completas + ${nReducidas} reducidas`, contratadasMes)}
      ${cardSel("vendidas","Horas vendidas (mes)", `${svcs.length} servicios · incluye abonos`, vendidasMes, "var(--primary)")}
      ${cardPct}
    </div>
    <div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:16px">
      ${cardSel("pagadas","Horas trabajadas (mes) · real", `${pag.lista.length} operario(s) · cubierto`, trabajadasMes, "var(--primary)")}
      <div class="card" style="margin:0;padding:16px 22px;flex:1;min-width:220px;border-color:var(--green-txt)">
        <div style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px">Horas pagadas (mes) · real</div>
        <div style="font-size:30px;font-weight:600;line-height:1.2;color:var(--green-txt)">${fmtHoras(pagadasMes)}</div>
        <div style="font-size:11px;color:var(--text3);margin-top:4px">Lo que se abona: trabajado + faltantes</div>
      </div>
      ${cardSel("facturadas","Horas facturadas (mes) · real", `${svcs.length} servicios · incluye abonos`, facturadasMes)}
      <div class="card" style="margin:0;padding:16px 22px;flex:1;min-width:220px">
        <div style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px">Desfasaje real · facturado / pagado</div>
        <div style="font-size:30px;font-weight:600;line-height:1.2;color:${pagadasMes<=0?'var(--text3)':pctFP>=100?'var(--green-txt)':'var(--red-txt)'}">${pagadasMes>0?Math.round(pctFP)+'%':'—'}</div>
        <div style="font-size:11px;color:var(--text3);margin-top:4px">${pctFPTxt}</div>
      </div>
    </div>
    <div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:16px">
      <div class="card" style="margin:0;padding:16px 22px;flex:1;min-width:220px;${pag.extras>0?'border-color:var(--green-txt)':''}">
        <div style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px">Horas extras (mes) · real</div>
        <div style="font-size:30px;font-weight:600;line-height:1.2;color:${pag.extras>0?'var(--green-txt)':'var(--text3)'}">${pag.extras>0?'+'+fmtHoras(pag.extras):'—'}</div>
        <div style="font-size:11px;color:var(--text3);margin-top:4px">Horas cubiertas por encima de lo contratado</div>
      </div>
      <div class="card" style="margin:0;padding:16px 22px;flex:1;min-width:220px;${pag.faltantes>0?'border-color:var(--red-txt)':''}">
        <div style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px">Horas faltantes (mes) · real</div>
        <div style="font-size:30px;font-weight:600;line-height:1.2;color:${pag.faltantes>0?'var(--red-txt)':'var(--text3)'}">${pag.faltantes>0?'−'+fmtHoras(pag.faltantes):'—'}</div>
        <div style="font-size:11px;color:var(--text3);margin-top:4px">Horas contratadas sin cubrir — se pagan igual (ausencias no cuentan)</div>
      </div>
    </div>
    ${pag.feriadoNT>0 ? `<div style="background:var(--amber-bg);border:0.5px solid var(--amber-txt);border-radius:var(--radius);padding:9px 14px;font-size:12px;color:var(--amber-txt);margin-bottom:16px">ℹ️ De las ${fmtHoras(pagadasMes)} pagadas, <strong>${fmtHoras(pag.feriadoNT)}</strong> son de feriados no trabajados y <strong>${fmtHoras(pag.ausJust)}</strong> de ausencias justificadas — se pagan pero no se facturan.</div>` : (pag.ausJust>0 ? `<div style="background:var(--amber-bg);border:0.5px solid var(--amber-txt);border-radius:var(--radius);padding:9px 14px;font-size:12px;color:var(--amber-txt);margin-bottom:16px">ℹ️ <strong>${fmtHoras(pag.ausJust)}</strong> de las pagadas son ausencias justificadas — se pagan pero no se facturan.</div>` : "")}
    ${detalle}`;
}

// Valor hora REAL de un servicio: si está vinculado a un precio de la lista,
// devuelve el precio actual de la lista (vínculo vivo). Si no, el valor propio.
function valorHoraDe(svcId){
  const fac = facDe(svcId);
  if(fac.precioId){
    const p = APP.precios.find(x => x.id === fac.precioId);
    if(p) return Number(p.neto)||0;   // precio vivo de la lista
  }
  return Number(fac.valorHora)||0;    // valor propio (o precio borrado → cae al último guardado)
}

// Devuelve el id de un precio de la lista cuyo neto coincide EXACTO con el valor
// dado y es del mismo tipo (hora/fijo). "" si no hay coincidencia.
function matchPrecioId(esFijo, valor){
  const v = Number(valor)||0;
  if(v <= 0) return "";
  const p = APP.precios.find(x => (((x.tipo||"hora")==="fijo") === esFijo) && Number(x.neto) === v);
  return p ? p.id : "";
}

// Monto fijo REAL de un servicio: vivo de la lista si está vinculado, o propio
function montoFijoDe(svcId){
  const fac = facDe(svcId);
  if(fac.precioId){
    const p = APP.precios.find(x => x.id === fac.precioId);
    if(p) return Number(p.neto)||0;   // abono vivo de la lista
  }
  return Number(fac.montoFijo)||0;
}

const DIAS_LETRA = ["Do","Lu","Ma","Mi","Ju","Vi","Sá"];
function resumenDias(dias){
  if(!dias || !dias.length) return "—";
  return dias.slice().sort((a,b)=>a-b).map(d => DIAS_LETRA[d]).join("·");
}
function resumenDist(svcId){
  const d = distDe(svcId);
  if(!d.turnos || !d.turnos.length) return "Sin distribución";
  if(d.turnos.length === 1){
    const t = d.turnos[0];
    return `${resumenDias(t.dias)} ${t.entrada||""}-${t.salida||""}`;
  }
  return `${d.turnos.length} turnos`;
}

function renderServicios(){
  const activos = APP.servicios.filter(s => s.estado === "activo")
    .sort((a,b) => a.nombre.localeCompare(b.nombre,"es"));

  const filas = activos.map(s => {
    const fac = facDe(s.id);
    const verVal = tienePermiso("verValores");
    return `<tr>
      <td style="font-family:monospace;font-size:11px;color:var(--text3)">${s.id}</td>
      <td><strong>${s.nombre}</strong><br><span style="font-size:10px;color:var(--text3)">${s.tipo||"Consorcio"}</span></td>
      <td style="font-size:11px;color:var(--text2)">${nombreSup(s.supervisorId)}</td>
      <td style="font-size:11px;font-family:monospace">${resumenDist(s.id)}</td>
      ${verVal?`<td style="font-family:monospace;font-size:11px">${valorHoraDe(s.id)?"$"+valorHoraDe(s.id).toLocaleString("es-AR"):"—"}</td>`:`<td style="color:var(--text3)">—</td>`}
      <td style="white-space:nowrap">
        <button class="btn btn-sm" onclick="editarServicio('${s.id}')">${tienePermiso("editar")?"Ver / Editar":"Ver"}</button>
        ${tienePermiso("darBaja")?`<button class="btn btn-sm" onclick="bajaServicio('${s.id}')" style="color:var(--red-txt)">Baja</button>`:""}
      </td>
    </tr>`;
  }).join("");

  return `${tienePermiso("editar")?`<div style="display:flex;justify-content:flex-end;margin-bottom:14px">
      <button class="btn btn-primary" onclick="nuevoServicio()">+ Nuevo servicio</button>
    </div>`:""}
    <div class="card"><div class="card-header"><h3>Servicios</h3>
      <span style="font-size:11px;color:var(--text3)">${activos.length} activo(s)</span></div>
    <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:var(--surface2)">
        <th style="text-align:left;padding:9px 14px;font-size:10px;color:var(--text3);text-transform:uppercase">ID</th>
        <th style="text-align:left;padding:9px 14px;font-size:10px;color:var(--text3);text-transform:uppercase">Servicio</th>
        <th style="text-align:left;padding:9px 14px;font-size:10px;color:var(--text3);text-transform:uppercase">Supervisor</th>
        <th style="text-align:left;padding:9px 14px;font-size:10px;color:var(--text3);text-transform:uppercase">Distribución</th>
        <th style="text-align:left;padding:9px 14px;font-size:10px;color:var(--text3);text-transform:uppercase">Valor hora</th>
        <th style="padding:9px 14px"></th>
      </tr></thead>
      <tbody>${filas || `<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--text3)">No hay servicios cargados todavía.</td></tr>`}</tbody>
    </table></div></div>`;
}

function nombreSup(id){
  if(!id) return "—";
  const s = APP.supervisores.find(x => x.id === id);
  return s ? s.nombreCompleto : "—";
}

// --- Formulario de servicio (form en pantalla completa, no modal) ---
let FORM_SVC = null;

function nuevoServicio(){
  FORM_SVC = {
    id: null,
    nombre:"", tipo:"Consorcio", cuit:"", mail:"", telefono:"", contacto:"", razonSocial:"", materiales:"sin",
    supervisorId:"", fechaInicio: hoyISO(),
    // facturación
    valorHora:0, precioId:"", tipoFactura:"A", tipoContrato:"horas", montoFijo:0, periodoFac:"30",
    // distribución
    turnos:[ nuevoTurno() ],
  };
  APP.screen = "form-svc";
  render();
}

function editarServicio(id){
  const s = APP.servicios.find(x => x.id === id);
  if(!s){ alert("No se encontró el servicio"); return; }
  const fac = facDe(id);
  const dist = distDe(id);
  FORM_SVC = {
    id: s.id,
    nombre: s.nombre, tipo: s.tipo||"Consorcio", cuit: s.cuit||"", mail: s.mail||"", telefono: s.telefono||"", contacto: s.contacto||"", razonSocial: s.razonSocial||"", materiales: s.materiales||"sin",
    supervisorId: s.supervisorId||"", fechaInicio: s.fechaInicio||"",
    valorHora: fac.valorHora||0, precioId: fac.precioId||"", tipoFactura: fac.tipoFactura||"A",
    tipoContrato: fac.tipoContrato||"horas", montoFijo: fac.montoFijo||0, periodoFac: (String(fac.periodoFac).trim()==="15"?"15":"30"),
    turnos: dist.turnos && dist.turnos.length ? JSON.parse(JSON.stringify(dist.turnos)) : [ nuevoTurno() ],
  };
  APP.screen = "form-svc";
  render();
}

function nuevoTurno(){
  return {
    id: "T" + Date.now() + Math.floor(Math.random()*1000),
    nombre: "Turno",
    frecuencia: "semanal",
    dias: [1,2,3,4,5],
    entrada: "08:00",
    salida: "12:00",
    horarioPorDia: {},  // { 6: {entrada:"08:00", salida:"10:00"} } — sobrescribe días puntuales
    operarioId: "",
  };
}

// Devuelve el horario real de un día para un turno (día puntual o base)
function horarioDia(turno, dw){
  const esp = (turno.horarioPorDia||{})[dw];
  if(esp && esp.entrada && esp.salida) return { entrada:esp.entrada, salida:esp.salida };
  return { entrada:turno.entrada, salida:turno.salida };
}

// Selector de precio de la lista para el formulario de servicio
function selectorPrecio(f){
  const dis = tienePermiso("editar") ? "" : "disabled";
  const esFijo = f.tipoContrato === "fijo";
  const valorActual = esFijo ? Number(f.montoFijo)||0 : Number(f.valorHora)||0;
  // Solo precios del tipo que corresponde
  const precios = APP.precios.slice()
    .filter(p => ((p.tipo||"hora")==="fijo") === esFijo)
    .sort((a,b)=>(a.nombre||"").localeCompare(b.nombre||"","es"));
  // Precio seleccionado: por precioId, o por match del valor propio
  let selId = f.precioId || "";
  if(!selId && valorActual>0){
    const match = precios.find(p => Number(p.neto) === valorActual);
    if(match) selId = match.id;
  }
  const opts = precios.map(p => {
    const neto = Number(p.neto)||0;
    return `<option value="${p.id}" ${selId===p.id?"selected":""}>${p.nombre} — ${fmtMoneda(neto)} + IVA</option>`;
  }).join("");
  const sel = precios.find(p=>p.id===selId);
  const preview = sel ? `Neto ${fmtMoneda(sel.neto)} · IVA ${fmtMoneda(Math.round(sel.neto*0.21))} · Final ${fmtMoneda(sel.neto+Math.round(sel.neto*0.21))}`
    : (valorActual>0 ? `Valor actual sin vincular: ${fmtMoneda(valorActual)} — elegí un ${esFijo?"abono":"precio"} de la lista o creá uno` : `Elegí un ${esFijo?"abono":"precio"} de la lista`);

  return `<div style="margin-bottom:14px">
    <label style="font-size:11px;font-weight:600;color:var(--text2);display:block;margin-bottom:5px;text-transform:uppercase;letter-spacing:0.5px">${esFijo?"Abono / monto fijo (de la lista)":"Valor hora (de la lista de precios)"}</label>
    <select id="svc-precioId" ${dis} onchange="onCambioPrecioSvc(this.value)" style="width:100%;padding:9px 12px;border:1px solid var(--border2);border-radius:var(--radius);font-size:13px">
      <option value="">— Elegí un ${esFijo?"abono":"precio"} —</option>
      ${opts}
      <option value="__nuevo__">+ Crear ${esFijo?"un abono":"un precio"} nuevo...</option>
    </select>
    <div id="svc-precio-preview" style="font-size:11px;color:var(--text3);margin-top:5px">${preview}</div>
  </div>`;
}

// Al cambiar el desplegable de precio en el servicio
function onCambioPrecioSvc(val){
  const esFijo = FORM_SVC.tipoContrato === "fijo";
  if(val === "__nuevo__"){
    const nombre = prompt(`Nombre del nuevo ${esFijo?"abono":"valor"}:`, "");
    if(!nombre || !nombre.trim()){ render(); return; }
    const netoStr = prompt(`${esFijo?"Monto fijo":"Valor"} neto (sin IVA) de "${nombre.trim()}":`, "");
    const neto = parseFloat(netoStr)||0;
    if(neto <= 0){ alert("Valor inválido"); render(); return; }
    const id = nuevoId("V");
    APP.precios.push({ id, nombre:nombre.trim(), neto, tipo: esFijo?"fijo":"hora" });
    guardarLocal();
    driveSavePrecio(id);
    FORM_SVC.precioId = id;
    if(esFijo) FORM_SVC.montoFijo = neto; else FORM_SVC.valorHora = neto;
    FORM_SVC.valorHora = neto;
  } else if(val === ""){
    FORM_SVC.precioId = "";
  } else {
    const p = APP.precios.find(x => x.id === val);
    if(p){
      FORM_SVC.precioId = p.id;
      if(FORM_SVC.tipoContrato === "fijo") FORM_SVC.montoFijo = Number(p.neto)||0;
      else FORM_SVC.valorHora = Number(p.neto)||0;
    }
  }
  render();
}

function renderFormSvc(){
  const f = FORM_SVC;
  if(!f) return renderServicios();
  const esNuevo = !f.id;
  const puedeEditar = tienePermiso("editar");
  const verValores = tienePermiso("verValores");
  const dis = puedeEditar ? "" : "disabled";
  const supsOpts = APP.supervisores.filter(s=>s.estado==="activo")
    .map(s=>`<option value="${s.id}" ${f.supervisorId===s.id?"selected":""}>${s.nombreCompleto}</option>`).join("");
  const opsOpts = (sel) => APP.operarios.filter(o=>o.estado==="activo")
    .map(o=>`<option value="${o.id}" ${sel===o.id?"selected":""}>${o.nombreCompleto}</option>`).join("");

  const turnos = f.turnos.map((t,i) => `
    <div class="card" style="margin-bottom:10px;border:0.5px solid var(--border)">
      <div style="padding:12px 14px;display:flex;justify-content:space-between;align-items:center;background:var(--surface2);border-bottom:0.5px solid var(--border)">
        <input type="text" value="${t.nombre}" onchange="upTurno(${i},'nombre',this.value)" ${dis}
          style="border:none;background:transparent;font-weight:600;font-size:13px;color:var(--text);width:60%">
        ${puedeEditar&&f.turnos.length>1?`<button class="btn btn-sm" onclick="quitarTurno(${i})" style="color:var(--red-txt)">Quitar turno</button>`:""}
      </div>
      <div style="padding:14px">
        <div style="margin-bottom:12px">
          <label style="font-size:11px;font-weight:600;color:var(--text2);display:block;margin-bottom:6px;text-transform:uppercase;letter-spacing:0.5px">Días</label>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${[1,2,3,4,5,6,0].map(d=>`
              <button ${puedeEditar?`onclick="toggleDiaTurno(${i},${d})"`:"disabled"}
                style="width:38px;height:34px;border-radius:6px;border:1px solid ${t.dias.includes(d)?'var(--primary)':'var(--border2)'};
                background:${t.dias.includes(d)?'var(--primary)':'var(--surface)'};color:${t.dias.includes(d)?'#fff':'var(--text2)'};
                font-size:12px;font-weight:500;${puedeEditar?"":"cursor:default"}">${DIAS_LETRA[d]}</button>`).join("")}
          </div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px">
          <div>
            <label style="font-size:11px;font-weight:600;color:var(--text2);display:block;margin-bottom:5px;text-transform:uppercase;letter-spacing:0.5px">Entrada (base)</label>
            <input type="time" value="${t.entrada}" onchange="upTurno(${i},'entrada',this.value)" ${dis}
              style="width:100%;padding:8px 10px;border:1px solid var(--border2);border-radius:var(--radius);font-size:13px">
          </div>
          <div>
            <label style="font-size:11px;font-weight:600;color:var(--text2);display:block;margin-bottom:5px;text-transform:uppercase;letter-spacing:0.5px">Salida (base)</label>
            <input type="time" value="${t.salida}" onchange="upTurno(${i},'salida',this.value)" ${dis}
              style="width:100%;padding:8px 10px;border:1px solid var(--border2);border-radius:var(--radius);font-size:13px">
          </div>
        </div>

        <div style="margin-bottom:12px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <label style="font-size:11px;font-weight:600;color:var(--text2);text-transform:uppercase;letter-spacing:0.5px">Horario por día</label>
            <span style="font-size:10px;color:var(--text3)">solo tocá los días distintos al base</span>
          </div>
          <div style="display:flex;flex-direction:column;gap:6px">
            ${t.dias.slice().sort((a,b)=>{const o={1:1,2:2,3:3,4:4,5:5,6:6,0:7};return o[a]-o[b];}).map(dw=>{
              const esp = (t.horarioPorDia||{})[dw];
              const activo = !!(esp && esp.entrada && esp.salida);
              const h = activo ? esp : {entrada:t.entrada, salida:t.salida};
              return `<div style="display:flex;align-items:center;gap:8px;font-size:12px">
                <span style="width:28px;font-weight:${activo?'600':'400'};color:${activo?'var(--primary)':'var(--text2)'}">${DIAS_LETRA[dw]}</span>
                <input type="time" value="${h.entrada}" ${dis} onchange="setHorarioDia(${i},${dw},'entrada',this.value)"
                  style="padding:5px 8px;border:1px solid ${activo?'var(--primary)':'var(--border2)'};border-radius:6px;font-size:12px;width:100px">
                <span style="color:var(--text3)">a</span>
                <input type="time" value="${h.salida}" ${dis} onchange="setHorarioDia(${i},${dw},'salida',this.value)"
                  style="padding:5px 8px;border:1px solid ${activo?'var(--primary)':'var(--border2)'};border-radius:6px;font-size:12px;width:100px">
                ${activo?`<button ${puedeEditar?`onclick="limpiarHorarioDia(${i},${dw})"`:"disabled"} class="btn btn-sm" style="font-size:10px;padding:3px 8px">usar base</button>`:`<span style="font-size:10px;color:var(--text3)">= base</span>`}
              </div>`;
            }).join("") || '<span style="font-size:11px;color:var(--text3)">Elegí días primero</span>'}
          </div>
        </div>

        <div>
          <label style="font-size:11px;font-weight:600;color:var(--text2);display:block;margin-bottom:5px;text-transform:uppercase;letter-spacing:0.5px">Operario asignado</label>
          <select onchange="upTurno(${i},'operarioId',this.value)" ${dis}
            style="width:100%;padding:8px 10px;border:1px solid var(--border2);border-radius:var(--radius);font-size:13px">
            <option value="">— Sin asignar —</option>
            ${opsOpts(t.operarioId)}
          </select>
        </div>
      </div>
    </div>`).join("");

  const campo = (label, id, val, tipo="text", ph="") =>
    `<div style="margin-bottom:14px"><label style="font-size:11px;font-weight:600;color:var(--text2);display:block;margin-bottom:5px;text-transform:uppercase;letter-spacing:0.5px">${label}</label>
     <input id="${id}" type="${tipo}" value="${val}" placeholder="${ph}" ${dis}
       style="width:100%;padding:9px 12px;border:1px solid var(--border2);border-radius:var(--radius);font-size:13px"></div>`;

  return `<div style="max-width:720px">
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:16px">
      <button class="btn btn-sm" onclick="APP.screen='servicios';FORM_SVC=null;render()">‹ Volver</button>
      <h2 style="font-size:16px;font-weight:500">${esNuevo?"Nuevo servicio":(puedeEditar?"Editar ":"")+f.nombre}</h2>
    </div>

    <div class="card"><div class="card-header"><h3>Datos del servicio</h3></div>
    <div style="padding:18px">
      ${campo("Nombre","svc-nombre",f.nombre,"text","Ej: Agrelo 3641")}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        ${campo("Tipo","svc-tipo",f.tipo,"text","Consorcio")}
        ${campo("CUIT","svc-cuit",f.cuit,"text","30-12345678-9")}
      </div>
      ${campo("Razón social","svc-razon",f.razonSocial,"text","")}
      ${campo("Mail","svc-mail",f.mail,"email","")}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        ${campo("Teléfono","svc-telefono",f.telefono,"text","11-1234-5678")}
        ${campo("Administración / contacto","svc-contacto",f.contacto,"text","Nombre del administrador")}
      </div>
      <div style="margin-bottom:0"><label style="font-size:11px;font-weight:600;color:var(--text2);display:block;margin-bottom:5px;text-transform:uppercase;letter-spacing:0.5px">Materiales</label>
        <select id="svc-materiales" ${dis} style="width:100%;padding:9px 12px;border:1px solid var(--border2);border-radius:var(--radius);font-size:13px">
          <option value="sin" ${f.materiales==="sin"?"selected":""}>Sin materiales</option>
          <option value="con" ${f.materiales==="con"?"selected":""}>Con materiales</option>
        </select>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div><label style="font-size:11px;font-weight:600;color:var(--text2);display:block;margin-bottom:5px;text-transform:uppercase;letter-spacing:0.5px">Supervisor</label>
          <select id="svc-supervisor" ${dis} style="width:100%;padding:9px 12px;border:1px solid var(--border2);border-radius:var(--radius);font-size:13px">
            <option value="">— Sin asignar —</option>${supsOpts}
          </select>
        </div>
        <div><label style="font-size:11px;font-weight:600;color:var(--text2);display:block;margin-bottom:5px;text-transform:uppercase;letter-spacing:0.5px">Fecha de inicio</label>
          <input id="svc-fechaInicio" type="date" value="${f.fechaInicio||""}" ${dis} style="width:100%;padding:9px 12px;border:1px solid var(--border2);border-radius:var(--radius);font-size:13px">
        </div>
      </div>
    </div></div>

    ${verValores?`<div class="card"><div class="card-header"><h3>Facturación</h3></div>
    <div style="padding:18px">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:14px">
        <div><label style="font-size:11px;font-weight:600;color:var(--text2);display:block;margin-bottom:5px;text-transform:uppercase;letter-spacing:0.5px">Tipo de contrato</label>
          <select id="svc-tipoContrato" ${dis} onchange="sincronizarFormDesdeDOM();FORM_SVC.tipoContrato=this.value;render()" style="width:100%;padding:9px 12px;border:1px solid var(--border2);border-radius:var(--radius);font-size:13px">
            <option value="horas" ${f.tipoContrato==="horas"?"selected":""}>Por horas</option>
            <option value="fijo" ${f.tipoContrato==="fijo"?"selected":""}>Monto fijo</option>
          </select></div>
        <div><label style="font-size:11px;font-weight:600;color:var(--text2);display:block;margin-bottom:5px;text-transform:uppercase;letter-spacing:0.5px">Tipo de factura</label>
          <select id="svc-tipoFactura" ${dis} style="width:100%;padding:9px 12px;border:1px solid var(--border2);border-radius:var(--radius);font-size:13px">
            <option value="A" ${f.tipoFactura==="A"?"selected":""}>Tipo A</option>
            <option value="B" ${f.tipoFactura==="B"?"selected":""}>Tipo B</option>
          </select></div>
      </div>
      <div style="margin-bottom:14px">
        <label style="font-size:11px;font-weight:600;color:var(--text2);display:block;margin-bottom:5px;text-transform:uppercase;letter-spacing:0.5px">Período de facturación</label>
        <select id="svc-periodoFac" ${dis} style="width:100%;padding:9px 12px;border:1px solid var(--border2);border-radius:var(--radius);font-size:13px">
          <option value="30" ${String(f.periodoFac).trim()!=="15"?"selected":""}>Día 30 — cierre a fin de mes (la mayoría)</option>
          <option value="15" ${String(f.periodoFac).trim()==="15"?"selected":""}>Día 15 — se factura el mes completo</option>
        </select>
        <div style="font-size:10px;color:var(--text3);margin-top:4px">En prefacturación vas a poder separar los servicios por este período.</div>
      </div>
      ${selectorPrecio(f)}
    </div></div>`:""}

    <div class="card"><div class="card-header"><h3>Distribución — turnos</h3>
      ${puedeEditar?`<button class="btn btn-sm btn-primary" onclick="agregarTurno()">+ Agregar turno</button>`:""}</div>
    <div style="padding:18px">${turnos}</div></div>

    <div style="display:flex;gap:10px;justify-content:flex-end;margin-bottom:40px">
      <button class="btn" onclick="APP.screen='servicios';FORM_SVC=null;render()">${puedeEditar?"Cancelar":"Volver"}</button>
      ${puedeEditar?`<button class="btn btn-primary" onclick="guardarServicio()">${esNuevo?"Crear servicio":"Guardar cambios"}</button>`:""}
    </div>
  </div>`;
}

function upTurno(i, campo, val){ FORM_SVC.turnos[i][campo] = val; }
function setHorarioDia(i, dw, campo, val){
  if(!FORM_SVC.turnos[i].horarioPorDia) FORM_SVC.turnos[i].horarioPorDia = {};
  const hpd = FORM_SVC.turnos[i].horarioPorDia;
  if(!hpd[dw]) hpd[dw] = { entrada: FORM_SVC.turnos[i].entrada, salida: FORM_SVC.turnos[i].salida };
  hpd[dw][campo] = val;
  render();
}
function limpiarHorarioDia(i, dw){
  sincronizarFormDesdeDOM();
  if(FORM_SVC.turnos[i].horarioPorDia) delete FORM_SVC.turnos[i].horarioPorDia[dw];
  render();
}
function toggleDiaTurno(i, dia){
  sincronizarFormDesdeDOM();
  const dias = FORM_SVC.turnos[i].dias;
  FORM_SVC.turnos[i].dias = dias.includes(dia) ? dias.filter(d=>d!==dia) : [...dias, dia];
  render();
}
function agregarTurno(){ sincronizarFormDesdeDOM(); FORM_SVC.turnos.push(nuevoTurno()); render(); }
function quitarTurno(i){ sincronizarFormDesdeDOM(); FORM_SVC.turnos.splice(i,1); render(); }

function sincronizarFormDesdeDOM(){
  const g = id => document.getElementById(id);
  if(g("svc-nombre")) FORM_SVC.nombre = g("svc-nombre").value.trim();
  if(g("svc-tipo")) FORM_SVC.tipo = g("svc-tipo").value.trim();
  if(g("svc-cuit")) FORM_SVC.cuit = g("svc-cuit").value.trim();
  if(g("svc-razon")) FORM_SVC.razonSocial = g("svc-razon").value.trim();
  if(g("svc-mail")) FORM_SVC.mail = g("svc-mail").value.trim();
  if(g("svc-supervisor")) FORM_SVC.supervisorId = g("svc-supervisor").value;
  if(g("svc-fechaInicio")) FORM_SVC.fechaInicio = g("svc-fechaInicio").value;
  if(g("svc-telefono")) FORM_SVC.telefono = g("svc-telefono").value.trim();
  if(g("svc-contacto")) FORM_SVC.contacto = g("svc-contacto").value.trim();
  if(g("svc-materiales")) FORM_SVC.materiales = g("svc-materiales").value;
  if(g("svc-tipoFactura")) FORM_SVC.tipoFactura = g("svc-tipoFactura").value;
  if(g("svc-periodoFac")) FORM_SVC.periodoFac = g("svc-periodoFac").value;
  if(g("svc-valorHora")) FORM_SVC.valorHora = parseFloat(g("svc-valorHora").value)||0;
  if(g("svc-montoFijo")) FORM_SVC.montoFijo = parseFloat(g("svc-montoFijo").value)||0;
}

function guardarServicio(){
  sincronizarFormDesdeDOM();
  const f = FORM_SVC;
  if(!f.nombre){ alert("Ingresá el nombre del servicio"); return; }
  // Validar horarios
  for(const t of f.turnos){
    if(t.entrada && t.salida && t.entrada >= t.salida){
      alert(`El turno "${t.nombre}" tiene un horario inválido (la salida debe ser posterior a la entrada).`);
      return;
    }
  }

  let svcId = f.id;
  if(svcId){
    // Actualizar servicio existente — cada hoja por separado
    APP.servicios = APP.servicios.map(s => s.id===svcId
      ? {...s, nombre:f.nombre, tipo:f.tipo, cuit:f.cuit, mail:f.mail, telefono:f.telefono, contacto:f.contacto, materiales:f.materiales, razonSocial:f.razonSocial, supervisorId:f.supervisorId, fechaInicio:f.fechaInicio}
      : s);
  } else {
    svcId = nuevoId("S");
    APP.servicios.push({
      id: svcId, nombre:f.nombre, tipo:f.tipo, cuit:f.cuit, mail:f.mail,
      telefono:f.telefono, contacto:f.contacto, materiales:f.materiales,
      razonSocial:f.razonSocial, supervisorId:f.supervisorId, fechaInicio:f.fechaInicio,
      estado:"activo", fechaBaja:"", motivoBaja:"",
    });
  }

  // Si quedó sin vincular pero su valor coincide EXACTO con un precio de la lista,
  // adoptar ese vínculo (evita el "vínculo fantasma" que no sigue los aumentos).
  if(!f.precioId){
    const esFijo = f.tipoContrato === "fijo";
    const mid = matchPrecioId(esFijo, esFijo ? f.montoFijo : f.valorHora);
    if(mid) f.precioId = mid;
  }

  // Facturación (hoja 2) — upsert por svcId
  const facData = { svcId, valorHora:f.valorHora, precioId:f.precioId||"", tipoFactura:f.tipoFactura, tipoContrato:f.tipoContrato, montoFijo:f.montoFijo, periodoFac:(String(f.periodoFac).trim()==="15"?"15":"30") };
  const iFac = APP.facturacion.findIndex(x => x.svcId === svcId);
  if(iFac >= 0) APP.facturacion[iFac] = facData; else APP.facturacion.push(facData);

  // Distribución (hoja 5) — upsert por svcId
  const distData = { svcId, turnos: f.turnos };
  const iDist = APP.distribucion.findIndex(x => x.svcId === svcId);
  if(iDist >= 0) APP.distribucion[iDist] = distData; else APP.distribucion.push(distData);

  guardarLocal();
  driveSaveServicio(svcId);
  FORM_SVC = null;
  APP.screen = "servicios";
  render();
}

function bajaServicio(id){
  const s = APP.servicios.find(x => x.id === id);
  if(!s) return;
  const fecha = prompt(`Fecha de baja de "${s.nombre}" (YYYY-MM-DD):`, new Date().toISOString().slice(0,10));
  if(!fecha) return;
  const motivo = prompt("Motivo de la baja:", "Cambio de proveedor") || "";
  APP.servicios = APP.servicios.map(x => x.id===id
    ? {...x, estado:"inactivo", fechaBaja:fecha, motivoBaja:motivo} : x);
  guardarLocal();
  driveBajaServicio(id, "inactivo", fecha, motivo);
  render();
}
function renderOperarios(){
  const activos = APP.operarios.filter(o => o.estado === "activo")
    .sort((a,b) => a.nombreCompleto.localeCompare(b.nombreCompleto,"es"));
  const filas = activos.map(o => `<tr>
    <td style="font-family:monospace;font-size:11px;color:var(--text3)">${o.id}</td>
    <td><strong>${o.nombreCompleto}</strong></td>
    <td>${o.jornada==="completa"?'<span class="tag" style="background:var(--green-bg);color:var(--green-txt);font-size:11px;padding:2px 8px;border-radius:20px">Completa</span>':'<span class="tag" style="background:var(--gray-bg);color:var(--gray-txt);font-size:11px;padding:2px 8px;border-radius:20px">Reducida</span>'}</td>
    <td style="white-space:nowrap">
      <button class="btn btn-sm" onclick="verPlanillaOperario('${o.id}')">Planilla</button>
      <button class="btn btn-sm" onclick="editarOperario('${o.id}')">Editar</button>
      <button class="btn btn-sm" onclick="bajaOperario('${o.id}')" style="color:var(--red-txt)">Baja</button>
    </td>
  </tr>`).join("");

  return `<div style="display:flex;justify-content:flex-end;margin-bottom:14px">
      <button class="btn btn-primary" onclick="nuevoOperario()">+ Nuevo operario</button>
    </div>
    <div class="card"><div class="card-header"><h3>Operarios</h3>
      <span style="font-size:11px;color:var(--text3)">${activos.length} activo(s)</span></div>
    <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:var(--surface2)">
        <th style="text-align:left;padding:9px 14px;font-size:10px;color:var(--text3);text-transform:uppercase">ID</th>
        <th style="text-align:left;padding:9px 14px;font-size:10px;color:var(--text3);text-transform:uppercase">Nombre completo</th>
        <th style="text-align:left;padding:9px 14px;font-size:10px;color:var(--text3);text-transform:uppercase">Jornada</th>
        <th style="padding:9px 14px"></th>
      </tr></thead>
      <tbody>${filas || `<tr><td colspan="4" style="text-align:center;padding:32px;color:var(--text3)">No hay operarios cargados todavía.</td></tr>`}</tbody>
    </table></div></div>`;
}

function nuevoOperario(){ abrirModalOperario(null); }
function editarOperario(id){ abrirModalOperario(id); }

function abrirModalOperario(id){
  const op = id ? APP.operarios.find(o => o.id === id) : null;
  const modal = document.getElementById("modal");
  modal.innerHTML = `
    <div class="modal-backdrop" onclick="cerrarModal()"></div>
    <div class="modal-box">
      <div class="modal-title">${op ? "Editar" : "Nuevo"} operario</div>
      <div class="modal-field">
        <label>Nombre completo</label>
        <input id="op-nombre" type="text" value="${op?op.nombreCompleto:""}" placeholder="Ej: Toledo Walter">
      </div>
      <div class="modal-field">
        <label>Jornada</label>
        <select id="op-jornada">
          <option value="reducida" ${op&&op.jornada==="reducida"?"selected":""}>Reducida</option>
          <option value="completa" ${op&&op.jornada==="completa"?"selected":""}>Completa</option>
        </select>
      </div>
      <div style="display:flex;gap:10px">
        <div class="modal-field" style="flex:1">
          <label>Fecha de alta</label>
          <input id="op-alta" type="date" value="${op&&op.fechaAlta?op.fechaAlta:""}">
        </div>
        <div class="modal-field" style="flex:1">
          <label>Fecha de baja</label>
          <input id="op-baja" type="date" value="${op&&op.fechaBaja?op.fechaBaja:""}">
        </div>
      </div>
      <div style="font-size:10px;color:var(--text3);margin-bottom:10px">Los días fuera del rango alta–baja no se cuentan en la planilla.</div>
      <div class="modal-actions">
        <button class="btn" onclick="cerrarModal()">Cancelar</button>
        <button class="btn btn-primary" onclick="guardarOperario('${id||""}')">${op?"Guardar":"Crear"}</button>
      </div>
    </div>`;
  modal.style.display = "flex";
}

function guardarOperario(id){
  const nombre  = document.getElementById("op-nombre").value.trim();
  const jornada = document.getElementById("op-jornada").value;
  const fechaAlta = (document.getElementById("op-alta")||{}).value || "";
  const fechaBaja = (document.getElementById("op-baja")||{}).value || "";
  if(!nombre){ alert("Ingresá el nombre completo"); return; }

  if(id){
    APP.operarios = APP.operarios.map(o => o.id===id ? {...o, nombreCompleto:nombre, jornada, fechaAlta, fechaBaja} : o);
  } else {
    APP.operarios.push({
      id: nuevoId("O"),
      nombreCompleto: nombre,
      jornada,
      estado: "activo",
      fechaAlta, fechaBaja,
    });
  }
  guardarLocal();
  driveSaveOperario(id || APP.operarios[APP.operarios.length-1].id);
  cerrarModal();
  render();
}

function bajaOperario(id){
  const op = APP.operarios.find(o => o.id === id);
  if(!op) return;
  if(!confirm(`¿Dar de baja a ${op.nombreCompleto}?`)) return;
  APP.operarios = APP.operarios.map(o => o.id===id ? {...o, estado:"inactivo"} : o);
  guardarLocal();
  driveSaveOperario(id);
  render();
}

// ============================================================
// PLANILLA POR OPERARIO — dónde estuvo y cuántas horas en el mes
// ============================================================
let OPERARIO_SEL = null;

function verPlanillaOperario(id){
  OPERARIO_SEL = id;
  APP.screen = "planilla-op";
  render();
}

// Recorre todos los servicios y junta los días donde este operario trabajó
function datosPlanillaOperario(opId, y, m){
  const porServicio = {}; // svcId → {svc, dias:[...], totales}
  APP.servicios.filter(s => s.estado==="activo").forEach(svc => {
    const filas = planillaServicio(svc.id, y, m);
    filas.forEach(f => f.turnos.forEach(t => {
      const esTitular = t.turno.operarioId === opId;
      const esReemplazo = t.mov && t.mov.reemplazoId === opId;
      const titularNoTrabajo = t.mov && (t.mov.tipo==="ausencia" || t.mov.tipo==="reemplazo");

      let cuenta = false, hs = 0, rol = "";
      if(esReemplazo){ cuenta = true; hs = t.hs; rol = "reemplazo"; }
      else if(esTitular && !titularNoTrabajo && t.estado!=="futuro" && t.estado!=="feriado_no_trab"){ cuenta = true; hs = t.hs; rol = "titular"; }

      if(cuenta){
        if(!porServicio[svc.id]) porServicio[svc.id] = { svc, dias:[], totalHs:0, hsSimples:0, hsFeriado:0 };
        // Horario real del día
        const hor = (t.mov && t.mov.entrada && t.mov.salida) ? {entrada:t.mov.entrada, salida:t.mov.salida} : (t.horario||{entrada:"",salida:""});
        porServicio[svc.id].dias.push({
          iso:f.iso, d:f.d, dw:f.dw, turno:t.turno.nombre, hs, estado:t.estado, rol,
          feriado:f.feriado, entrada:hor.entrada, salida:hor.salida,
        });
        porServicio[svc.id].totalHs += hs;
        if(t.estado==="feriado_trab") porServicio[svc.id].hsFeriado += hs;
        else porServicio[svc.id].hsSimples += hs;
      }
    }));
  });
  return porServicio;
}

// --- Helpers de la planilla de operario (data independiente: APP.planillaOp) ---
function partesOpMes(opId,y,m){
  const pref = `${y}-${String(m+1).padStart(2,"0")}`;
  return APP.planillaOp.filter(p => p.opId===opId && String(p.fecha||"").startsWith(pref));
}
function svcsDeOpMes(opId,y,m){
  const ids = [...new Set(partesOpMes(opId,y,m).map(p=>p.svcId))];
  return ids.sort((a,b)=>{
    const na=(APP.servicios.find(s=>s.id===a)||{}).nombre||a;
    const nb=(APP.servicios.find(s=>s.id===b)||{}).nombre||b;
    return String(na).localeCompare(String(nb),"es");
  });
}
function parteDe(opId,svcId,iso){ return APP.planillaOp.find(p=>p.opId===opId&&p.svcId===svcId&&p.fecha===iso)||null; }
function hsParte(p){
  if(!p || p.tipo==="ausente") return 0;
  if(p.tipo==="feriado" || p.tipo==="feriado_nt" || p.tipo==="aus_justif"){ const op=APP.operarios.find(o=>o.id===p.opId); return jornadaDiariaOperario(op, p.fecha); } // feriado (trab o no) y ausencia justificada: se paga la jornada del operario ese día, nunca las horas del servicio
  if(p.entrada && p.salida) return hsEntreHorarios(p.entrada, p.salida);
  return 0;
}
// Saldo de horas del operario en el mes: (+) extras / (−) faltantes.
// saldo = pagadas − contratadas + horas de ausencias marcadas.
//   · Pagadas (trabajadas + feriados + ausencia justificada) por debajo de lo contratado → FALTANTE (se paga igual).
//   · Pagadas por encima → EXTRAS.
//   · Las ausencias injustificadas se descuentan del contrato (no son faltante): la jornada de ese día se suma de vuelta.
//   · Feriados y ausencias justificadas valen la jornada por los dos lados → neutros.
function saldoHorasMes(op, y, m){
  if(!op) return 0;
  const contratadas = horasContratadasMes(op, y, m);
  let pagadas=0, ausHoras=0;
  const ferDias=new Set(), ferNTDias=new Set(), ajDias=new Set(), ausDias=new Set();
  partesOpMes(op.id, y, m).forEach(p=>{
    if(!dentroDeRango(op, p.fecha)) return;    // fuera del período de empleo (alta/baja)
    if(p.tipo==="ausente"){ if(!ausDias.has(p.fecha)){ ausDias.add(p.fecha); ausHoras += jornadaDiariaOperario(op, p.fecha); } return; }
    if(p.tipo==="feriado_nt"){ if(ferNTDias.has(p.fecha)) return; ferNTDias.add(p.fecha); pagadas += hsParte(p); return; }
    if(p.tipo==="feriado"){ if(ferDias.has(p.fecha)) return; ferDias.add(p.fecha); pagadas += hsParte(p); return; }
    if(p.tipo==="aus_justif"){ if(ajDias.has(p.fecha)) return; ajDias.add(p.fecha); pagadas += hsParte(p); return; }
    pagadas += hsParte(p);   // trabajado / reemplazo (horas reales)
  });
  return pagadas - contratadas + ausHoras;
}
// Jornada diaria contratada del operario, según el día de la semana:
//   Completa (44 hs/sem): Lun-Vie 8 · Sáb 4 · Dom 0
//   Reducida (24 hs/sem): Lun-Sáb 4 · Dom 0
function jornadaDiariaOperario(op, iso){
  const dw = new Date(iso+"T12:00:00").getDay();
  if(dw===0) return 0;                                     // domingo
  if(op && op.jornada==="completa") return dw===6 ? 4 : 8; // sábado 4, resto 8
  return 4;                                                 // reducida: Lun-Sáb 4
}
// Horas que el operario DEBE realizar en el mes (contratadas), por calendario real y respetando altas/bajas.
function horasContratadasMes(op, y, m){
  if(!op) return 0;
  let t=0;
  diasDelMes(y,m).forEach(({iso})=>{ if(dentroDeRango(op,iso)) t += jornadaDiariaOperario(op, iso); });
  return t;
}
// Referencia de mes completo para un tipo de jornada (sin altas/bajas).
function jornadaMensualRef(jornada, y, m){
  let t=0; const fake={jornada};
  diasDelMes(y,m).forEach(({iso})=> t += jornadaDiariaOperario(fake, iso));
  return t;
}
// Horas de la jornada normal del servicio ese día (lo que se habría trabajado)
function horasJornadaDia(svcId, iso){
  const dw = new Date(iso+"T12:00:00").getDay();
  const turnos = (distDe(svcId).turnos)||[];
  for(const t of turnos){ if((t.dias||[]).includes(dw)){ const hd=horarioDia(t,dw); return hsEntreHorarios(hd.entrada,hd.salida); } }
  return 0;
}
function dentroDeRango(op,iso){ if(op.fechaAlta&&iso<op.fechaAlta) return false; if(op.fechaBaja&&iso>op.fechaBaja) return false; return true; }

// Normaliza un parte al cargar (por si Sheets devolvió fecha/hora como valor y no texto)
function normalizarParte(p){
  const normFecha = v => { const s=String(v==null?"":v).trim(); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0,10) : s; };
  const normHora = v => {
    if(v===""||v==null) return "";
    const s=String(v).trim();
    if(s.includes("T")){ const d=new Date(s); if(!isNaN(d.getTime())) return String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0"); }
    const m=s.match(/^(\d{1,2}):(\d{2})/); return m ? m[1].padStart(2,"0")+":"+m[2] : s;
  };
  return { ...p, fecha:normFecha(p.fecha), entrada:normHora(p.entrada), salida:normHora(p.salida) };
}

function renderPlanillaOperario(){
  const op = APP.operarios.find(o => o.id === OPERARIO_SEL);
  if(!op){ APP.screen="operarios"; return renderOperarios(); }
  const y=APP.mes.y, m=APP.mes.m;

  const navMes = `<div style="display:flex;align-items:center;gap:10px">
    <button class="btn btn-sm" onclick="cambiarMes(-1)">‹</button>
    <span style="font-size:14px;font-weight:500;min-width:120px;text-align:center">${MESES[m]} ${y}</span>
    <button class="btn btn-sm" onclick="cambiarMes(1)">›</button>
  </div>`;

  const DIAS_LARGO = ["DOM","LUN","MAR","MIÉ","JUE","VIE","SÁB"];
  const diasMes = diasDelMes(y,m);
  const svcIds = svcsDeOpMes(op.id, y, m);
  const svcsInfo = svcIds.map(id => APP.servicios.find(s=>s.id===id) || {id, nombre:"(servicio borrado)"});

  let hsTrab=0, hsFerNT=0, hsAJ=0, nAus=0; const ferDias=new Set(), ferNTDias=new Set(), ajDias=new Set();
  partesOpMes(op.id,y,m).forEach(p=>{
    if(!dentroDeRango(op,p.fecha)) return;     // fuera del período de empleo (alta/baja): no cuenta
    if(p.tipo==="ausente"){ nAus++; return; }
    if(p.tipo==="feriado_nt"){                 // feriado no trabajado: jornada del operario, una vez por día
      if(ferNTDias.has(p.fecha)) return;
      ferNTDias.add(p.fecha);
      hsFerNT += hsParte(p);
      return;
    }
    if(p.tipo==="feriado"){                     // feriado trabajado: jornada del operario, una vez por día
      if(ferDias.has(p.fecha)) return;
      ferDias.add(p.fecha);
      hsTrab += hsParte(p);
      return;
    }
    if(p.tipo==="aus_justif"){                  // ausencia justificada: jornada del operario (día pagado, no facturado), una vez por día
      if(ajDias.has(p.fecha)) return;
      ajDias.add(p.fecha);
      hsAJ += hsParte(p);
      return;
    }
    hsTrab += hsParte(p);                       // trabajado / reemplazo
  });
  const hsPagadas = hsTrab + hsFerNT + hsAJ;
  const hsContrat = horasContratadasMes(op, y, m);   // lo que debe realizar este mes (calendario)
  const saldo = saldoHorasMes(op, y, m);
  const extras = saldo>0 ? saldo : 0;
  const faltantes = saldo<0 ? -saldo : 0;
  const hsPagado = hsPagadas + faltantes;   // pagado = trabajado + faltantes (el contrato se abona igual)

  const cellContenido = (p) => {
    if(!p) return `<span style="color:var(--text3)">+</span>`;
    if(p.tipo==="ausente") return `<span style="color:var(--red-txt);font-weight:600">AUS</span>`;
    if(p.tipo==="aus_justif"){ const h=hsParte(p); return `<span style="color:var(--primary);font-weight:600">A.JUST${h?" "+fmtHoras(h):""}</span>`; }
    if(p.tipo==="feriado_nt"){ const h=hsParte(p); return `<span style="color:var(--amber-txt);font-weight:600">FER NT${h?" "+fmtHoras(h):""}</span>`; }
    const pref = p.tipo==="feriado" ? '<span style="color:var(--amber-txt);font-weight:600">FER </span>'
              : p.tipo==="reemplazo" ? '<span style="color:var(--primary);font-weight:600">R </span>' : '';
    return `${pref}${p.entrada||""}–${p.salida||""}`;
  };

  const filas = diasMes.map(({d,dw,iso})=>{
    const fer=esFeriado(iso), dom=dw===0, fuera=!dentroDeRango(op,iso);
    const bg = fuera ? "background:var(--surface2);opacity:0.45;" : fer ? "background:#FCF3D9;" : dom ? "background:#FBE4D5;" : "";
    let totalDia=0, ferEnDia=false;
    const celdas = svcsInfo.map(svc=>{
      const p = parteDe(op.id, svc.id, iso);
      if(p && (p.tipo==="feriado" || p.tipo==="feriado_nt" || p.tipo==="aus_justif")){ if(!ferEnDia){ totalDia += hsParte(p); ferEnDia=true; } } // feriado / aus. justif.: jornada una vez por día
      else if(p && p.tipo!=="ausente") totalDia += hsParte(p);
      const click = fuera ? "" : `onclick="abrirEditarParte('${svc.id}','${iso}')"`;
      return `<td ${click} style="padding:4px 8px;text-align:center;font-family:monospace;font-size:11px;border:0.5px solid var(--border);cursor:${fuera?'default':'pointer'}">${fuera?'':cellContenido(p)}</td>`;
    }).join("");
    return `<tr style="${bg}">
      <td style="padding:4px 8px;font-family:monospace;font-size:11px;border:0.5px solid var(--border)">${String(d).padStart(2,"0")}/${String(m+1).padStart(2,"0")}</td>
      <td style="padding:4px 8px;font-size:10px;border:0.5px solid var(--border)">${DIAS_LARGO[dw]}${fer?' · <span style="color:var(--amber-txt)">FER</span>':''}</td>
      ${celdas}
      <td style="padding:4px 8px;text-align:right;font-family:monospace;font-size:11px;font-weight:600;border:0.5px solid var(--border)">${totalDia?fmtHoras(totalDia):''}</td>
      <td style="padding:4px 8px;text-align:center;border:0.5px solid var(--border)">${(fuera||!svcsInfo.length)?'':`<button class="btn btn-sm" title="Marcar ausente todo el día" onclick="ausenteDiaOp('${iso}')" style="font-size:9px;padding:1px 5px">AUS</button>`}</td>
    </tr>`;
  }).join("");

  const headServicios = svcsInfo.map((svc,i)=>`<th style="padding:6px 8px;font-size:9px;border:0.5px solid var(--border);min-width:95px">
     ${svcsInfo.length>1?`S${i+1} · `:''}${svc.nombre}
     <button onclick="quitarServicioOperario('${svc.id}')" title="Quitar servicio" style="border:none;background:none;color:var(--red-txt);cursor:pointer;font-size:11px">✕</button></th>`).join("");

  const rango = (op.fechaAlta||op.fechaBaja)
    ? `Alta ${op.fechaAlta?op.fechaAlta.split("-").reverse().join("/"):'—'} · Baja ${op.fechaBaja?op.fechaBaja.split("-").reverse().join("/"):'—'}`
    : "Sin alta/baja cargada";

  return `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:10px">
      <div style="display:flex;align-items:center;gap:10px">
        <button class="btn btn-sm" onclick="OPERARIO_SEL=null;APP.screen='operarios';render()">‹ Volver</button>
        <h2 style="font-size:16px;font-weight:500">${op.nombreCompleto}</h2>
        <span style="font-size:11px;padding:2px 8px;border-radius:20px;background:var(--gray-bg);color:var(--gray-txt)">${op.jornada==="completa"?"Completa":"Reducida"}</span>
      </div>
      <div style="display:flex;align-items:center;gap:10px">
        <span style="font-size:11px;color:var(--text3)">${rango} <button class="btn btn-sm" onclick="editarOperario('${op.id}')" title="Editar alta/baja" style="font-size:10px;padding:1px 6px">✎</button></span>
        ${navMes}
      </div>
    </div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:10px">
      <div class="card" style="margin:0;padding:12px 16px"><div style="font-size:10px;color:var(--text3);text-transform:uppercase">Contratado</div><div style="font-size:24px;font-weight:600">${fmtHoras(hsContrat)}</div><div style="font-size:9px;color:var(--text3);margin-top:2px">${op.jornada==="completa"?"completa · calendario":"reducida · calendario"}</div></div>
      <div class="card" style="margin:0;padding:12px 16px"><div style="font-size:10px;color:var(--text3);text-transform:uppercase">Trabajado</div><div style="font-size:24px;font-weight:600">${fmtHoras(hsPagadas)}</div><div style="font-size:9px;color:var(--text3);margin-top:2px">cubierto (trab + feriados + a.just)</div></div>
      <div class="card" style="margin:0;padding:12px 16px;border-color:var(--green-txt)"><div style="font-size:10px;color:var(--text3);text-transform:uppercase">Pagado</div><div style="font-size:24px;font-weight:600;color:var(--green-txt)">${fmtHoras(hsPagado)}</div><div style="font-size:9px;color:var(--text3);margin-top:2px">trabajado + faltantes</div></div>
    </div>
    <div style="display:grid;grid-template-columns:repeat(5,1fr);gap:10px;margin-bottom:14px">
      <div class="card" style="margin:0;padding:12px 16px;${extras>0?'border-color:var(--green-txt)':''}"><div style="font-size:10px;color:var(--text3);text-transform:uppercase">Extras</div><div style="font-size:20px;font-weight:500;color:${extras>0?'var(--green-txt)':'var(--text3)'}">${extras>0?'+'+fmtHoras(extras):'—'}</div></div>
      <div class="card" style="margin:0;padding:12px 16px;${faltantes>0?'border-color:var(--red-txt)':''}"><div style="font-size:10px;color:var(--text3);text-transform:uppercase">Faltantes</div><div style="font-size:20px;font-weight:500;color:${faltantes>0?'var(--red-txt)':'var(--text3)'}">${faltantes>0?'−'+fmtHoras(faltantes):'—'}</div></div>
      <div class="card" style="margin:0;padding:12px 16px"><div style="font-size:10px;color:var(--text3);text-transform:uppercase">Feriado NT</div><div style="font-size:20px;font-weight:500;color:var(--amber-txt)">${fmtHoras(hsFerNT)}</div></div>
      <div class="card" style="margin:0;padding:12px 16px"><div style="font-size:10px;color:var(--text3);text-transform:uppercase">Aus. justif.</div><div style="font-size:20px;font-weight:500;color:var(--primary)">${fmtHoras(hsAJ)}</div></div>
      <div class="card" style="margin:0;padding:12px 16px"><div style="font-size:10px;color:var(--text3);text-transform:uppercase">Ausencias</div><div style="font-size:20px;font-weight:500">${nAus}</div></div>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px">
      <div style="font-size:11px;color:var(--text3)">Tocá una celda para editar el día (entrada/salida, ausente, reemplazo, feriado). El botón AUS marca ausente todo el día.</div>
      <div style="display:flex;gap:8px">
        <button class="btn btn-sm" onclick="traerAsignacionesOperario()">↧ Traer asignaciones</button>
        <button class="btn btn-sm btn-primary" onclick="agregarServicioOperario()">+ Servicio</button>
      </div>
    </div>
    ${ svcsInfo.length ? `<div class="card" style="overflow:hidden"><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:var(--surface2)">
        <th style="padding:6px 8px;font-size:9px;border:0.5px solid var(--border);text-align:left">Fecha</th>
        <th style="padding:6px 8px;font-size:9px;border:0.5px solid var(--border);text-align:left">Día</th>
        ${headServicios}
        <th style="padding:6px 8px;font-size:9px;border:0.5px solid var(--border);text-align:right">Total</th>
        <th style="padding:6px 8px;font-size:9px;border:0.5px solid var(--border)"></th>
      </tr></thead>
      <tbody>${filas}</tbody>
    </table></div></div>`
    : `<div class="card"><div class="placeholder"><h3>Planilla en blanco</h3><p>Agregá un servicio con "+ Servicio": se prellenan los días del mes según el horario del servicio, y después editás lo que haga falta.</p></div></div>` }`;
}

// --- Edición de la planilla de operario ---
// Trae los servicios que el operario ya tiene asignados (es titular de turnos)
// y prellena el mes. NO toca el lado del servicio: solo crea registros propios.
function traerAsignacionesOperario(){
  const op = APP.operarios.find(o=>o.id===OPERARIO_SEL);
  const diasMes = diasDelMes(APP.mes.y, APP.mes.m);
  const nuevos = [];
  APP.servicios.filter(s=>activoEnMes(s, APP.mes.y, APP.mes.m)).forEach(svc=>{
    (distDe(svc.id).turnos||[]).forEach(turno=>{
      if(turno.operarioId !== op.id) return;
      diasMes.forEach(({dw,iso})=>{
        if(!dentroDeRango(op,iso)) return;
        if(!(turno.dias||[]).includes(dw)) return;
        if(parteDe(op.id, svc.id, iso)) return;   // día ya cargado: no lo pisa
        const hd = horarioDia(turno,dw);
        nuevos.push({ id:nuevoIdParte(), opId:op.id, svcId:svc.id, fecha:iso, entrada:hd.entrada, salida:hd.salida, tipo:esFeriado(iso)?"feriado":"trab", obs:"" });
      });
    });
  });
  if(!nuevos.length){ alert("No se encontraron servicios asignados a este operario para este mes (o ya están cargados)."); return; }
  const nSvc = [...new Set(nuevos.map(n=>n.svcId))].length;
  if(!confirm(`Traer ${nSvc} servicio(s) asignado(s) · ${nuevos.length} día(s). Los días ya cargados no se tocan.`)) return;
  APP.planillaOp.push(...nuevos);
  guardarLocal();
  render();
  drivePlanillaOpBulk(nuevos);
}

let TMP_ADDSVC = { svcId:"", turnoIdx:0 };
function agregarServicioOperario(){ TMP_ADDSVC = { svcId:"", turnoIdx:0 }; modalAgregarServicioOp(); }
function modalAgregarServicioOp(){
  const activos = APP.servicios.filter(s=>activoEnMes(s, APP.mes.y, APP.mes.m)).sort((a,b)=>a.nombre.localeCompare(b.nombre,"es"));
  const svcOpts = `<option value="">— Elegí servicio —</option>` + activos.map(s=>`<option value="${s.id}" ${TMP_ADDSVC.svcId===s.id?"selected":""}>${s.nombre}</option>`).join("");
  let turnoBlock="";
  if(TMP_ADDSVC.svcId){
    const turnos = distDe(TMP_ADDSVC.svcId).turnos||[];
    if(!turnos.length){ turnoBlock=`<div style="font-size:12px;color:var(--amber-txt);margin-bottom:10px">⚠️ Este servicio no tiene turnos cargados. Cargalos en Distribución para poder prellenar los días.</div>`; }
    else if(turnos.length>1){
      turnoBlock=`<div class="modal-field"><label>Turno</label><select id="add-turno">${turnos.map((t,i)=>`<option value="${i}" ${TMP_ADDSVC.turnoIdx===i?"selected":""}>${t.nombre} · ${t.entrada}–${t.salida}</option>`).join("")}</select></div>`;
    }
  }
  const modal=document.getElementById("modal");
  modal.innerHTML=`<div class="modal-backdrop" onclick="cerrarModal()"></div>
   <div class="modal-box">
    <div class="modal-title">Agregar servicio a la planilla</div>
    <div class="modal-field"><label>Servicio</label>
      <select id="add-svc" onchange="TMP_ADDSVC.svcId=this.value;TMP_ADDSVC.turnoIdx=0;modalAgregarServicioOp()">${svcOpts}</select></div>
    ${turnoBlock}
    <div style="font-size:11px;color:var(--text3);margin-bottom:10px">Se prellenan los días del mes según el horario del servicio (los podés editar después).</div>
    <div class="modal-actions"><button class="btn" onclick="cerrarModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="confirmarAgregarServicioOp()">Agregar</button></div>
   </div>`;
  modal.style.display="flex";
}
function confirmarAgregarServicioOp(){
  if(!TMP_ADDSVC.svcId){ alert("Elegí un servicio"); return; }
  const op=APP.operarios.find(o=>o.id===OPERARIO_SEL);
  const svcId=TMP_ADDSVC.svcId;
  const turnos=distDe(svcId).turnos||[];
  if(!turnos.length){ alert("Ese servicio no tiene turnos cargados. Cargalos en Distribución primero."); return; }
  const tsel=document.getElementById("add-turno");
  const turno=turnos[tsel?Number(tsel.value):0];
  const nuevos=[];
  diasDelMes(APP.mes.y,APP.mes.m).forEach(({dw,iso})=>{
    if(!dentroDeRango(op,iso)) return;
    if(!(turno.dias||[]).includes(dw)) return;
    if(parteDe(op.id,svcId,iso)) return;
    const hd=horarioDia(turno,dw);
    nuevos.push({ id:nuevoIdParte(), opId:op.id, svcId, fecha:iso, entrada:hd.entrada, salida:hd.salida, tipo:esFeriado(iso)?"feriado":"trab", obs:"" });
  });
  if(!nuevos.length){ alert("No se generaron días (revisá el rango de alta/baja o que el turno tenga días)."); cerrarModal(); return; }
  APP.planillaOp.push(...nuevos);
  guardarLocal();
  cerrarModal(); render();
  drivePlanillaOpBulk(nuevos);
}
function abrirEditarParte(svcId,iso){
  const op=APP.operarios.find(o=>o.id===OPERARIO_SEL);
  const svc=APP.servicios.find(s=>s.id===svcId)||{nombre:"(servicio)"};
  const p=parteDe(op.id,svcId,iso);
  const cur=p||{entrada:"",salida:"",tipo:"trab",obs:""};
  const fecha=iso.split("-").reverse().join("/");
  const modal=document.getElementById("modal");
  modal.innerHTML=`<div class="modal-backdrop" onclick="cerrarModal()"></div>
   <div class="modal-box">
    <div class="modal-title">${svc.nombre} · ${fecha}</div>
    <div class="modal-field"><label>Tipo de día</label>
      <select id="pa-tipo" onchange="togglePaHorario()">
        <option value="trab" ${cur.tipo==="trab"?"selected":""}>Trabajó</option>
        <option value="feriado" ${cur.tipo==="feriado"?"selected":""}>Feriado trabajado</option>
        <option value="feriado_nt" ${cur.tipo==="feriado_nt"?"selected":""}>Feriado NO trabajado</option>
        <option value="reemplazo" ${cur.tipo==="reemplazo"?"selected":""}>Reemplazo (cubrió)</option>
        <option value="aus_justif" ${cur.tipo==="aus_justif"?"selected":""}>Ausencia justificada</option>
        <option value="ausente" ${cur.tipo==="ausente"?"selected":""}>Ausente (injustificada)</option>
      </select></div>
    <div id="pa-horario" style="display:${(cur.tipo==="ausente"||cur.tipo==="feriado_nt"||cur.tipo==="aus_justif")?"none":"flex"};gap:10px">
      <div class="modal-field" style="flex:1"><label>Entrada</label><input id="pa-ent" type="time" value="${cur.entrada||""}"></div>
      <div class="modal-field" style="flex:1"><label>Salida</label><input id="pa-sal" type="time" value="${cur.salida||""}"></div>
    </div>
    <div class="modal-field"><label>Observaciones</label><input id="pa-obs" type="text" value="${String(cur.obs||"").replace(/"/g,'&quot;')}" placeholder="opcional"></div>
    <div class="modal-actions">
      ${p?`<button class="btn" onclick="borrarParte('${p.id}')" style="color:var(--red-txt);margin-right:auto">Borrar día</button>`:""}
      <button class="btn" onclick="cerrarModal()">Cancelar</button>
      <button class="btn btn-primary" onclick="guardarParte('${svcId}','${iso}')">Guardar</button>
    </div>
   </div>`;
  modal.style.display="flex";
}
function togglePaHorario(){ const t=document.getElementById("pa-tipo").value; document.getElementById("pa-horario").style.display= (t==="ausente"||t==="feriado_nt"||t==="aus_justif")?"none":"flex"; }
function guardarParte(svcId,iso){
  const op=APP.operarios.find(o=>o.id===OPERARIO_SEL);
  const tipo=document.getElementById("pa-tipo").value;
  const sinHorario = (tipo==="ausente"||tipo==="feriado_nt"||tipo==="aus_justif");
  const entrada= sinHorario?"":(document.getElementById("pa-ent").value||"");
  const salida= sinHorario?"":(document.getElementById("pa-sal").value||"");
  const obs=document.getElementById("pa-obs").value.trim();
  if(!sinHorario && (!entrada||!salida)){ alert("Cargá entrada y salida (o poné el día como Ausente / Feriado no trabajado)."); return; }
  const ex=parteDe(op.id,svcId,iso);
  if(ex){
    APP.planillaOp=APP.planillaOp.map(p=>p.id===ex.id?{...p,entrada,salida,tipo,obs}:p);
    guardarLocal(); drivePlanillaOpSave(ex.id);
  } else {
    const nuevo={id:nuevoIdParte(),opId:op.id,svcId,fecha:iso,entrada,salida,tipo,obs};
    APP.planillaOp.push(nuevo); guardarLocal(); drivePlanillaOpSave(nuevo.id);
  }
  cerrarModal(); render();
}
function borrarParte(id){
  APP.planillaOp=APP.planillaOp.filter(p=>p.id!==id);
  guardarLocal(); drivePlanillaOpDelete(id);
  cerrarModal(); render();
}
function quitarServicioOperario(svcId){
  const op=APP.operarios.find(o=>o.id===OPERARIO_SEL);
  const svc=APP.servicios.find(s=>s.id===svcId)||{nombre:"ese servicio"};
  const delIds=partesOpMes(op.id,APP.mes.y,APP.mes.m).filter(p=>p.svcId===svcId).map(p=>p.id);
  if(!confirm(`¿Quitar ${svc.nombre} de la planilla de ${op.nombreCompleto} en ${MESES[APP.mes.m]}? Se borran ${delIds.length} día(s) cargado(s).`)) return;
  APP.planillaOp=APP.planillaOp.filter(p=>!delIds.includes(p.id));
  guardarLocal(); delIds.forEach(id=>drivePlanillaOpDelete(id));
  render();
}
function ausenteDiaOp(iso){
  const op=APP.operarios.find(o=>o.id===OPERARIO_SEL);
  const svcIds=svcsDeOpMes(op.id,APP.mes.y,APP.mes.m);
  if(!svcIds.length) return;
  const afectados=[];
  svcIds.forEach(svcId=>{
    const ex=parteDe(op.id,svcId,iso);
    if(ex){ const upd={...ex,tipo:"ausente"}; APP.planillaOp=APP.planillaOp.map(p=>p.id===ex.id?upd:p); afectados.push(upd); }
    else { const n={id:nuevoIdParte(),opId:op.id,svcId,fecha:iso,entrada:"",salida:"",tipo:"ausente",obs:""}; APP.planillaOp.push(n); afectados.push(n); }
  });
  guardarLocal(); render();
  drivePlanillaOpBulk(afectados);
}

// Descarga la planilla del operario en Excel (CSV), separada por servicio
function descargarPlanillaOperario(opId){
  const op = APP.operarios.find(o => o.id === opId);
  if(!op) return;
  const datos = datosPlanillaOperario(opId, APP.mes.y, APP.mes.m);
  const servicios = Object.values(datos).sort((a,b)=>a.svc.nombre.localeCompare(b.svc.nombre,"es"));
  const DIAS_LARGO = ["DOMINGO","LUNES","MARTES","MIÉRCOLES","JUEVES","VIERNES","SÁBADO"];
  const diasMes = diasDelMes(APP.mes.y, APP.mes.m);

  let lineas = [];
  lineas.push(`Planilla de operario;${op.nombreCompleto}`);
  lineas.push(`Período;${MESES[APP.mes.m]} ${APP.mes.y}`);
  lineas.push("");

  if(!servicios.length){
    lineas.push("Sin actividad registrada este mes.");
  }

  servicios.forEach((s, idx) => {
    lineas.push(`${servicios.length>1?`SERVICIO ${idx+1} - `:""}${s.svc.nombre}`);
    lineas.push("Fecha;Día;Entrada;Salida;Feriado;Obs;Horas");
    const porIso = {};
    s.dias.forEach(dd => { porIso[dd.iso] = dd; });
    diasMes.forEach(({d,dw,iso}) => {
      const dd = porIso[iso];
      const fer = esFeriado(iso);
      const fecha = `${String(d).padStart(2,"0")}/${String(APP.mes.m+1).padStart(2,"0")}/${APP.mes.y}`;
      lineas.push([
        fecha, DIAS_LARGO[dw], dd?dd.entrada:"", dd?dd.salida:"",
        fer?"FERIADO":"", (dd&&dd.rol==="reemplazo")?"Cubrió":"", dd?fmtHoras(dd.hs):"0",
      ].join(";"));
    });
    lineas.push(`;;;;;;`);
    lineas.push(`;;;;;Total ${s.svc.nombre};${fmtHoras(s.totalHs)}`);
    lineas.push("");
  });

  const totalGeneral = servicios.reduce((a,s)=>a+s.totalHs,0);
  lineas.push(`;;;;;TOTAL GENERAL;${fmtHoras(totalGeneral)}`);

  descargarCSV(lineas, `Planilla_${op.nombreCompleto.replace(/[^a-zA-Z0-9]/g,"_")}_${MESES[APP.mes.m]}_${APP.mes.y}.csv`);
}
function renderPersonal(){
  const activos = APP.supervisores.filter(s => s.estado === "activo")
    .sort((a,b) => a.nombreCompleto.localeCompare(b.nombreCompleto,"es"));
  const filas = activos.map(s => `<tr>
    <td style="font-family:monospace;font-size:11px;color:var(--text3)">${s.id}</td>
    <td><strong>${s.nombreCompleto}</strong></td>
    <td>${s.cargo==="jefe"?'<span class="tag" style="background:var(--purple-bg);color:var(--purple-txt);font-size:11px;padding:2px 8px;border-radius:20px">Jefe operativo</span>':'<span class="tag" style="background:var(--blue-bg);color:var(--blue-txt);font-size:11px;padding:2px 8px;border-radius:20px">Supervisor</span>'}</td>
    <td style="white-space:nowrap">
      <button class="btn btn-sm" onclick="editarSupervisor('${s.id}')">Editar</button>
      <button class="btn btn-sm" onclick="bajaSupervisor('${s.id}')" style="color:var(--red-txt)">Baja</button>
    </td>
  </tr>`).join("");

  return `<div style="display:flex;justify-content:flex-end;margin-bottom:14px">
      <button class="btn btn-primary" onclick="nuevoSupervisor()">+ Nuevo supervisor</button>
    </div>
    <div class="card"><div class="card-header"><h3>Supervisores y jefes operativos</h3>
      <span style="font-size:11px;color:var(--text3)">${activos.length} activo(s)</span></div>
    <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:var(--surface2)">
        <th style="text-align:left;padding:9px 14px;font-size:10px;color:var(--text3);text-transform:uppercase">ID</th>
        <th style="text-align:left;padding:9px 14px;font-size:10px;color:var(--text3);text-transform:uppercase">Nombre completo</th>
        <th style="text-align:left;padding:9px 14px;font-size:10px;color:var(--text3);text-transform:uppercase">Cargo</th>
        <th style="padding:9px 14px"></th>
      </tr></thead>
      <tbody>${filas || `<tr><td colspan="4" style="text-align:center;padding:32px;color:var(--text3)">No hay supervisores cargados todavía.</td></tr>`}</tbody>
    </table></div></div>`;
}

function nuevoSupervisor(){ abrirModalSupervisor(null); }
function editarSupervisor(id){ abrirModalSupervisor(id); }

function abrirModalSupervisor(id){
  const sup = id ? APP.supervisores.find(s => s.id === id) : null;
  const modal = document.getElementById("modal");
  modal.innerHTML = `
    <div class="modal-backdrop" onclick="cerrarModal()"></div>
    <div class="modal-box">
      <div class="modal-title">${sup ? "Editar" : "Nuevo"} supervisor</div>
      <div class="modal-field">
        <label>Nombre completo</label>
        <input id="sup-nombre" type="text" value="${sup?sup.nombreCompleto:""}" placeholder="Ej: Pereyra Leonardo">
      </div>
      <div class="modal-field">
        <label>Cargo</label>
        <select id="sup-cargo">
          <option value="supervisor" ${sup&&sup.cargo==="supervisor"?"selected":""}>Supervisor</option>
          <option value="jefe" ${sup&&sup.cargo==="jefe"?"selected":""}>Jefe operativo</option>
        </select>
      </div>
      ${sup?"":`<div class="modal-hint">Se crea con la contraseña <strong>super2024</strong>. Se puede cambiar después.</div>`}
      <div class="modal-actions">
        <button class="btn" onclick="cerrarModal()">Cancelar</button>
        <button class="btn btn-primary" onclick="guardarSupervisor('${id||""}')">${sup?"Guardar":"Crear"}</button>
      </div>
    </div>`;
  modal.style.display = "flex";
}

function guardarSupervisor(id){
  const nombre = document.getElementById("sup-nombre").value.trim();
  const cargo  = document.getElementById("sup-cargo").value;
  if(!nombre){ alert("Ingresá el nombre completo"); return; }

  if(id){
    APP.supervisores = APP.supervisores.map(s => s.id===id ? {...s, nombreCompleto:nombre, cargo} : s);
  } else {
    APP.supervisores.push({
      id: nuevoId("P"),
      nombreCompleto: nombre,
      cargo,
      estado: "activo",
      clave: "super2024",
    });
  }
  guardarLocal();
  driveSaveSupervisor(id || APP.supervisores[APP.supervisores.length-1].id);
  cerrarModal();
  render();
}

function bajaSupervisor(id){
  const sup = APP.supervisores.find(s => s.id === id);
  if(!sup) return;
  if(!confirm(`¿Dar de baja a ${sup.nombreCompleto}?`)) return;
  APP.supervisores = APP.supervisores.map(s => s.id===id ? {...s, estado:"inactivo"} : s);
  guardarLocal();
  driveSaveSupervisor(id);
  render();
}
function renderDistribucion(){
  const activos = APP.servicios.filter(s => s.estado === "activo")
    .sort((a,b) => a.nombre.localeCompare(b.nombre,"es"));
  if(!activos.length){
    return placeholder("Distribución de servicios", "Todavía no hay servicios cargados. La distribución se define al crear cada servicio.");
  }
  const filas = activos.map(s => {
    const d = distDe(s.id);
    const turnosHtml = (d.turnos||[]).map(t => {
      const op = APP.operarios.find(o=>o.id===t.operarioId);
      return `<div style="padding:4px 0;font-size:12px">
        <strong>${t.nombre}</strong> · ${resumenDias(t.dias)} · ${t.entrada}-${t.salida}
        ${op?`· <span style="color:var(--text2)">${op.nombreCompleto}</span>`:'· <span style="color:var(--text3)">sin operario</span>'}
      </div>`;
    }).join("") || '<span style="color:var(--text3);font-size:12px">Sin turnos</span>';
    return `<tr>
      <td style="vertical-align:top;padding:12px 14px"><strong>${s.nombre}</strong><br>
        <span style="font-size:10px;color:var(--text3);font-family:monospace">${s.id}</span></td>
      <td style="padding:12px 14px">${turnosHtml}</td>
      <td style="vertical-align:top;padding:12px 14px">
        ${tienePermiso("editar")?`<button class="btn btn-sm" onclick="editarServicio('${s.id}')">Editar</button>`:""}
      </td>
    </tr>`;
  }).join("");
  return `<div class="card"><div class="card-header"><h3>Distribución de servicios</h3>
    <span style="font-size:11px;color:var(--text3)">${activos.length} servicio(s)</span></div>
  <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
    <thead><tr style="background:var(--surface2)">
      <th style="text-align:left;padding:9px 14px;font-size:10px;color:var(--text3);text-transform:uppercase">Servicio</th>
      <th style="text-align:left;padding:9px 14px;font-size:10px;color:var(--text3);text-transform:uppercase">Turnos</th>
      <th style="padding:9px 14px"></th>
    </tr></thead>
    <tbody>${filas}</tbody>
  </table></div></div>`;
}
// ============================================================
// PLANILLA DEL MES — cruza distribución (hoja 5) con movimientos (hoja 8)
// ============================================================
function movsDe(svcId, y, m){
  const pref = isoFecha(y,m,1).slice(0,7); // "YYYY-MM"
  return APP.movimientos.filter(mv => mv.svcId===svcId && (mv.fecha||"").startsWith(pref));
}

// Normaliza fechas de un servicio a string "YYYY-MM-DD"
function normalizarServicio(s){
  const fechaStr = (v) => {
    if(!v) return "";
    if(v instanceof Date) return isoFecha(v.getFullYear(), v.getMonth(), v.getDate());
    const str = String(v).trim();
    if(str.includes("T")){ const d=new Date(str); if(!isNaN(d.getTime())) return isoFecha(d.getFullYear(),d.getMonth(),d.getDate()); }
    return str.slice(0,10);
  };
  return { ...s, fechaInicio: fechaStr(s.fechaInicio), fechaBaja: fechaStr(s.fechaBaja) };
}

// Normaliza un movimiento: fecha siempre string "YYYY-MM-DD", horarios string "HH:MM"
function normalizarMovimiento(mv){
  const fechaStr = (v) => {
    if(!v) return "";
    if(v instanceof Date) return isoFecha(v.getFullYear(), v.getMonth(), v.getDate());
    const s = String(v).trim();
    if(s.includes("T")){ const d=new Date(s); if(!isNaN(d.getTime())) return isoFecha(d.getFullYear(),d.getMonth(),d.getDate()); }
    return s.slice(0,10);
  };
  const horaStr = (v) => {
    if(!v) return "";
    if(v instanceof Date) return `${String(v.getHours()).padStart(2,"0")}:${String(v.getMinutes()).padStart(2,"0")}`;
    const s = String(v).trim();
    if(s.includes("T")){ const d=new Date(s); if(!isNaN(d.getTime())) return `${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`; }
    return s;
  };
  return { ...mv,
    fecha: fechaStr(mv.fecha),
    entrada: horaStr(mv.entrada),
    salida: horaStr(mv.salida),
  };
}

// Devuelve, para un servicio y mes, un array de filas: {iso, d, dw, feriado, turnos:[{turno, estado, hs, mov}]}
function planillaServicio(svcId, y, m){
  const dist = distDe(svcId);
  const turnos = dist.turnos || [];
  const movs = movsDe(svcId, y, m);
  const hoy = hoyISO();
  const svc = APP.servicios.find(s => s.id === svcId) || {};
  const fInicio = (svc.fechaInicio && /^\d{4}-\d{2}-\d{2}/.test(svc.fechaInicio)) ? svc.fechaInicio.slice(0,10) : null;
  const fBaja = (svc.fechaBaja && /^\d{4}-\d{2}-\d{2}/.test(svc.fechaBaja)) ? svc.fechaBaja.slice(0,10) : null;
  const filas = [];

  diasDelMes(y,m).forEach(({d,dw,iso}) => {
    // Respetar fecha de inicio y de baja del servicio
    if(fInicio && iso < fInicio) return;
    if(fBaja && iso > fBaja) return;
    const fer = esFeriado(iso);
    // Qué turnos aplican este día según su distribución
    const turnosDelDia = turnos.filter(t => (t.dias||[]).includes(dw));
    if(!turnosDelDia.length && !fer) return; // día sin actividad
    if(!turnosDelDia.length) return;

    const turnosFila = turnosDelDia.map(t => {
      // Buscar movimiento que aplique a este turno en esta fecha
      const mov = movs.find(mv => mv.turnoId===t.id && mv.fecha===iso);
      // Horario real de este día (puntual o base)
      const hd = horarioDia(t, dw);
      const hsBase = hsEntreHorarios(hd.entrada, hd.salida);
      let estado = "trabajado", hs = hsBase;
      const esPasadoOHoy = iso <= hoy;

      if(mov){
        if(mov.tipo==="ausencia"){ estado="ausente"; hs=0; }
        else if(mov.tipo==="reemplazo"){
          estado="reemplazo";
          // Si el reemplazante hizo otro horario, usar esas horas reales
          hs = (mov.entrada && mov.salida) ? hsEntreHorarios(mov.entrada, mov.salida) : hsBase;
        }
        else if(mov.tipo==="feriado_trabajado"){ estado="feriado_trab"; hs=hsBase; }
        else if(mov.tipo==="cambio_temporal"){ estado="cambio"; hs=hsEntreHorarios(mov.entrada||hd.entrada, mov.salida||hd.salida); }
      } else if(fer){
        estado="feriado_no_trab"; hs=0;
      } else if(!esPasadoOHoy){
        estado="futuro";
      }
      return { turno:t, estado, hs, mov, hsBase, horario:hd };
    });

    filas.push({ iso, d, dw, feriado:fer, turnos:turnosFila });
  });
  return filas;
}

function resumenPlanilla(svcId, y, m){
  const filas = planillaServicio(svcId, y, m);
  let hsSimples=0, hsFeriado=0, ausencias=0;
  filas.forEach(f => f.turnos.forEach(t => {
    if(t.estado==="feriado_trab") hsFeriado += t.hs;
    else hsSimples += t.hs;
    if(t.estado==="ausente") ausencias++;
  }));
  return { hsSimples, hsFeriado, ausencias, totalHs: hsSimples+hsFeriado };
}

const ESTADO_LABEL = {
  trabajado:{txt:"Trabajado",bg:"var(--green-bg)",fg:"var(--green-txt)"},
  ausente:{txt:"Ausente",bg:"var(--red-bg)",fg:"var(--red-txt)"},
  reemplazo:{txt:"Reemplazo",bg:"var(--blue-bg)",fg:"var(--blue-txt)"},
  feriado_trab:{txt:"Feriado trabajado",bg:"var(--amber-bg)",fg:"var(--amber-txt)"},
  feriado_no_trab:{txt:"Feriado",bg:"var(--gray-bg)",fg:"var(--gray-txt)"},
  cambio:{txt:"Cambio temporal",bg:"var(--purple-bg)",fg:"var(--purple-txt)"},
  futuro:{txt:"—",bg:"transparent",fg:"var(--text3)"},
};

function serviciosVisibles(){
  const todos = APP.servicios.filter(s => s.estado==="activo");
  if(tienePermiso("verTodo")) return todos;
  // supervisor: solo los suyos
  return todos.filter(s => s.supervisorId === APP.auth.supervisorId);
}

let CONTROL_SVC = null;

function renderControl(){
  const svcs = serviciosVisibles().sort((a,b)=>a.nombre.localeCompare(b.nombre,"es"));
  if(!svcs.length){
    return placeholder("Control de horas", "No tenés servicios asignados para este mes.");
  }

  // Navegación de mes
  const navMes = `<div style="display:flex;align-items:center;gap:10px">
    <button class="btn btn-sm" onclick="cambiarMes(-1)">‹</button>
    <span style="font-size:14px;font-weight:500;min-width:120px;text-align:center">${MESES[APP.mes.m]} ${APP.mes.y}</span>
    <button class="btn btn-sm" onclick="cambiarMes(1)">›</button>
  </div>`;

  // Si no hay servicio seleccionado, mostrar lista
  if(!CONTROL_SVC || !svcs.find(s=>s.id===CONTROL_SVC)){
    const filas = svcs.map(s => {
      const r = resumenPlanilla(s.id, APP.mes.y, APP.mes.m);
      return `<tr onclick="CONTROL_SVC='${s.id}';render()" style="cursor:pointer">
        <td style="padding:11px 14px"><strong>${s.nombre}</strong></td>
        <td style="padding:11px 14px;font-family:monospace;font-size:12px">${fmtHoras(r.totalHs)} hs</td>
        <td style="padding:11px 14px">${r.ausencias?`<span style="color:var(--red-txt);font-size:12px">${r.ausencias} ausencia(s)</span>`:'<span style="color:var(--text3);font-size:12px">—</span>'}</td>
        <td style="padding:11px 14px;text-align:right"><span class="btn btn-sm">Ver planilla ›</span></td>
      </tr>`;
    }).join("");
    return `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">${navMes}
        <button class="btn btn-primary" onclick="abrirFichar()">⚠️ Fichar anomalía</button></div>
      <div class="card"><div class="card-header"><h3>Servicios — ${MESES[APP.mes.m]} ${APP.mes.y}</h3></div>
      <table style="width:100%;border-collapse:collapse"><tbody>${filas}</tbody></table></div>`;
  }

  // Planilla de un servicio
  const svc = svcs.find(s=>s.id===CONTROL_SVC);
  const filas = planillaServicio(svc.id, APP.mes.y, APP.mes.m);
  const r = resumenPlanilla(svc.id, APP.mes.y, APP.mes.m);

  const puedeEditarPlanilla = tienePermiso("editar");

  const filasHtml = filas.map(f => {
    return f.turnos.map((t,ti) => {
      const el = ESTADO_LABEL[t.estado] || ESTADO_LABEL.trabajado;
      const hor = t.horario ? `${t.horario.entrada}-${t.horario.salida}` : "";
      // Si hubo reemplazo/cambio con horario propio, mostrarlo
      const horReal = (t.mov && t.mov.entrada && t.mov.salida) ? `${t.mov.entrada}-${t.mov.salida}` : hor;
      const opNom = (t.mov && t.mov.reemplazoId) ? (APP.operarios.find(o=>o.id===t.mov.reemplazoId)?.nombreCompleto||"") : "";
      return `<tr>
        ${ti===0?`<td rowspan="${f.turnos.length}" style="padding:8px 12px;font-family:monospace;font-size:12px;border-right:0.5px solid var(--border)">
          ${String(f.d).padStart(2,"0")}/${String(APP.mes.m+1).padStart(2,"0")}<br>
          <span style="font-size:10px;color:var(--text3)">${DIAS_LETRA[f.dw]}</span>
          ${f.feriado?`<br><span style="font-size:9px;color:var(--amber-txt)">${f.feriado}</span>`:""}</td>`:""}
        <td style="padding:8px 12px;font-size:12px">${t.turno.nombre}</td>
        <td style="padding:8px 12px;font-family:monospace;font-size:11px;color:var(--text2)">${horReal}${opNom?`<br><span style="font-size:10px;color:var(--blue-txt)">↳ ${opNom}</span>`:""}</td>
        <td style="padding:8px 12px"><span style="background:${el.bg};color:${el.fg};font-size:11px;padding:2px 8px;border-radius:20px">${el.txt}</span></td>
        <td style="padding:8px 12px;font-family:monospace;font-size:12px;text-align:right">${t.hs>0?fmtHoras(t.hs):"—"}</td>
        ${puedeEditarPlanilla?`<td style="padding:8px 12px;text-align:center">
          <button class="btn btn-sm" style="font-size:11px;padding:3px 8px" onclick="editarDiaPlanilla('${svc.id}','${t.turno.id}','${f.iso}')">✏️</button>
        </td>`:""}
      </tr>`;
    }).join("");
  }).join("");

  return `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
      <div style="display:flex;align-items:center;gap:10px">
        <button class="btn btn-sm" onclick="CONTROL_SVC=null;render()">‹ Volver</button>
        <h2 style="font-size:16px;font-weight:500">${svc.nombre}</h2>
      </div>
      ${navMes}
    </div>
    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:14px">
      <div class="card" style="margin:0;padding:12px 16px"><div style="font-size:10px;color:var(--text3);text-transform:uppercase">Hs simples</div><div style="font-size:22px;font-weight:500;color:var(--primary)">${fmtHoras(r.hsSimples)}</div></div>
      <div class="card" style="margin:0;padding:12px 16px"><div style="font-size:10px;color:var(--text3);text-transform:uppercase">Hs feriado</div><div style="font-size:22px;font-weight:500">${fmtHoras(r.hsFeriado)}</div></div>
      <div class="card" style="margin:0;padding:12px 16px"><div style="font-size:10px;color:var(--text3);text-transform:uppercase">Total hs</div><div style="font-size:22px;font-weight:500">${fmtHoras(r.totalHs)}</div></div>
      <div class="card" style="margin:0;padding:12px 16px"><div style="font-size:10px;color:var(--text3);text-transform:uppercase">Ausencias</div><div style="font-size:22px;font-weight:500;color:${r.ausencias?'var(--red-txt)':'var(--text)'}">${r.ausencias}</div></div>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-bottom:12px">
      <button class="btn" onclick="descargarPlanillaServicio('${svc.id}')">⬇️ Descargar Excel</button>
      <button class="btn btn-primary" onclick="abrirFichar('${svc.id}')">⚠️ Fichar anomalía</button>
    </div>
    <div class="card"><table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:var(--surface2)">
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Fecha</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Turno</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Horario</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Estado</th>
        <th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Hs</th>
        ${puedeEditarPlanilla?`<th style="padding:8px 12px"></th>`:""}
      </tr></thead>
      <tbody>${filasHtml}</tbody>
    </table></div>`;
}

function cambiarMes(delta){
  let m = APP.mes.m + delta, y = APP.mes.y;
  if(m<0){ m=11; y--; } if(m>11){ m=0; y++; }
  APP.mes = {y,m};
  render();
}

// ============================================================
// DESCARGA DE PLANILLA DEL SERVICIO (Excel via CSV)
// ============================================================
function descargarPlanillaServicio(svcId){
  const svc = APP.servicios.find(s => s.id === svcId);
  if(!svc) return;
  const filas = planillaServicio(svcId, APP.mes.y, APP.mes.m);
  const r = resumenPlanilla(svcId, APP.mes.y, APP.mes.m);
  const fac = facDe(svcId);
  const DIAS_LARGO = ["Domingo","Lunes","Martes","Miércoles","Jueves","Viernes","Sábado"];

  // Encabezado
  let lineas = [];
  lineas.push(`Planilla de servicio;${svc.nombre}`);
  if(svc.razonSocial) lineas.push(`Razón social;${svc.razonSocial}`);
  if(svc.cuit) lineas.push(`CUIT;${svc.cuit}`);
  lineas.push(`Período;${MESES[APP.mes.m]} ${APP.mes.y}`);
  lineas.push("");
  lineas.push("Fecha;Día;Turno;Horario;Estado;Operario;Horas");

  const nombreEstado = {
    trabajado:"Trabajado", ausente:"Ausente", reemplazo:"Reemplazo",
    feriado_trab:"Feriado trabajado", feriado_no_trab:"Feriado no trabajado",
    cambio:"Cambio horario", futuro:"",
  };

  filas.forEach(f => {
    // Saltar domingos sin actividad y días futuros vacíos para el cliente
    f.turnos.forEach(t => {
      if(t.estado === "futuro") return;
      const hor = (t.mov && t.mov.entrada && t.mov.salida) ? `${t.mov.entrada}-${t.mov.salida}`
                : (t.horario ? `${t.horario.entrada}-${t.horario.salida}` : "");
      const opNom = (t.mov && t.mov.reemplazoId)
                  ? (APP.operarios.find(o=>o.id===t.mov.reemplazoId)?.nombreCompleto||"")
                  : (APP.operarios.find(o=>o.id===t.turno.operarioId)?.nombreCompleto||"");
      const fechaTxt = `${String(f.d).padStart(2,"0")}/${String(APP.mes.m+1).padStart(2,"0")}/${APP.mes.y}`;
      lineas.push([
        fechaTxt, DIAS_LARGO[f.dw], t.turno.nombre, hor,
        nombreEstado[t.estado]||t.estado, opNom, fmtHoras(t.hs)
      ].join(";"));
    });
  });

  lineas.push("");
  lineas.push(`Total horas simples;${fmtHoras(r.hsSimples)}`);
  lineas.push(`Total horas feriado;${fmtHoras(r.hsFeriado)}`);
  lineas.push(`Total horas;${fmtHoras(r.totalHs)}`);
  lineas.push(`Ausencias;${r.ausencias}`);

  // BOM para que Excel abra bien los acentos, separador ; para locale es-AR
  const csv = "\uFEFF" + lineas.join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `Planilla_${svc.nombre.replace(/[^a-zA-Z0-9]/g,"_")}_${MESES[APP.mes.m]}_${APP.mes.y}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Descarga un CSV listo para Excel (BOM + separador ; para es-AR)
function descargarCSV(lineas, nombreArchivo){
  const csv = "\uFEFF" + lineas.join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombreArchivo;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ============================================================
// DESCARGA DE FACTURACIÓN DEL MES — todos los servicios juntos
// ============================================================
function descargarFacturacionMes(){
  let svcs = APP.servicios.filter(s => activoEnMes(s, APP.mes.y, APP.mes.m))
    .sort((a,b)=>a.nombre.localeCompare(b.nombre,"es"));
  if(PREFAC_PERIODO !== "todos") svcs = svcs.filter(s => periodoDe(s.id) === PREFAC_PERIODO);
  if(!svcs.length){ alert("No hay servicios para facturar en este período."); return; }

  const etiqueta = PREFAC_PERIODO==="todos" ? "Todos los períodos" : "Período "+PERIODO_LABEL[PREFAC_PERIODO];
  let lineas = [];
  lineas.push(`Facturación;${MESES[APP.mes.m]} ${APP.mes.y};${etiqueta}`);
  lineas.push("");
  lineas.push("Servicio;Período;Razón social;CUIT;Tipo;Hs simples;Hs feriado;Valor hora;Subtotal;IVA;Total");

  let tSimples=0, tFeriado=0, tSubtotal=0, tIva=0, tTotal=0;

  svcs.forEach(svc => {
    const f = calcFacturacion(svc.id, APP.mes.y, APP.mes.m);
    const tipo = f.esFijo ? "Monto fijo" : "Tipo "+f.tipoFactura;
    const vh = f.esFijo ? montoFijoDe(svc.id) : f.vh;
    lineas.push([
      svc.nombre,
      PERIODO_LABEL[periodoDe(svc.id)],
      svc.razonSocial||"",
      svc.cuit||"",
      tipo,
      f.esFijo ? "" : fmtHoras(f.hsSimples),
      f.esFijo ? "" : fmtHoras(f.hsFeriado),
      Math.round(vh),
      Math.round(f.subtotal),
      Math.round(f.iva),
      Math.round(f.total),
    ].join(";"));
    tSimples += f.hsSimples; tFeriado += f.hsFeriado;
    tSubtotal += f.subtotal; tIva += f.iva; tTotal += f.total;
  });

  lineas.push("");
  lineas.push([
    "TOTALES","","","","",
    fmtHoras(tSimples), fmtHoras(tFeriado), "",
    Math.round(tSubtotal), Math.round(tIva), Math.round(tTotal),
  ].join(";"));

  const sufijo = PREFAC_PERIODO==="todos" ? "" : "_Dia"+PREFAC_PERIODO;
  descargarCSV(lineas, `Facturacion_${MESES[APP.mes.m]}_${APP.mes.y}${sufijo}.csv`);
}

// ============================================================
// FICHAR ANOMALÍA — agrega fila en movimientos (hoja 8)
// ============================================================
let FICHAR = null;

function abrirFichar(svcId){
  FICHAR = { svcId: svcId||"", turnoId:"", fecha: hoyISO(), tipo:"ausencia", reemplazoId:"", horarioDistinto:false, entrada:"", salida:"", obs:"" };
  mostrarModalFichar();
}

function mostrarModalFichar(){
  const svcs = serviciosVisibles().sort((a,b)=>a.nombre.localeCompare(b.nombre,"es"));
  const svcOpts = svcs.map(s=>`<option value="${s.id}" ${FICHAR.svcId===s.id?"selected":""}>${s.nombre}</option>`).join("");
  const dist = FICHAR.svcId ? distDe(FICHAR.svcId) : {turnos:[]};
  const turnoOpts = (dist.turnos||[]).map(t=>`<option value="${t.id}" ${FICHAR.turnoId===t.id?"selected":""}>${t.nombre} (${t.entrada}-${t.salida})</option>`).join("");
  const opsOpts = APP.operarios.filter(o=>o.estado==="activo").map(o=>`<option value="${o.id}" ${FICHAR.reemplazoId===o.id?"selected":""}>${o.nombreCompleto}</option>`).join("");

  const modal = document.getElementById("modal");
  modal.innerHTML = `
    <div class="modal-backdrop" onclick="cerrarModal();FICHAR=null"></div>
    <div class="modal-box">
      <div class="modal-title">⚠️ Fichar anomalía</div>
      <div class="modal-field"><label>Servicio</label>
        <select onchange="FICHAR.svcId=this.value;FICHAR.turnoId='';mostrarModalFichar()">
          <option value="">— Elegí —</option>${svcOpts}
        </select></div>
      ${FICHAR.svcId?`<div class="modal-field"><label>Turno</label>
        <select onchange="FICHAR.turnoId=this.value;mostrarModalFichar()">
          <option value="">— Elegí el turno —</option>${turnoOpts}
        </select></div>`:""}
      <div class="modal-field"><label>Fecha</label>
        <input type="date" value="${FICHAR.fecha}" onchange="FICHAR.fecha=this.value"></div>
      <div class="modal-field"><label>Tipo</label>
        <select onchange="FICHAR.tipo=this.value;mostrarModalFichar()">
          <option value="ausencia" ${FICHAR.tipo==="ausencia"?"selected":""}>Ausencia (no cubierta)</option>
          <option value="reemplazo" ${FICHAR.tipo==="reemplazo"?"selected":""}>Reemplazo (cubierta)</option>
          <option value="feriado_trabajado" ${FICHAR.tipo==="feriado_trabajado"?"selected":""}>Feriado trabajado</option>
          <option value="cambio_temporal" ${FICHAR.tipo==="cambio_temporal"?"selected":""}>Cambio temporal de horario</option>
        </select></div>
      ${FICHAR.tipo==="reemplazo"?`<div class="modal-field"><label>Operario que cubrió</label>
        <select onchange="FICHAR.reemplazoId=this.value"><option value="">— Elegí —</option>${opsOpts}</select></div>
        <div class="modal-field" style="margin-bottom:6px"><label style="display:flex;align-items:center;gap:8px;cursor:pointer">
          <input type="checkbox" ${FICHAR.horarioDistinto?"checked":""} onchange="FICHAR.horarioDistinto=this.checked;mostrarModalFichar()" style="width:auto">
          El reemplazante hizo otro horario
        </label></div>
        ${FICHAR.horarioDistinto?`<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
          <div class="modal-field"><label>Entrada real</label><input type="time" value="${FICHAR.entrada}" onchange="FICHAR.entrada=this.value"></div>
          <div class="modal-field"><label>Salida real</label><input type="time" value="${FICHAR.salida}" onchange="FICHAR.salida=this.value"></div>
        </div>`:""}`:""}
      ${FICHAR.tipo==="cambio_temporal"?`<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div class="modal-field"><label>Nueva entrada</label><input type="time" value="${FICHAR.entrada}" onchange="FICHAR.entrada=this.value"></div>
        <div class="modal-field"><label>Nueva salida</label><input type="time" value="${FICHAR.salida}" onchange="FICHAR.salida=this.value"></div>
      </div>`:""}
      <div class="modal-field"><label>Observación (opcional)</label>
        <input type="text" value="${FICHAR.obs}" onchange="FICHAR.obs=this.value" placeholder="Detalle..."></div>
      <div class="modal-actions">
        <button class="btn" onclick="cerrarModal();FICHAR=null">Cancelar</button>
        <button class="btn btn-primary" onclick="guardarFichar()">Fichar</button>
      </div>
    </div>`;
  modal.style.display = "flex";
}

function guardarFichar(){
  const f = FICHAR;
  if(!f.svcId){ alert("Elegí el servicio"); return; }
  if(!f.turnoId){ alert("Elegí el turno"); return; }
  if(!f.fecha){ alert("Elegí la fecha"); return; }
  if(f.tipo==="reemplazo" && !f.reemplazoId){ alert("Elegí quién cubrió"); return; }

  // Determinar entrada/salida según el tipo
  let entrada = "", salida = "";
  if(f.tipo === "cambio_temporal"){
    entrada = f.entrada; salida = f.salida;
  } else if(f.tipo === "reemplazo" && f.horarioDistinto){
    entrada = f.entrada; salida = f.salida;
  }

  APP.movimientos.push({
    id: nuevoId("M"),
    svcId: f.svcId,
    turnoId: f.turnoId,
    fecha: f.fecha,
    tipo: f.tipo,
    reemplazoId: f.reemplazoId||"",
    entrada: entrada,
    salida: salida,
    obs: f.obs||"",
    quien: APP.auth.supervisorId || APP.auth.perfil,
    quienNombre: APP.auth.usuario,
    timestamp: new Date().toISOString(),
  });
  const nuevoMov = APP.movimientos[APP.movimientos.length-1];
  guardarLocal();
  driveAddMovimiento(nuevoMov);
  cerrarModal();
  FICHAR = null;
  render();
}
const TIPO_MOV_LABEL = {
  ausencia:"Ausencia", reemplazo:"Reemplazo",
  feriado_trabajado:"Feriado trabajado", cambio_temporal:"Cambio temporal",
};

// ============================================================
// EDITAR DÍA DE PLANILLA (RRHH) — corrige lo ya fichado
// Crea, reemplaza o borra el movimiento de ese día/turno
// ============================================================
let EDIT_DIA = null;

function editarDiaPlanilla(svcId, turnoId, iso){
  const dist = distDe(svcId);
  const turno = (dist.turnos||[]).find(t => t.id === turnoId);
  if(!turno){ alert("No se encontró el turno"); return; }
  // Buscar si ya hay un movimiento para este día/turno
  const movExistente = APP.movimientos.find(m => m.svcId===svcId && m.turnoId===turnoId && m.fecha===iso);
  const dw = new Date(iso+"T00:00:00").getDay();
  const hd = horarioDia(turno, dw);

  EDIT_DIA = {
    svcId, turnoId, iso,
    turnoNombre: turno.nombre,
    movId: movExistente ? movExistente.id : null,
    // Estado actual: si hay mov usa su tipo, si no "normal"
    tipo: movExistente ? movExistente.tipo : "normal",
    reemplazoId: movExistente ? (movExistente.reemplazoId||"") : "",
    horarioDistinto: movExistente ? !!(movExistente.entrada && movExistente.salida) : false,
    entrada: movExistente && movExistente.entrada ? movExistente.entrada : hd.entrada,
    salida: movExistente && movExistente.salida ? movExistente.salida : hd.salida,
    obs: movExistente ? (movExistente.obs||"") : "",
    horarioBase: hd,
  };
  mostrarModalEditarDia();
}

function mostrarModalEditarDia(){
  const e = EDIT_DIA;
  const fechaTxt = e.iso.split("-").reverse().join("/");
  const opsOpts = APP.operarios.filter(o=>o.estado==="activo")
    .map(o=>`<option value="${o.id}" ${e.reemplazoId===o.id?"selected":""}>${o.nombreCompleto}</option>`).join("");

  const modal = document.getElementById("modal");
  modal.innerHTML = `
    <div class="modal-backdrop" onclick="cerrarModal();EDIT_DIA=null"></div>
    <div class="modal-box">
      <div class="modal-title">✏️ Corregir día — ${fechaTxt}</div>
      <div style="font-size:12px;color:var(--text2);margin-bottom:14px">${e.turnoNombre} · horario base ${e.horarioBase.entrada}-${e.horarioBase.salida}</div>

      <div class="modal-field"><label>Estado del día</label>
        <select onchange="EDIT_DIA.tipo=this.value;mostrarModalEditarDia()">
          <option value="normal" ${e.tipo==="normal"?"selected":""}>Normal (trabajado)</option>
          <option value="ausencia" ${e.tipo==="ausencia"?"selected":""}>Ausencia</option>
          <option value="reemplazo" ${e.tipo==="reemplazo"?"selected":""}>Reemplazo</option>
          <option value="feriado_trabajado" ${e.tipo==="feriado_trabajado"?"selected":""}>Feriado trabajado</option>
          <option value="cambio_temporal" ${e.tipo==="cambio_temporal"?"selected":""}>Cambio de horario</option>
        </select></div>

      ${e.tipo==="reemplazo"?`<div class="modal-field"><label>Operario que cubrió</label>
        <select onchange="EDIT_DIA.reemplazoId=this.value"><option value="">— Elegí —</option>${opsOpts}</select></div>
        <div class="modal-field" style="margin-bottom:6px"><label style="display:flex;align-items:center;gap:8px;cursor:pointer">
          <input type="checkbox" ${e.horarioDistinto?"checked":""} onchange="EDIT_DIA.horarioDistinto=this.checked;mostrarModalEditarDia()" style="width:auto">
          Hizo otro horario</label></div>
        ${e.horarioDistinto?`<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
          <div class="modal-field"><label>Entrada real</label><input type="time" value="${e.entrada}" onchange="EDIT_DIA.entrada=this.value"></div>
          <div class="modal-field"><label>Salida real</label><input type="time" value="${e.salida}" onchange="EDIT_DIA.salida=this.value"></div>
        </div>`:""}`:""}

      ${e.tipo==="cambio_temporal"?`<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div class="modal-field"><label>Nueva entrada</label><input type="time" value="${e.entrada}" onchange="EDIT_DIA.entrada=this.value"></div>
        <div class="modal-field"><label>Nueva salida</label><input type="time" value="${e.salida}" onchange="EDIT_DIA.salida=this.value"></div>
      </div>`:""}

      <div class="modal-field"><label>Observación (opcional)</label>
        <input type="text" value="${e.obs}" onchange="EDIT_DIA.obs=this.value" placeholder="Detalle..."></div>

      <div class="modal-actions">
        <button class="btn" onclick="cerrarModal();EDIT_DIA=null">Cancelar</button>
        <button class="btn btn-primary" onclick="guardarEdicionDia()">Guardar</button>
      </div>
    </div>`;
  modal.style.display = "flex";
}

function guardarEdicionDia(){
  const e = EDIT_DIA;
  if(e.tipo==="reemplazo" && !e.reemplazoId){ alert("Elegí quién cubrió"); return; }

  // Si había un movimiento previo, lo quitamos (lo vamos a reemplazar o dejar en normal)
  if(e.movId){
    APP.movimientos = APP.movimientos.filter(m => m.id !== e.movId);
    driveDeleteMovimiento(e.movId);
  }

  // Si el nuevo estado es "normal", con haber borrado el movimiento alcanza
  if(e.tipo !== "normal"){
    let entrada = "", salida = "";
    if(e.tipo==="cambio_temporal"){ entrada=e.entrada; salida=e.salida; }
    else if(e.tipo==="reemplazo" && e.horarioDistinto){ entrada=e.entrada; salida=e.salida; }

    const mov = {
      id: nuevoId("M"),
      svcId: e.svcId, turnoId: e.turnoId, fecha: e.iso, tipo: e.tipo,
      reemplazoId: e.reemplazoId||"", entrada, salida, obs: e.obs||"",
      quien: APP.auth.supervisorId || APP.auth.perfil,
      quienNombre: APP.auth.usuario,
      timestamp: new Date().toISOString(),
    };
    APP.movimientos.push(mov);
    driveAddMovimiento(mov);
  }

  guardarLocal();
  cerrarModal();
  EDIT_DIA = null;
  render();
}

function renderMovimientos(){
  const pref = isoFecha(APP.mes.y, APP.mes.m, 1).slice(0,7);
  let movs = APP.movimientos.filter(m => (m.fecha||"").startsWith(pref));
  movs = movs.sort((a,b) => (b.fecha||"").localeCompare(a.fecha||"") || (b.timestamp||"").localeCompare(a.timestamp||""));

  const nombreSvc = id => { const s=APP.servicios.find(x=>x.id===id); return s?s.nombre:id; };
  const nombreTurno = (svcId,tId) => { const d=distDe(svcId); const t=(d.turnos||[]).find(x=>x.id===tId); return t?t.nombre:"—"; };

  const filas = movs.map(m => `<tr>
    <td style="padding:9px 12px;font-family:monospace;font-size:11px">${(m.fecha||"").split("-").reverse().join("/")}</td>
    <td style="padding:9px 12px;font-size:12px"><strong>${nombreSvc(m.svcId)}</strong><br><span style="font-size:10px;color:var(--text3)">${nombreTurno(m.svcId,m.turnoId)}</span></td>
    <td style="padding:9px 12px"><span style="font-size:11px">${TIPO_MOV_LABEL[m.tipo]||m.tipo}</span></td>
    <td style="padding:9px 12px;font-size:11px;color:var(--text2)">${m.quienNombre||m.quien||"—"}</td>
    <td style="padding:9px 12px;font-size:10px;color:var(--text3)">${m.timestamp?new Date(m.timestamp).toLocaleString("es-AR",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}):""}</td>
    <td style="padding:9px 12px;font-size:11px;color:var(--text2)">${m.obs||""}</td>
  </tr>`).join("");

  // Resumen por supervisor (reporte)
  const porSup = {};
  movs.forEach(m => { const k=m.quienNombre||m.quien||"—"; porSup[k]=(porSup[k]||0)+1; });
  const chips = Object.entries(porSup).map(([k,v])=>`<span style="display:inline-block;background:var(--primary-bg);color:var(--primary);border-radius:20px;padding:4px 12px;font-size:12px;margin:3px">${k}: ${v}</span>`).join("");

  const navMes = `<div style="display:flex;align-items:center;gap:10px">
    <button class="btn btn-sm" onclick="cambiarMes(-1)">‹</button>
    <span style="font-size:14px;font-weight:500;min-width:120px;text-align:center">${MESES[APP.mes.m]} ${APP.mes.y}</span>
    <button class="btn btn-sm" onclick="cambiarMes(1)">›</button>
  </div>`;

  return `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">${navMes}
      <span style="font-size:12px;color:var(--text3)">${movs.length} movimiento(s)</span></div>
    ${chips?`<div class="card" style="padding:14px 18px"><div style="font-size:11px;color:var(--text3);text-transform:uppercase;margin-bottom:8px">Cargas por persona</div>${chips}</div>`:""}
    <div class="card"><div class="card-header"><h3>Movimientos de ${MESES[APP.mes.m]} ${APP.mes.y}</h3></div>
    <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:var(--surface2)">
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Fecha</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Servicio</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Tipo</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Fichó</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Cuándo</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Obs</th>
      </tr></thead>
      <tbody>${filas || `<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--text3)">No hay movimientos este mes.</td></tr>`}</tbody>
    </table></div></div>`;
}
// ============================================================
// FACTURACIÓN — cruza planilla del mes con valores (hoja 2)
// Tipo A: subtotal + IVA 21% sobre subtotal
// Tipo B: IVA incluido en el valor hora
// Monto fijo: total fijo + IVA
// Feriados: horas dobles (ya vienen dobladas de la planilla)
// ============================================================
function calcFacturacion(svcId, y, m){
  const fac = facDe(svcId);
  const res = resumenPlanilla(svcId, y, m);
  const tipoContrato = fac.tipoContrato || "horas";
  const tipoFactura = fac.tipoFactura || "A";
  const vh = valorHoraDe(svcId);

  // hsSimples y hsFeriado son horas REALES. El doble de feriado va en el importe.
  const totalHs = res.hsSimples + res.hsFeriado;

  let subtotal, iva, total, vhMostrar;

  if(tipoContrato === "fijo"){
    const mf = montoFijoDe(svcId);
    subtotal = mf;
    iva = mf * 0.21;
    total = mf + iva;
    vhMostrar = 0;
  } else if(tipoFactura === "A"){
    // Tipo A: horas simples a vh, horas feriado a vh x2
    const vhR = Math.round(vh);
    subtotal = vhR * res.hsSimples + vhR * 2 * res.hsFeriado;
    iva = subtotal * 0.21;
    total = Math.round(subtotal + iva);
    subtotal = Math.round(subtotal);
    iva = Math.round(iva);
    vhMostrar = vhR;
  } else {
    // Tipo B: vh con IVA incluido. Horas simples a vhConIva, feriado x2
    const vhSinIva = Math.round(vh);
    const vhConIva = vhSinIva * 1.21;
    total = Math.round(vhConIva * res.hsSimples + vhConIva * 2 * res.hsFeriado);
    subtotal = Math.round(vhSinIva * res.hsSimples + vhSinIva * 2 * res.hsFeriado);
    iva = total - subtotal;
    vhMostrar = Math.round(vhConIva);
  }

  return {
    hsSimples: res.hsSimples, hsFeriado: res.hsFeriado, totalHs,
    ausencias: res.ausencias, vh: vhMostrar, subtotal, iva, total,
    tipoContrato, tipoFactura, esFijo: tipoContrato==="fijo",
  };
}

function fmtMoneda(n){ return "$" + Math.round(n).toLocaleString("es-AR"); }
// Muestra horas con media si aplica: 4 → "4", 4.5 → "4.5"
function fmtHoras(n){
  if(!n) return "0";
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

// Subtotal plano para Comercial: horas del mes por valor hora sin IVA, feriado x2.
// No aplica IVA nunca, sea A o B — es lo facturado de trabajo puro.
function subtotalPlano(svcId, y, m){
  const fac = facDe(svcId);
  if((fac.tipoContrato||"horas") === "fijo") return montoFijoDe(svcId);
  const res = resumenPlanilla(svcId, y, m);
  const vh = valorHoraDe(svcId);
  return vh * res.hsSimples + vh * 2 * res.hsFeriado;
}

// Filtro de período activo en prefacturación: "todos" | "30" | "15"
let PREFAC_PERIODO = "todos";
function setPrefacPeriodo(p){ PREFAC_PERIODO = p; render(); }

function renderPrefac(){
  const todos = APP.servicios.filter(s => activoEnMes(s, APP.mes.y, APP.mes.m))
    .sort((a,b)=>a.nombre.localeCompare(b.nombre,"es"));

  // Conteos y totales por período (sobre TODOS los activos, para el resumen)
  const resumen = { "30":{n:0,total:0}, "15":{n:0,total:0} };
  todos.forEach(s => {
    const p = periodoDe(s.id);
    const f = calcFacturacion(s.id, APP.mes.y, APP.mes.m);
    resumen[p].n++; resumen[p].total += f.total;
  });

  // Servicios mostrados según el filtro
  const svcs = (PREFAC_PERIODO === "todos") ? todos : todos.filter(s => periodoDe(s.id) === PREFAC_PERIODO);

  const navMes = `<div style="display:flex;align-items:center;gap:10px">
    <button class="btn btn-sm" onclick="cambiarMes(-1)">‹</button>
    <span style="font-size:14px;font-weight:500;min-width:120px;text-align:center">${MESES[APP.mes.m]} ${APP.mes.y}</span>
    <button class="btn btn-sm" onclick="cambiarMes(1)">›</button>
  </div>`;

  const rows = svcs.map(s => ({ svc:s, f: calcFacturacion(s.id, APP.mes.y, APP.mes.m), per: periodoDe(s.id) }));
  const totalGeneral = rows.reduce((a,r) => a + r.f.total, 0);
  const totalHs = rows.reduce((a,r) => a + r.f.totalHs, 0);
  const totalSimples = rows.reduce((a,r) => a + r.f.hsSimples, 0);
  const totalFeriado = rows.reduce((a,r) => a + r.f.hsFeriado, 0);

  // Segmentos del filtro (con conteo de cada período)
  const seg = (val, txt) => `<button class="btn btn-sm ${PREFAC_PERIODO===val?"btn-primary":""}" onclick="setPrefacPeriodo('${val}')">${txt}</button>`;
  const filtro = `<div style="display:flex;gap:6px;align-items:center">
      ${seg("todos", `Todos (${todos.length})`)}
      ${seg("30", `Día 30 (${resumen["30"].n})`)}
      ${seg("15", `Día 15 (${resumen["15"].n})`)}
    </div>`;

  // Chips resumen por período (siempre visibles, para ver la división)
  const chip = (p) => `<div style="text-align:right;padding:6px 12px;border:1px solid var(--border);border-radius:var(--radius);background:${PREFAC_PERIODO===p?"var(--primary-bg)":"var(--surface2)"}">
      <div style="font-size:10px;color:var(--text3);text-transform:uppercase">${PERIODO_LABEL[p]} · ${resumen[p].n} serv.</div>
      <div style="font-size:15px;font-weight:600;color:var(--primary)">${fmtMoneda(resumen[p].total)}</div></div>`;

  const filas = rows.map(({svc,f,per}) => `<tr>
    <td style="padding:9px 12px"><strong>${svc.nombre}</strong><br>
      <span style="font-size:10px;color:var(--text3)">${f.esFijo?"Monto fijo":"Tipo "+f.tipoFactura}${svc.cuit?" · "+svc.cuit:""}</span></td>
    <td style="padding:9px 12px;text-align:center"><span style="font-size:11px;padding:2px 8px;border-radius:20px;background:${per==="15"?"var(--purple-bg)":"var(--gray-bg)"};color:${per==="15"?"var(--purple-txt)":"var(--gray-txt)"}">${PERIODO_LABEL[per]}</span></td>
    <td style="padding:9px 12px;text-align:right;font-family:monospace;font-size:12px">${f.esFijo?"—":fmtHoras(f.hsSimples)}</td>
    <td style="padding:9px 12px;text-align:right;font-family:monospace;font-size:12px">${f.esFijo?"—":fmtHoras(f.hsFeriado)}</td>
    <td style="padding:9px 12px;text-align:right;font-family:monospace;font-size:12px">${f.esFijo?fmtMoneda(montoFijoDe(svc.id)):fmtMoneda(f.vh)}</td>
    <td style="padding:9px 12px;text-align:right;font-family:monospace;font-size:12px">${fmtMoneda(f.subtotal)}</td>
    <td style="padding:9px 12px;text-align:right;font-family:monospace;font-size:12px;color:var(--text2)">${fmtMoneda(f.iva)}</td>
    <td style="padding:9px 12px;text-align:right;font-family:monospace;font-size:13px;font-weight:600">${fmtMoneda(f.total)}</td>
    <td style="padding:9px 12px;text-align:center"><button class="btn btn-sm" onclick="descargarPlanillaServicio('${svc.id}')" title="Descargar planilla">⬇️</button></td>
  </tr>`).join("");

  const etiquetaFiltro = PREFAC_PERIODO==="todos" ? "todos los períodos" : `período ${PERIODO_LABEL[PREFAC_PERIODO]}`;

  return `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:10px">${navMes}
      <div style="display:flex;gap:10px;align-items:center">${chip("30")}${chip("15")}</div>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:10px">
      ${filtro}
      <div style="display:flex;gap:20px;align-items:center">
        <div style="text-align:right"><div style="font-size:10px;color:var(--text3);text-transform:uppercase">Hs totales</div>
          <div style="font-size:16px;font-weight:600">${fmtHoras(totalHs)}</div></div>
        <div style="text-align:right;padding-left:16px;border-left:1px solid var(--border)"><div style="font-size:10px;color:var(--text3);text-transform:uppercase">Total (${etiquetaFiltro})</div>
          <div style="font-size:20px;font-weight:600;color:var(--primary)">${fmtMoneda(totalGeneral)}</div></div>
      </div>
    </div>
    <div class="card"><div class="card-header"><h3>Prefacturación — ${MESES[APP.mes.m]} ${APP.mes.y} · ${etiquetaFiltro}</h3>
      <div style="display:flex;align-items:center;gap:10px">
        <span style="font-size:11px;color:var(--text3)">${svcs.length} servicio(s) · ${fmtHoras(totalHs)} hs efectivas</span>
        <button class="btn btn-sm btn-primary" onclick="descargarFacturacionMes()">⬇️ Descargar ${PREFAC_PERIODO==="todos"?"facturación del mes":"período "+PERIODO_LABEL[PREFAC_PERIODO]}</button>
      </div></div>
    <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:var(--surface2)">
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Servicio</th>
        <th style="text-align:center;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Período</th>
        <th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Hs simples</th>
        <th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Hs feriado</th>
        <th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Valor hora</th>
        <th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Subtotal</th>
        <th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">IVA</th>
        <th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Total</th>
        <th style="padding:8px 12px"></th>
      </tr></thead>
      <tbody>${filas || `<tr><td colspan="9" style="text-align:center;padding:32px;color:var(--text3)">No hay servicios en este período.</td></tr>`}</tbody>
      <tfoot><tr style="background:var(--surface2);border-top:1px solid var(--border)">
        <td style="padding:10px 12px;font-weight:600">TOTAL</td>
        <td colspan="6"></td>
        <td style="padding:10px 12px;text-align:right;font-family:monospace;font-weight:600;font-size:14px">${fmtMoneda(totalGeneral)}</td>
        <td></td>
      </tr></tfoot>
    </table></div></div>
    <div class="hint-box" style="background:var(--blue-bg);border:0.5px solid rgba(24,119,242,0.2);border-radius:var(--radius);padding:10px 12px;font-size:11px;color:var(--text2)">
      ℹ️ <strong>Período Día 30:</strong> cierre a fin de mes (la mayoría). <strong>Día 15:</strong> se factura el mes completo igual. · <strong>Tipo A:</strong> subtotal + 21% IVA · <strong>Tipo B:</strong> IVA incluido · Feriados trabajados cuentan doble.
    </div>`;
}

// ============================================================
// RECLAMOS DE FACTURACIÓN
// ============================================================
const ESTADO_RECLAMO = {
  abierto:   { txt:"Abierto",   bg:"var(--amber-bg)", fg:"var(--amber-txt)" },
  en_proceso:{ txt:"En proceso",bg:"var(--blue-bg)",  fg:"var(--blue-txt)" },
  resuelto:  { txt:"Resuelto",  bg:"var(--green-bg)", fg:"var(--green-txt)" },
};

function renderReclamos(){
  const reclamos = (APP.reclamos||[]).slice().sort((a,b)=>(b.fecha||"").localeCompare(a.fecha||""));
  const nombreSvc = id => { const s=APP.servicios.find(x=>x.id===id); return s?s.nombre:"—"; };

  const filas = reclamos.map(r => {
    const e = ESTADO_RECLAMO[r.estado] || ESTADO_RECLAMO.abierto;
    return `<tr>
      <td style="padding:9px 12px;font-family:monospace;font-size:11px">${(r.fecha||"").split("-").reverse().join("/")}</td>
      <td style="padding:9px 12px;font-size:12px"><strong>${nombreSvc(r.svcId)}</strong></td>
      <td style="padding:9px 12px;font-size:12px">${r.motivo||""}</td>
      <td style="padding:9px 12px;font-size:11px;color:var(--text2);max-width:280px">${r.detalle||""}</td>
      <td style="padding:9px 12px"><span style="background:${e.bg};color:${e.fg};font-size:11px;padding:2px 8px;border-radius:20px">${e.txt}</span></td>
      <td style="padding:9px 12px;white-space:nowrap">
        <button class="btn btn-sm" onclick="editarReclamo('${r.id}')">Editar</button>
        <button class="btn btn-sm" onclick="eliminarReclamo('${r.id}')" style="color:var(--red-txt)">Borrar</button>
      </td>
    </tr>`;
  }).join("");

  const abiertos = reclamos.filter(r => r.estado !== "resuelto").length;

  return `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
      <div style="font-size:12px;color:var(--text2)">${reclamos.length} reclamo(s) · ${abiertos} sin resolver</div>
      <button class="btn btn-primary" onclick="nuevoReclamo()">+ Nuevo reclamo</button>
    </div>
    <div class="card"><div class="card-header"><h3>Reclamos de facturación</h3></div>
    <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:var(--surface2)">
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Fecha</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Servicio</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Motivo</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Detalle</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Estado</th>
        <th style="padding:8px 12px"></th>
      </tr></thead>
      <tbody>${filas || `<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--text3)">No hay reclamos cargados.</td></tr>`}</tbody>
    </table></div></div>`;
}

function nuevoReclamo(){ abrirModalReclamo(null); }
function editarReclamo(id){ abrirModalReclamo(id); }

function abrirModalReclamo(id){
  const r = id ? APP.reclamos.find(x => x.id === id) : null;
  const svcsOpts = APP.servicios.filter(s=>s.estado==="activo")
    .sort((a,b)=>a.nombre.localeCompare(b.nombre,"es"))
    .map(s=>`<option value="${s.id}" ${r&&r.svcId===s.id?"selected":""}>${s.nombre}</option>`).join("");

  const modal = document.getElementById("modal");
  modal.innerHTML = `
    <div class="modal-backdrop" onclick="cerrarModal()"></div>
    <div class="modal-box">
      <div class="modal-title">${r?"Editar":"Nuevo"} reclamo</div>
      <div class="modal-field"><label>Servicio</label>
        <select id="rec-svc"><option value="">— Elegí —</option>${svcsOpts}</select></div>
      <div class="modal-field"><label>Fecha</label>
        <input id="rec-fecha" type="date" value="${r?r.fecha:hoyISO()}"></div>
      <div class="modal-field"><label>Motivo</label>
        <input id="rec-motivo" type="text" value="${r?(r.motivo||''):''}" placeholder="Ej: Exceso de horas facturadas"></div>
      <div class="modal-field"><label>Detalle</label>
        <textarea id="rec-detalle" rows="3" style="width:100%;padding:9px 12px;border:1px solid var(--border2);border-radius:var(--radius);font-size:13px;font-family:inherit;resize:vertical" placeholder="Descripción del reclamo...">${r?(r.detalle||''):''}</textarea></div>
      <div class="modal-field"><label>Estado</label>
        <select id="rec-estado">
          <option value="abierto" ${r&&r.estado==="abierto"?"selected":""}>Abierto</option>
          <option value="en_proceso" ${r&&r.estado==="en_proceso"?"selected":""}>En proceso</option>
          <option value="resuelto" ${r&&r.estado==="resuelto"?"selected":""}>Resuelto</option>
        </select></div>
      <div class="modal-actions">
        <button class="btn" onclick="cerrarModal()">Cancelar</button>
        <button class="btn btn-primary" onclick="guardarReclamo('${id||''}')">${r?"Guardar":"Crear"}</button>
      </div>
    </div>`;
  modal.style.display = "flex";
}

function guardarReclamo(id){
  const svcId  = document.getElementById("rec-svc").value;
  const fecha  = document.getElementById("rec-fecha").value;
  const motivo = document.getElementById("rec-motivo").value.trim();
  const detalle= document.getElementById("rec-detalle").value.trim();
  const estado = document.getElementById("rec-estado").value;
  if(!svcId){ alert("Elegí el servicio"); return; }
  if(!motivo){ alert("Ingresá el motivo"); return; }

  let recId = id;
  if(id){
    APP.reclamos = APP.reclamos.map(r => r.id===id ? {...r, svcId, fecha, motivo, detalle, estado} : r);
  } else {
    recId = nuevoId("R");
    APP.reclamos.push({
      id: recId, svcId, fecha, motivo, detalle, estado,
      quien: APP.auth.usuario, timestamp: new Date().toISOString(),
    });
  }
  guardarLocal();
  driveSaveReclamo(recId);
  cerrarModal();
  render();
}

function eliminarReclamo(id){
  const r = APP.reclamos.find(x => x.id === id);
  if(!r) return;
  if(!confirm("¿Borrar este reclamo?")) return;
  APP.reclamos = APP.reclamos.filter(x => x.id !== id);
  guardarLocal();
  driveDeleteReclamo(id);
  render();
}

// ============================================================
// COMERCIAL — vista de todos los servicios con datos de contacto
// ============================================================
// Calcula las horas semanales de un servicio sumando todos sus turnos
function horasSemanales(svcId){
  const dist = distDe(svcId);
  let total = 0;
  (dist.turnos||[]).forEach(t => {
    (t.dias||[]).forEach(dw => {
      const hd = horarioDia(t, dw);
      total += hsEntreHorarios(hd.entrada, hd.salida);
    });
  });
  return total;
}

let COMERCIAL_VISTA = "lista"; // "lista" | "admin"

// Clave normalizada de administrador: minúsculas, sin espacios de más
function claveAdmin(s){
  const c = (s.contacto||"").trim().toLowerCase().replace(/\s+/g," ");
  return c || "(sin administración)";
}

function renderComercial(){
  const svcs = APP.servicios.filter(s => s.estado==="activo")
    .sort((a,b)=>a.nombre.localeCompare(b.nombre,"es"));
  const verVal = tienePermiso("verValores");

  const toggle = `<div style="display:flex;gap:0;border:1px solid var(--border2);border-radius:var(--radius);overflow:hidden">
    <button onclick="COMERCIAL_VISTA='lista';render()" style="padding:6px 14px;font-size:12px;border:none;cursor:pointer;background:${COMERCIAL_VISTA==='lista'?'var(--primary)':'var(--surface)'};color:${COMERCIAL_VISTA==='lista'?'#fff':'var(--text2)'}">Lista</button>
    <button onclick="COMERCIAL_VISTA='admin';render()" style="padding:6px 14px;font-size:12px;border:none;cursor:pointer;background:${COMERCIAL_VISTA==='admin'?'var(--primary)':'var(--surface)'};color:${COMERCIAL_VISTA==='admin'?'#fff':'var(--text2)'}">Por administración</button>
  </div>`;

  const cab = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
      <div style="display:flex;align-items:center;gap:14px">
        <div style="font-size:12px;color:var(--text2)">${svcs.length} consorcio(s) activo(s)</div>
        ${toggle}
      </div>
      <div style="display:flex;align-items:center;gap:10px">
        ${verVal?`<div style="display:flex;align-items:center;gap:6px">
          <button class="btn btn-sm" onclick="cambiarMes(-1)">‹</button>
          <span style="font-size:12px;min-width:110px;text-align:center;color:var(--text2)">Subtotal a ${MESES[APP.mes.m]} ${APP.mes.y}</span>
          <button class="btn btn-sm" onclick="cambiarMes(1)">›</button>
        </div>`:""}
        <button class="btn" onclick="descargarComercial()">⬇️ Descargar Excel</button>
      </div>
    </div>`;

  const thVal = verVal?`<th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Valor hora</th>`:"";
  const tdVal = (s) => { if(!verVal) return ""; const fac=facDe(s.id); return `<td style="padding:9px 12px;font-family:monospace;font-size:11px;text-align:right">${fac.tipoContrato==="fijo"?"Fijo: "+fmtMoneda(montoFijoDe(s.id)):fmtMoneda(valorHoraDe(s.id))}</td>`; };

  // Mes anterior al que se está viendo
  let mAnt = APP.mes.m - 1, yAnt = APP.mes.y;
  if(mAnt < 0){ mAnt = 11; yAnt--; }
  const thFact = verVal?`<th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Subtotal ${MESES[mAnt].slice(0,3)}</th>`:"";
  const tdFact = (svcId) => {
    if(!verVal) return "";
    const sub = subtotalPlano(svcId, yAnt, mAnt);
    return `<td style="padding:9px 12px;font-family:monospace;font-size:11px;text-align:right">${sub>0?fmtMoneda(sub):"—"}</td>`;
  };

  const filaSvc = (s) => {
    const fac = facDe(s.id);
    const hsSem = horasSemanales(s.id);
    return `<tr>
      <td style="padding:9px 12px;font-size:12px"><strong>${s.nombre}</strong></td>
      <td style="padding:9px 12px;font-family:monospace;font-size:11px">${s.cuit||"—"}</td>
      <td style="padding:9px 12px;font-size:11px;color:var(--text2)">${s.mail||"—"}</td>
      <td style="padding:9px 12px;font-size:11px">${s.telefono||"—"}</td>
      <td style="padding:9px 12px;font-size:11px">${s.contacto||"—"}</td>
      <td style="padding:9px 12px;font-size:11px">${s.materiales==="con"?'<span style="background:var(--green-bg);color:var(--green-txt);padding:2px 8px;border-radius:20px;font-size:10px">Con</span>':'<span style="color:var(--text3)">Sin</span>'}</td>
      <td style="padding:9px 12px;font-family:monospace;font-size:11px;text-align:right">${fmtHoras(hsSem)}</td>
      ${tdVal(s)}
      ${tdFact(s.id)}
    </tr>`;
  };

  const thead = `<thead><tr style="background:var(--surface2)">
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Consorcio</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">CUIT</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Mail</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Teléfono</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Administración</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Materiales</th>
        <th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Hs sem.</th>
        ${thVal}
        ${thFact}
      </tr></thead>`;

  // --- VISTA LISTA (plana) ---
  if(COMERCIAL_VISTA === "lista"){
    const filas = svcs.map(filaSvc).join("");
    return `${cab}
      <div class="card"><div class="card-header"><h3>Cartera comercial</h3></div>
      <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
        ${thead}
        <tbody>${filas || `<tr><td colspan="7" style="text-align:center;padding:32px;color:var(--text3)">No hay consorcios cargados.</td></tr>`}</tbody>
      </table></div></div>`;
  }

  // --- VISTA POR ADMINISTRACIÓN (agrupada) ---
  const grupos = {};
  svcs.forEach(s => {
    const k = claveAdmin(s);
    if(!grupos[k]) grupos[k] = { nombre: (s.contacto||"").trim()||"(Sin administración)", svcs:[], hs:0 };
    grupos[k].svcs.push(s);
    grupos[k].hs += horasSemanales(s.id);
  });
  // Ordenar grupos por nombre, dejando "(Sin administración)" al final
  const ordenados = Object.values(grupos).sort((a,b)=>{
    if(a.nombre.startsWith("(Sin")) return 1;
    if(b.nombre.startsWith("(Sin")) return -1;
    return a.nombre.localeCompare(b.nombre,"es");
  });

  const bloques = ordenados.map(g => {
    const filas = g.svcs.map(filaSvc).join("");
    return `<div class="card">
      <div class="card-header" style="background:var(--surface2)">
        <h3>${g.nombre}</h3>
        <span style="font-size:11px;color:var(--text2)">${g.svcs.length} consorcio(s) · ${fmtHoras(g.hs)} hs/sem</span>
      </div>
      <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
        ${thead}
        <tbody>${filas}</tbody>
      </table></div>
    </div>`;
  }).join("");

  return `${cab}
    <div style="font-size:11px;color:var(--text3);margin-bottom:10px">${ordenados.length} administración(es)</div>
    ${bloques || `<div class="card"><div class="placeholder"><h3>Sin datos</h3><p>No hay consorcios cargados.</p></div></div>`}`;
}

function descargarComercial(){
  const svcs = APP.servicios.filter(s => s.estado==="activo")
    .sort((a,b)=>a.nombre.localeCompare(b.nombre,"es"));
  const verVal = tienePermiso("verValores");
  let mAnt = APP.mes.m - 1, yAnt = APP.mes.y;
  if(mAnt < 0){ mAnt = 11; yAnt--; }
  let lineas = [];
  lineas.push("Cartera comercial;"+new Date().toLocaleDateString("es-AR"));
  lineas.push("");
  const header = "Consorcio;CUIT;Mail;Teléfono;Administración;Materiales;Horas semanales" + (verVal?`;Valor hora;Subtotal ${MESES[mAnt]}`:"");
  const filaDe = (s) => {
    const fac = facDe(s.id);
    const hsSem = horasSemanales(s.id);
    const vh = verVal ? (fac.tipoContrato==="fijo" ? "Fijo "+Math.round(montoFijoDe(s.id)) : Math.round(valorHoraDe(s.id))) : "";
    const sub = verVal ? Math.round(subtotalPlano(s.id, yAnt, mAnt)) : "";
    return [s.nombre, s.cuit||"", s.mail||"", s.telefono||"", s.contacto||"", s.materiales==="con"?"Con":"Sin", fmtHoras(hsSem)].concat(verVal?[vh, sub]:[]).join(";");
  };

  if(COMERCIAL_VISTA === "admin"){
    // Agrupado por administración
    const grupos = {};
    svcs.forEach(s => {
      const k = claveAdmin(s);
      if(!grupos[k]) grupos[k] = { nombre:(s.contacto||"").trim()||"(Sin administración)", svcs:[], hs:0 };
      grupos[k].svcs.push(s); grupos[k].hs += horasSemanales(s.id);
    });
    const ordenados = Object.values(grupos).sort((a,b)=>{
      if(a.nombre.startsWith("(Sin")) return 1;
      if(b.nombre.startsWith("(Sin")) return -1;
      return a.nombre.localeCompare(b.nombre,"es");
    });
    ordenados.forEach(g => {
      lineas.push(`ADMINISTRACIÓN: ${g.nombre};;;;;${fmtHoras(g.hs)} hs/sem`);
      lineas.push(header);
      g.svcs.forEach(s => lineas.push(filaDe(s)));
      lineas.push("");
    });
  } else {
    lineas.push(header);
    svcs.forEach(s => lineas.push(filaDe(s)));
  }
  descargarCSV(lineas, `Cartera_comercial_${new Date().toISOString().slice(0,10)}.csv`);
}

// ============================================================
// BAJAS — servicios inactivos, con carga histórica y reactivación
// ============================================================
function renderBajas(){
  const bajas = APP.servicios.filter(s => s.estado==="inactivo")
    .sort((a,b)=>(b.fechaBaja||"").localeCompare(a.fechaBaja||""));

  const filas = bajas.map(s => `<tr>
    <td style="padding:9px 12px;font-family:monospace;font-size:11px;color:var(--text3)">${s.id}</td>
    <td style="padding:9px 12px;font-size:12px"><strong>${s.nombre}</strong></td>
    <td style="padding:9px 12px;font-family:monospace;font-size:11px">${s.fechaBaja?s.fechaBaja.split("-").reverse().join("/"):"—"}</td>
    <td style="padding:9px 12px;font-size:11px;color:var(--text2)">${s.motivoBaja||"—"}</td>
    <td style="padding:9px 12px;white-space:nowrap">
      <button class="btn btn-sm" onclick="editarServicio('${s.id}')">Ver datos</button>
      <button class="btn btn-sm" onclick="editarBaja('${s.id}')">Editar baja</button>
      <button class="btn btn-sm" onclick="reactivarServicio('${s.id}')" style="color:var(--green-txt)">Reactivar</button>
    </td>
  </tr>`).join("");

  return `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
      <div style="font-size:12px;color:var(--text2)">${bajas.length} servicio(s) de baja</div>
      <button class="btn btn-primary" onclick="cargarBajaHistorica()">+ Cargar baja histórica</button>
    </div>
    <div class="card"><div class="card-header"><h3>Servicios de baja</h3></div>
    <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:var(--surface2)">
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">ID</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Servicio</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Fecha baja</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Motivo</th>
        <th style="padding:8px 12px"></th>
      </tr></thead>
      <tbody>${filas || `<tr><td colspan="5" style="text-align:center;padding:32px;color:var(--text3)">No hay servicios de baja.</td></tr>`}</tbody>
    </table></div></div>`;
}

// Cargar una baja histórica: crea un servicio nuevo directo en estado inactivo
function cargarBajaHistorica(){
  const modal = document.getElementById("modal");
  modal.innerHTML = `
    <div class="modal-backdrop" onclick="cerrarModal()"></div>
    <div class="modal-box">
      <div class="modal-title">Cargar baja histórica</div>
      <div style="font-size:12px;color:var(--text2);margin-bottom:14px">Se crea el servicio directamente como baja, con su ID. Después podés completar el resto de los datos editándolo, y si se recontrata lo reactivás.</div>
      <div class="modal-field"><label>Nombre del servicio *</label>
        <input id="baja-nombre" type="text" placeholder="Ej: Consorcio Rivadavia 4500"></div>
      <div class="modal-field"><label>Fecha de baja</label>
        <input id="baja-fecha" type="date" value="${hoyISO()}"></div>
      <div class="modal-field"><label>Motivo</label>
        <input id="baja-motivo" type="text" placeholder="Ej: Cambió de proveedor"></div>
      <div class="modal-actions">
        <button class="btn" onclick="cerrarModal()">Cancelar</button>
        <button class="btn btn-primary" onclick="guardarBajaHistorica()">Crear baja</button>
      </div>
    </div>`;
  modal.style.display = "flex";
}

function guardarBajaHistorica(){
  const nombre = document.getElementById("baja-nombre").value.trim();
  const fecha  = document.getElementById("baja-fecha").value;
  const motivo = document.getElementById("baja-motivo").value.trim();
  if(!nombre){ alert("Ingresá el nombre del servicio"); return; }

  const svcId = nuevoId("S");
  APP.servicios.push({
    id: svcId, nombre, tipo:"Consorcio", cuit:"", mail:"", telefono:"", contacto:"",
    razonSocial:"", supervisorId:"", fechaInicio:"",
    estado:"inactivo", fechaBaja:fecha, motivoBaja:motivo,
  });
  // Facturación y distribución vacías por ahora
  APP.facturacion.push({ svcId, valorHora:0, tipoFactura:"A", tipoContrato:"horas", montoFijo:0 });
  APP.distribucion.push({ svcId, turnos:[] });

  guardarLocal();
  driveSaveServicio(svcId);
  cerrarModal();
  render();
}

// Editar solo la baja (fecha y motivo) — usado por RRHH y Comercial
function editarBaja(id){
  const s = APP.servicios.find(x => x.id === id);
  if(!s) return;
  const puedeReactivar = tienePermiso("darBaja");
  const modal = document.getElementById("modal");
  modal.innerHTML = `
    <div class="modal-backdrop" onclick="cerrarModal()"></div>
    <div class="modal-box">
      <div class="modal-title">Editar baja — ${s.nombre}</div>
      <div class="modal-field"><label>Fecha de baja</label>
        <input id="baja-fecha" type="date" value="${s.fechaBaja||''}" ${puedeReactivar?'':'disabled'}></div>
      <div class="modal-field"><label>Motivo</label>
        <input id="baja-motivo" type="text" value="${s.motivoBaja||''}" placeholder="Motivo de la baja"></div>
      <div class="modal-actions">
        <button class="btn" onclick="cerrarModal()">Cancelar</button>
        <button class="btn btn-primary" onclick="guardarEdicionBaja('${id}')">Guardar</button>
      </div>
    </div>`;
  modal.style.display = "flex";
}

function guardarEdicionBaja(id){
  const fecha  = document.getElementById("baja-fecha").value;
  const motivo = document.getElementById("baja-motivo").value.trim();
  APP.servicios = APP.servicios.map(s => s.id===id
    ? {...s, fechaBaja: tienePermiso("darBaja")?fecha:s.fechaBaja, motivoBaja:motivo} : s);
  guardarLocal();
  driveSaveServicio(id);
  cerrarModal();
  render();
}

function reactivarServicio(id){
  const s = APP.servicios.find(x => x.id === id);
  if(!s) return;
  if(!confirm(`¿Reactivar "${s.nombre}"? Vuelve a estado activo.`)) return;
  APP.servicios = APP.servicios.map(x => x.id===id
    ? {...x, estado:"activo", fechaBaja:"", motivoBaja:""} : x);
  guardarLocal();
  driveSaveServicio(id);
  render();
}

// Vista de bajas para Comercial: ve todo, solo edita el motivo
function renderComercialBajas(){
  const bajas = APP.servicios.filter(s => s.estado==="inactivo")
    .sort((a,b)=>(b.fechaBaja||"").localeCompare(a.fechaBaja||""));
  const filas = bajas.map(s => `<tr>
    <td style="padding:9px 12px;font-size:12px"><strong>${s.nombre}</strong></td>
    <td style="padding:9px 12px;font-family:monospace;font-size:11px">${s.cuit||"—"}</td>
    <td style="padding:9px 12px;font-size:11px">${s.contacto||"—"}</td>
    <td style="padding:9px 12px;font-family:monospace;font-size:11px">${s.fechaBaja?s.fechaBaja.split("-").reverse().join("/"):"—"}</td>
    <td style="padding:9px 12px;font-size:11px;color:var(--text2)">${s.motivoBaja||"—"}</td>
    <td style="padding:9px 12px"><button class="btn btn-sm" onclick="editarBaja('${s.id}')">Editar motivo</button></td>
  </tr>`).join("");

  return `<div style="font-size:12px;color:var(--text2);margin-bottom:14px">${bajas.length} servicio(s) de baja</div>
    <div class="card"><div class="card-header"><h3>Bajas</h3></div>
    <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:var(--surface2)">
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Consorcio</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">CUIT</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Administración</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Fecha baja</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Motivo</th>
        <th style="padding:8px 12px"></th>
      </tr></thead>
      <tbody>${filas || `<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--text3)">No hay servicios de baja.</td></tr>`}</tbody>
    </table></div></div>`;
}

// ============================================================
// COBRANZAS — facturas de Xubio + cobros
// ============================================================
// Calcula el tiempo vencido desde la fecha de vencimiento hasta hoy
function tiempoVencido(fechaVto){
  if(!fechaVto) return { dias:0, texto:"—", vencido:false };
  const vto = new Date(fechaVto + "T00:00:00");
  if(isNaN(vto.getTime())) return { dias:0, texto:"—", vencido:false };
  const hoy = new Date(); hoy.setHours(0,0,0,0);
  const dias = Math.floor((hoy - vto) / (1000*60*60*24));
  if(dias < 0) return { dias, texto:`faltan ${-dias}d`, vencido:false };
  if(dias === 0) return { dias, texto:"vence hoy", vencido:false };
  if(dias < 30) return { dias, texto:`${dias} días`, vencido:true };
  const meses = Math.floor(dias/30);
  return { dias, texto:`${meses} ${meses===1?"mes":"meses"}`, vencido:true };
}

// Normaliza una fecha que puede venir como Date, número de Excel o string
function fechaExcel(v){
  if(!v) return "";
  if(v instanceof Date) return isoFecha(v.getFullYear(), v.getMonth(), v.getDate());
  if(typeof v === "number"){
    // Excel: días desde 1899-12-30
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    return isoFecha(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }
  const s = String(v).trim();
  // Si ya es YYYY-MM-DD limpio, devolverlo tal cual
  if(/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  // Si viene con T (fecha ISO con hora), tomar solo la parte de fecha en UTC
  if(s.includes("T")){
    const d = new Date(s);
    if(!isNaN(d.getTime())) return isoFecha(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    // fallback: cortar antes de la T
    return s.split("T")[0];
  }
  return s.slice(0,10);
}

// Normaliza una factura de cobranza traída de Drive (fechas y números)
function normalizarCobranza(c){
  return {
    ...c,
    fechaEmision: fechaExcel(c.fechaEmision),
    fechaVto: fechaExcel(c.fechaVto),
    importe: Number(c.importe)||0,
    importe2: Number(c.importe2)||0,
    montoCobrado: Number(c.montoCobrado)||0,
    cobrado: c.cobrado === true || c.cobrado === "TRUE" || c.cobrado === "true",
    estadoCruce: c.estadoCruce || "pendiente",
    oculta: c.oculta === true || c.oculta === "TRUE" || c.oculta === "true",
    prioridad: c.prioridad === true || c.prioridad === "TRUE" || c.prioridad === "true",
  };
}

// ============================================================
// MATCH cliente de Xubio ↔ servicio (por razón social)
// Tolerante en espacios y mayúsculas, exacto en letras y números
// ============================================================
function normalizarRazon(txt){
  return String(txt||"").trim().toLowerCase().replace(/\s+/g, " ");
}

// Devuelve el servicio (activo o baja) cuya razón social coincide, o null
function servicioPorRazon(razon){
  const key = normalizarRazon(razon);
  if(!key) return null;
  return APP.servicios.find(s => normalizarRazon(s.razonSocial) === key) || null;
}

// Para una factura, resuelve su administrador cruzando por razón social
function adminDeFactura(c){
  // Si ya tiene administración asignada a mano, respetarla
  if(c.administracion && c.administracion.trim()) return c.administracion.trim();
  const svc = servicioPorRazon(c.cliente);
  if(svc && svc.contacto && svc.contacto.trim()) return svc.contacto.trim();
  return "";
}

// Mail de una factura, sacado del servicio que matchea por razón social
function mailDeFactura(c){
  const svc = servicioPorRazon(c.cliente);
  if(svc && svc.mail && svc.mail.trim()) return svc.mail.trim();
  return "";
}

// Número de factura corto para mostrar: LETRA (A/B) + últimos 5 números.
// Ej: "Factura de Venta N° A-00010-00001173" → "A-01173".
// El id completo NO se toca (es la llave del match).
function numeroCorto(id){
  const s = String(id||"").trim();
  // Letra de comprobante (A, B, C, E, M...) — la que está antes del primer guión con números
  const mLetra = s.match(/\b([A-Z])\s*-\s*\d/i);
  const letra = mLetra ? mLetra[1].toUpperCase() : "";
  // Último bloque largo de dígitos (la numeración de la factura)
  const bloques = s.match(/\d{3,}/g);
  if(bloques && bloques.length){
    const ult = bloques[bloques.length - 1];
    const cinco = ult.slice(-5);
    return letra ? `${letra}-${cinco}` : cinco;
  }
  return s;
}

let COBRANZA_ORDEN = "vencimiento"; // vencimiento | alfabetico | monto | admin
let COBRANZA_BUSQUEDA = ""; // filtro por razón social/cliente

// Admin efectivo de una factura (manual o auto), para ordenar/agrupar
function adminEfectivo(c){
  if(c.administracion && c.administracion.trim()) return c.administracion.trim();
  if(c._adminAuto && c._adminAuto.trim()) return c._adminAuto.trim();
  return "Sin administración";
}

function renderCobranzas(){
  // Aplicar match automático por razón social a las facturas sin administración
  APP.cobranzas.forEach(c => {
    if(!c.administracion || !c.administracion.trim()){
      const admin = adminDeFactura(c);
      if(admin) c._adminAuto = admin;  // provisorio en memoria, no se guarda como manual
      else c._adminAuto = "";
    }
  });

  // Ordenar según lo elegido, con prioridad SIEMPRE arriba
  const ordenar = (arr) => {
    const a = arr.slice();
    const cmp = (x,y) => {
      if(COBRANZA_ORDEN === "alfabetico") return (x.cliente||"").localeCompare(y.cliente||"","es");
      if(COBRANZA_ORDEN === "monto") return (Number(y.importe)||0)-(Number(x.importe)||0);
      return (x.fechaVto||"").localeCompare(y.fechaVto||""); // vencimiento (default)
    };
    a.sort((x,y) => {
      // Prioridad manda por encima de todo
      if(!!x.prioridad !== !!y.prioridad) return x.prioridad ? -1 : 1;
      return cmp(x,y);
    });
    return a;
  };

  const cobranzas = APP.cobranzas.slice();

  // Filtro de búsqueda por razón social / cliente
  const q = COBRANZA_BUSQUEDA.trim().toLowerCase();
  const pasaBusqueda = (c) => !q || (c.cliente||"").toLowerCase().includes(q);

  // Separar alertas, ocultas y el resto (aplicando búsqueda al resto)
  const alertas = cobranzas.filter(c => c.estadoCruce === "alerta" && !c.oculta);
  const ocultas = cobranzas.filter(c => c.oculta && c.estadoCruce !== "confirmada" && c.estadoCruce !== "resuelta");
  const enDeuda = cobranzas.filter(c => !c.oculta && c.estadoCruce !== "alerta" && c.estadoCruce !== "confirmada" && c.estadoCruce !== "resuelta" && pasaBusqueda(c));
  const confirmadas = cobranzas.filter(c => c.estadoCruce === "confirmada" || c.estadoCruce === "resuelta");

  // Totales (sobre lo que está en deuda real y visible, sin filtro de búsqueda para que el total sea real)
  const enDeudaTotal = cobranzas.filter(c => !c.oculta && c.estadoCruce !== "alerta" && c.estadoCruce !== "confirmada" && c.estadoCruce !== "resuelta");
  const totalFacturado = enDeudaTotal.reduce((a,c) => a + (Number(c.importe)||0), 0);
  const totalCobrado = enDeudaTotal.reduce((a,c) => a + (Number(c.montoCobrado)||0), 0);
  const totalPendiente = totalFacturado - totalCobrado;

  // --- Apartado de ALERTAS (arriba, bien visible) ---
  let bloqueAlertas = "";
  if(alertas.length){
    const filasAlerta = alertas.map(c => `<tr>
      <td style="padding:8px 12px;font-family:monospace;font-size:11px">${c.id}</td>
      <td style="padding:8px 12px;font-size:12px"><strong>${c.cliente||"—"}</strong></td>
      <td style="padding:8px 12px;font-family:monospace;font-size:11px;text-align:right">${fmtMoneda(c.importe||0)}</td>
      <td style="padding:8px 12px;font-size:10px;color:var(--text3);max-width:200px">${c.descripcion||""}</td>
      <td style="padding:8px 12px;white-space:nowrap;text-align:right">
        <button class="btn btn-sm" onclick="abrirCobro('${c.id}')">Cobrar</button>
        <button class="btn btn-sm" onclick="resolverAlerta('${c.id}')" style="color:var(--text2)">Resolver sin cobrar</button>
      </td>
    </tr>`).join("");
    bloqueAlertas = `<div class="card" style="border:1.5px solid var(--red-txt);margin-bottom:16px">
      <div class="card-header" style="background:var(--red-bg)">
        <h3 style="color:var(--red-txt)">⚠️ ${alertas.length} factura(s) para revisar</h3>
        <span style="font-size:11px;color:var(--red-txt)">Salieron de Xubio sin registrarse como cobradas</span>
      </div>
      <div style="padding:0 0 4px">
        <div style="font-size:11px;color:var(--text2);padding:10px 16px">
          Estas facturas ya no aparecen en la deuda de Xubio, pero nunca las marcaste como cobradas.
          Pueden ser cobros que no registraste, o facturas que se dieron de baja. Revisá cada una.
        </div>
        <table style="width:100%;border-collapse:collapse">
          <thead><tr style="background:var(--surface2)">
            <th style="text-align:left;padding:6px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">N° Factura</th>
            <th style="text-align:left;padding:6px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Cliente</th>
            <th style="text-align:right;padding:6px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Importe</th>
            <th style="text-align:left;padding:6px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Descripción</th>
            <th style="padding:6px 12px"></th>
          </tr></thead>
          <tbody>${filasAlerta}</tbody>
        </table>
      </div>
    </div>`;
  }

  // --- Apartado de OCULTAS (plegable, arriba) ---
  let bloqueOcultas = "";
  if(ocultas.length){
    const filasOcultas = ocultas.map(c => `<tr>
      <td style="padding:6px 12px;font-family:monospace;font-size:11px">${c.id}</td>
      <td style="padding:6px 12px;font-size:12px">${c.cliente||"—"}</td>
      <td style="padding:6px 12px;font-size:11px;color:var(--text3)">${adminEfectivo(c)}</td>
      <td style="padding:6px 12px;font-family:monospace;font-size:11px;text-align:right">${fmtMoneda(c.importe||0)}</td>
      <td style="padding:6px 12px;text-align:right"><button class="btn btn-sm" onclick="mostrarCobranza('${c.id}')">Mostrar</button></td>
    </tr>`).join("");
    bloqueOcultas = `<details style="margin-bottom:16px">
      <summary style="cursor:pointer;padding:10px 14px;background:var(--surface2);border-radius:var(--radius);font-size:13px;font-weight:500">
        🙈 ${ocultas.length} factura(s) oculta(s) — clic para ver
      </summary>
      <div class="card" style="margin-top:8px">
        <div style="padding:8px 14px;font-size:11px;color:var(--text2)">Estas facturas están ocultas de la lista principal. No suman en los totales. Podés volver a mostrarlas cuando quieras.</div>
        <table style="width:100%;border-collapse:collapse">
          <thead><tr style="background:var(--surface2)">
            <th style="text-align:left;padding:6px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">N° Factura</th>
            <th style="text-align:left;padding:6px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Cliente</th>
            <th style="text-align:left;padding:6px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Administración</th>
            <th style="text-align:right;padding:6px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Importe</th>
            <th style="padding:6px 12px"></th>
          </tr></thead>
          <tbody>${filasOcultas}</tbody>
        </table>
        <div style="padding:10px 14px"><button class="btn btn-sm" onclick="mostrarTodasCobranzas()">Mostrar todas</button></div>
      </div>
    </details>`;
  }

  const filaCobranza = (c) => {
    const tv = tiempoVencido(c.fechaVto);
    const imp = Number(c.importe)||0;
    const cob = Number(c.montoCobrado)||0;
    const saldo = imp - cob;
    let estadoPago;
    if(c.estadoCruce === "transito") estadoPago = `<span style="background:var(--blue-bg);color:var(--blue-txt);font-size:10px;padding:2px 8px;border-radius:20px">En tránsito</span><br><span style="font-size:9px;color:var(--text3)">cobrado en app, falta marcar en Xubio</span>`;
    else if(saldo <= 0 && imp > 0) estadoPago = `<span style="background:var(--green-bg);color:var(--green-txt);font-size:10px;padding:2px 8px;border-radius:20px">Cobrado</span>`;
    else if(cob > 0) estadoPago = `<span style="background:var(--amber-bg);color:var(--amber-txt);font-size:10px;padding:2px 8px;border-radius:20px">Parcial</span><br><span style="font-size:10px;color:var(--text3)">falta ${fmtMoneda(saldo)}</span>`;
    else estadoPago = `<span style="color:var(--text3);font-size:11px">Pendiente</span>`;

    return `<tr style="${saldo<=0&&imp>0?'opacity:0.6':''}${c.prioridad?'background:var(--amber-bg)':''}">
      <td style="padding:8px 12px;font-family:monospace;font-size:11px">${c.prioridad?'⭐ ':''}${(c.fechaEmision||"").split("-").reverse().join("/")}</td>
      <td style="padding:8px 12px;font-family:monospace;font-size:10px;color:var(--text2)" title="${c.id}">${numeroCorto(c.id)}</td>
      <td style="padding:8px 12px;font-family:monospace;font-size:11px">${(c.fechaVto||"").split("-").reverse().join("/")}</td>
      <td style="padding:8px 12px;font-size:12px"><strong>${c.cliente||"—"}</strong></td>
      <td style="padding:8px 12px;font-size:11px;color:var(--text3)">${mailDeFactura(c)||'<span style="color:var(--text3)">—</span>'}</td>
      <td style="padding:8px 12px;font-family:monospace;font-size:11px;text-align:right">${fmtMoneda(imp)}${c.importe2&&c.importe2!==c.importe?`<br><span style="color:var(--amber-txt);font-size:10px">alt: ${fmtMoneda(c.importe2)}</span>`:""}</td>
      <td style="padding:8px 12px;font-size:10px;color:var(--text3);max-width:180px">
        <span>${c.descripcion||'<span style="color:var(--text3)">—</span>'}</span>
        <button class="btn btn-sm" onclick="editarDetalleCobranza('${c.id}')" title="Editar detalle" style="font-size:10px;padding:1px 5px;margin-left:4px">✎</button>
      </td>
      <td style="padding:8px 12px;text-align:center">${estadoPago}</td>
      <td style="padding:8px 12px;font-size:11px;text-align:right;color:${tv.vencido&&saldo>0?'var(--red-txt)':'var(--text2)'}">${saldo>0?tv.texto:"—"}</td>
      <td style="padding:8px 12px;text-align:center;white-space:nowrap">
        <button class="btn btn-sm" onclick="togglePrioridad('${c.id}')" title="${c.prioridad?'Quitar prioridad':'Marcar prioridad'}" style="font-size:12px;padding:3px 6px">${c.prioridad?'⭐':'☆'}</button>
        <button class="btn btn-sm" onclick="ocultarCobranza('${c.id}')" title="Ocultar" style="font-size:11px;padding:3px 6px">🙈</button>
        <button class="btn btn-sm" onclick="abrirCobro('${c.id}')" style="font-size:11px;padding:3px 8px">Registrar</button>
      </td>
    </tr>`;
  };

  // Construir el cuerpo de la tabla según el orden
  let cuerpoTabla;
  if(COBRANZA_ORDEN === "admin"){
    // Agrupado por administrador
    const grupos = {};
    enDeuda.forEach(c => {
      const k = adminEfectivo(c);
      if(!grupos[k]) grupos[k] = { nombre:k, facturas:[], pendiente:0 };
      grupos[k].facturas.push(c);
      grupos[k].pendiente += (Number(c.importe)||0) - (Number(c.montoCobrado)||0);
    });
    const ordenados = Object.values(grupos).sort((a,b)=>{
      if(a.nombre==="Sin administración") return 1;
      if(b.nombre==="Sin administración") return -1;
      return a.nombre.localeCompare(b.nombre,"es");
    });
    cuerpoTabla = ordenados.map(g => {
      const filasG = ordenar(g.facturas).map(filaCobranza).join("");
      return `<tr style="background:var(--surface2)">
        <td colspan="6" style="padding:8px 12px;font-weight:600;font-size:12px">${g.nombre}</td>
        <td colspan="4" style="padding:8px 12px;text-align:right;font-size:11px;color:var(--text2)">
          ${g.facturas.length} factura(s) · pendiente ${fmtMoneda(g.pendiente)}</td>
      </tr>${filasG}`;
    }).join("");
  } else {
    cuerpoTabla = ordenar(enDeuda).map(filaCobranza).join("");
  }
  const filas = cuerpoTabla;

  return `${bloqueAlertas}${bloqueOcultas}<div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:16px">
      <div style="display:flex;gap:12px">
        <div class="card" style="margin:0;padding:14px 20px;min-width:180px">
          <div style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px">Deuda pendiente</div>
          <div style="font-size:30px;font-weight:600;color:var(--red-txt);line-height:1.2">${fmtMoneda(totalPendiente)}</div>
        </div>
        <div class="card" style="margin:0;padding:14px 20px;min-width:150px">
          <div style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px">Cobrado</div>
          <div style="font-size:30px;font-weight:600;color:var(--green-txt);line-height:1.2">${fmtMoneda(totalCobrado)}</div>
        </div>
        <div class="card" style="margin:0;padding:14px 20px;min-width:130px">
          <div style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px">Facturas</div>
          <div style="font-size:30px;font-weight:600;line-height:1.2">${enDeuda.length}</div>
        </div>
      </div>
      <div style="display:flex;gap:8px">
        <button class="btn" onclick="copiarMailsCobranza(false)">✉️ Copiar mails</button>
        <button class="btn" onclick="copiarMailsCobranza(true)">⭐ Copiar mails prioritarios</button>
        <input type="file" id="xubio-file" accept=".xlsx,.xls" style="display:none" onchange="procesarExcelXubio(this)">
        <button class="btn btn-primary" onclick="document.getElementById('xubio-file').click()">📥 Subir Excel de Xubio</button>
      </div>
    </div>
    <div id="cobranza-status" style="font-size:12px;color:var(--text2);margin-bottom:12px"></div>
    <div style="margin-bottom:12px">
      <input type="text" id="cobranza-busqueda" value="${COBRANZA_BUSQUEDA}" placeholder="🔍 Buscar por razón social (ej: mirabili, juncal)..."
        oninput="COBRANZA_BUSQUEDA=this.value;renderSoloTablaCobranza()"
        style="width:100%;max-width:420px;padding:9px 14px;border:1px solid var(--border2);border-radius:var(--radius);font-size:13px">
      ${COBRANZA_BUSQUEDA?`<button class="btn btn-sm" onclick="COBRANZA_BUSQUEDA='';render()" style="margin-left:8px">✕ Limpiar</button>`:""}
    </div>
    <div class="card"><div class="card-header"><h3>Cuentas a cobrar</h3>
      <div style="display:flex;align-items:center;gap:10px">
        ${confirmadas.length?`<span style="font-size:11px;color:var(--text3)">${confirmadas.length} confirmada(s) archivada(s)</span>`:""}
        ${q?`<span style="font-size:11px;color:var(--primary)">${enDeuda.length} resultado(s)</span>`:""}
        <span style="font-size:11px;color:var(--text3)">Ordenar:</span>
        <select onchange="COBRANZA_ORDEN=this.value;render()" style="padding:5px 10px;border:1px solid var(--border2);border-radius:var(--radius);font-size:12px">
          <option value="vencimiento" ${COBRANZA_ORDEN==="vencimiento"?"selected":""}>Por vencimiento</option>
          <option value="alfabetico" ${COBRANZA_ORDEN==="alfabetico"?"selected":""}>Alfabético (cliente)</option>
          <option value="monto" ${COBRANZA_ORDEN==="monto"?"selected":""}>Mayor monto primero</option>
          <option value="admin" ${COBRANZA_ORDEN==="admin"?"selected":""}>Por administración</option>
        </select>
      </div></div>
    <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:var(--surface2)">
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Emisión</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">N° Factura</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Vencimiento</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Cliente</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Mail</th>
        <th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Importe</th>
        <th style="text-align:left;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Descripción</th>
        <th style="text-align:center;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Pago</th>
        <th style="text-align:right;padding:8px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Vencido</th>
        <th style="padding:8px 12px"></th>
      </tr></thead>
      <tbody>${filas || `<tr><td colspan="10" style="text-align:center;padding:32px;color:var(--text3)">No hay facturas en deuda. Subí el Excel de Xubio para empezar.</td></tr>`}</tbody>
    </table></div></div>`;
}

// Resolver una alerta sin cobrarla (se dio de baja, era un error, etc.)
function resolverAlerta(id){
  const c = APP.cobranzas.find(x => x.id === id);
  if(!c) return;
  const motivo = prompt(`Resolver la factura ${c.id} de ${c.cliente} sin cobrarla.\n\n¿Motivo? (opcional)`, "");
  if(motivo === null) return; // canceló
  APP.cobranzas = APP.cobranzas.map(x => x.id===id ? {...x, estadoCruce:"resuelta", obs:motivo} : x);
  guardarLocal();
  driveSaveCobranza(id);
  render();
}

// Asignar administrador a mano a una factura que no matcheó por razón social
function asignarAdminFactura(id){
  const c = APP.cobranzas.find(x => x.id === id);
  if(!c) return;
  // Lista de administradores existentes (de los servicios) para elegir
  const admins = [...new Set(APP.servicios.map(s => (s.contacto||"").trim()).filter(Boolean))].sort();
  const modal = document.getElementById("modal");
  modal.innerHTML = `
    <div class="modal-backdrop" onclick="cerrarModal()"></div>
    <div class="modal-box">
      <div class="modal-title">Asignar administración</div>
      <div style="font-size:12px;color:var(--text2);margin-bottom:14px">
        <strong>${c.cliente}</strong><br>
        <span style="color:var(--text3)">Factura ${c.id}</span><br><br>
        No se encontró un servicio con esa razón social. Asigná la administración a mano.
      </div>
      <div class="modal-field"><label>Elegí un administrador existente</label>
        <select id="admin-select" onchange="document.getElementById('admin-manual').value=this.value">
          <option value="">— Elegí —</option>
          ${admins.map(a=>`<option value="${a}">${a}</option>`).join("")}
        </select>
      </div>
      <div class="modal-field"><label>O escribilo</label>
        <input id="admin-manual" type="text" placeholder="Nombre de la administración" value="${c.administracion||""}">
      </div>
      <div class="modal-actions">
        <button class="btn" onclick="cerrarModal()">Cancelar</button>
        <button class="btn btn-primary" onclick="guardarAdminFactura('${id}')">Guardar</button>
      </div>
    </div>`;
  modal.style.display = "flex";
}

function guardarAdminFactura(id){
  const val = document.getElementById("admin-manual").value.trim();
  if(!val){ alert("Elegí o escribí una administración"); return; }
  APP.cobranzas = APP.cobranzas.map(x => x.id===id ? {...x, administracion:val} : x);
  guardarLocal();
  driveSaveCobranza(id);
  cerrarModal();
  render();
}

// Ocultar / mostrar facturas (persistente)
function ocultarCobranza(id){
  APP.cobranzas = APP.cobranzas.map(x => x.id===id ? {...x, oculta:true} : x);
  guardarLocal();
  driveSaveCobranza(id);
  render();
}
function mostrarCobranza(id){
  APP.cobranzas = APP.cobranzas.map(x => x.id===id ? {...x, oculta:false} : x);
  guardarLocal();
  driveSaveCobranza(id);
  render();
}
function mostrarTodasCobranzas(){
  const ocultas = APP.cobranzas.filter(x => x.oculta);
  APP.cobranzas = APP.cobranzas.map(x => x.oculta ? {...x, oculta:false} : x);
  guardarLocal();
  render();
  // Guardar en Drive las que estaban ocultas
  ocultas.forEach(o => driveSaveCobranza(o.id));
}

// Marcar / desmarcar prioridad (persistente)
function togglePrioridad(id){
  const c = APP.cobranzas.find(x => x.id===id);
  if(!c) return;
  APP.cobranzas = APP.cobranzas.map(x => x.id===id ? {...x, prioridad:!x.prioridad} : x);
  guardarLocal();
  driveSaveCobranza(id);
  render();
}

// Editar el detalle/descripción de una factura
function editarDetalleCobranza(id){
  const c = APP.cobranzas.find(x => x.id===id);
  if(!c) return;
  const nuevo = prompt(`Detalle de la factura ${numeroCorto(c.id)} — ${c.cliente}\n\nPodés agregar notas como "retención" o "faltante de pago":`, c.descripcion||"");
  if(nuevo === null) return; // canceló
  APP.cobranzas = APP.cobranzas.map(x => x.id===id ? {...x, descripcion:nuevo} : x);
  guardarLocal();
  driveSaveCobranza(id);
  render();
}

// Copiar los mails de las facturas visibles (según búsqueda/filtro actual)
function copiarMailsCobranza(soloPrioritarios){
  const q = COBRANZA_BUSQUEDA.trim().toLowerCase();
  const visibles = APP.cobranzas.filter(c =>
    !c.oculta && c.estadoCruce!=="alerta" && c.estadoCruce!=="confirmada" && c.estadoCruce!=="resuelta" &&
    (!soloPrioritarios || c.prioridad) &&
    (!q || (c.cliente||"").toLowerCase().includes(q)));
  // Juntar mails únicos
  const mails = [...new Set(visibles.map(c => mailDeFactura(c)).filter(Boolean))];
  if(!mails.length){
    alert(soloPrioritarios
      ? "No hay mails en las facturas marcadas como prioritarias.\n\n(Marcá facturas con la estrella, o revisá que tengan match con un servicio para tener mail.)"
      : "No se encontraron mails para las facturas visibles.\n\n(El mail sale del servicio que matchea por razón social; si no hay match, no hay mail.)");
    return;
  }
  const texto = mails.join(", ");
  navigator.clipboard.writeText(texto).then(() => {
    const st = document.getElementById("cobranza-status");
    if(st) st.textContent = `✅ ${mails.length} mail(s)${soloPrioritarios?" de prioritarios":""} copiados al portapapeles. Pegalos en el "Para" de tu correo.`;
  }).catch(() => {
    // Fallback si el navegador no deja copiar
    prompt("Copiá estos mails:", texto);
  });
}

// Refresca solo la pantalla de cobranzas sin perder el foco del buscador
let _busquedaTimer = null;
function renderSoloTablaCobranza(){
  if(_busquedaTimer) clearTimeout(_busquedaTimer);
  _busquedaTimer = setTimeout(() => {
    const cont = document.getElementById("content");
    if(cont && APP.screen === "cobranzas"){
      const input = document.getElementById("cobranza-busqueda");
      const pos = input ? input.selectionStart : null;
      cont.innerHTML = renderCobranzas();
      // Restaurar foco y cursor en el buscador
      const nuevo = document.getElementById("cobranza-busqueda");
      if(nuevo){ nuevo.focus(); if(pos!==null) nuevo.setSelectionRange(pos,pos); }
    }
  }, 200);
}

// Modal de registro de cobro (total o parcial)
function abrirCobro(id){
  const c = APP.cobranzas.find(x => x.id === id);
  if(!c) return;
  const imp = Number(c.importe)||0;
  const cobrado = Number(c.montoCobrado)||0;
  const saldo = imp - cobrado;
  const modal = document.getElementById("modal");
  modal.innerHTML = `
    <div class="modal-backdrop" onclick="cerrarModal()"></div>
    <div class="modal-box">
      <div class="modal-title">Registrar cobro</div>
      <div style="background:var(--surface2);border-radius:var(--radius);padding:12px;margin-bottom:16px;font-size:12px">
        <div style="margin-bottom:4px"><strong>${c.cliente}</strong></div>
        <div style="color:var(--text2)">Factura ${c.id}</div>
        <div style="display:flex;justify-content:space-between;margin-top:8px">
          <span style="color:var(--text2)">Importe total:</span><span style="font-family:monospace">${fmtMoneda(imp)}</span>
        </div>
        <div style="display:flex;justify-content:space-between">
          <span style="color:var(--text2)">Ya cobrado:</span><span style="font-family:monospace">${fmtMoneda(cobrado)}</span>
        </div>
        <div style="display:flex;justify-content:space-between;font-weight:600;border-top:0.5px solid var(--border);margin-top:6px;padding-top:6px">
          <span>Saldo:</span><span style="font-family:monospace;color:${saldo>0?'var(--red-txt)':'var(--green-txt)'}">${fmtMoneda(saldo)}</span>
        </div>
      </div>
      <div style="display:flex;gap:8px;margin-bottom:14px">
        <button class="btn" onclick="cobroTotal('${id}')" style="flex:1;justify-content:center">Cobrar todo (${fmtMoneda(saldo)})</button>
      </div>
      <div class="modal-field"><label>O registrar monto parcial</label>
        <input id="cobro-monto" type="number" placeholder="0" value="" style="width:100%;padding:9px 12px;border:1px solid var(--border2);border-radius:var(--radius);font-size:13px">
        <div style="font-size:11px;color:var(--text3);margin-top:4px">Se suma a lo ya cobrado. Útil cuando pagan parte y queda una retención pendiente.</div>
      </div>
      ${cobrado>0?`<div style="margin-bottom:14px"><button class="btn btn-sm" onclick="resetCobro('${id}')" style="color:var(--red-txt);font-size:11px">Deshacer cobros de esta factura</button></div>`:""}
      <div class="modal-actions">
        <button class="btn" onclick="cerrarModal()">Cerrar</button>
        <button class="btn btn-primary" onclick="guardarCobroParcial('${id}')">Guardar parcial</button>
      </div>
    </div>`;
  modal.style.display = "flex";
}

function cobroTotal(id){
  const c = APP.cobranzas.find(x => x.id === id);
  if(!c) return;
  const imp = Number(c.importe)||0;
  APP.cobranzas = APP.cobranzas.map(x => x.id===id ? {...x, montoCobrado:imp, cobrado:true} : x);
  guardarLocal();
  driveSaveCobranza(id);
  cerrarModal();
  render();
}

function guardarCobroParcial(id){
  const monto = parseFloat(document.getElementById("cobro-monto").value)||0;
  if(monto <= 0){ alert("Ingresá un monto mayor a cero"); return; }
  const c = APP.cobranzas.find(x => x.id === id);
  if(!c) return;
  const imp = Number(c.importe)||0;
  const nuevoCobrado = (Number(c.montoCobrado)||0) + monto;
  if(nuevoCobrado > imp && !confirm(`El cobro (${fmtMoneda(nuevoCobrado)}) supera el importe de la factura (${fmtMoneda(imp)}). ¿Guardar igual?`)) return;
  APP.cobranzas = APP.cobranzas.map(x => x.id===id ? {...x, montoCobrado:nuevoCobrado, cobrado:nuevoCobrado>=imp} : x);
  guardarLocal();
  driveSaveCobranza(id);
  cerrarModal();
  render();
}

function resetCobro(id){
  if(!confirm("¿Deshacer todos los cobros de esta factura? Vuelve a quedar pendiente.")) return;
  APP.cobranzas = APP.cobranzas.map(x => x.id===id ? {...x, montoCobrado:0, cobrado:false} : x);
  guardarLocal();
  driveSaveCobranza(id);
  cerrarModal();
  render();
}

// Lee el Excel de Xubio y carga las facturas
async function procesarExcelXubio(input){
  if(!input.files.length) return;
  const status = document.getElementById("cobranza-status");
  status.textContent = "Leyendo archivo...";
  try{
    const file = input.files[0];
    const data = await file.arrayBuffer();
    const wb = XLSX.read(data, { cellDates:true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const filas = XLSX.utils.sheet_to_json(ws, { header:1 });

    // Buscar la fila de headers (la que tiene "Documento" o "Cliente")
    let headerRow = 0;
    for(let i=0; i<Math.min(5, filas.length); i++){
      const row = filas[i].map(x => String(x||"").toLowerCase());
      if(row.some(x => x.includes("documento")) || row.some(x => x.includes("cliente"))){ headerRow = i; break; }
    }
    const headers = filas[headerRow].map(x => String(x||"").trim().toLowerCase());
    const col = (busca) => headers.findIndex(h => h.includes(busca));
    const iFecha = col("fecha"), iVto = headers.findIndex(h=>h.includes("vto")||h.includes("vencimiento")&&h.includes("fecha"));
    const iDoc = col("documento"), iCli = col("cliente");
    const iImp1 = headers.findIndex(h=>h.includes("transacc")), iImp2 = headers.findIndex(h=>h.includes("ppal"));
    const iDesc = col("descripción")>=0?col("descripción"):col("descripcion");

    // Fecha emisión: primera col "fecha" que no sea la de vto
    const iFechaEmision = headers.findIndex((h,idx)=>h.includes("fecha") && idx!==iVto);

    const nuevas = [];
    for(let i=headerRow+1; i<filas.length; i++){
      const row = filas[i];
      if(!row || !row.length) continue;
      const numFactura = String(row[iDoc]||"").trim();
      if(!numFactura) continue;
      const imp1 = Number(row[iImp1])||0;
      const imp2 = iImp2>=0 ? (Number(row[iImp2])||0) : imp1;
      nuevas.push({
        id: numFactura,                      // el número de factura es la llave única
        fechaEmision: fechaExcel(row[iFechaEmision>=0?iFechaEmision:iFecha]),
        fechaVto: fechaExcel(row[iVto]),
        cliente: String(row[iCli]||"").trim(),
        administracion: "",                  // el match se resuelve después
        importe: imp1,
        importe2: imp2,
        descripcion: String(row[iDesc]||"").trim(),
        cobrado: false,
        montoCobrado: 0,
        estadoCruce: "pendiente",  // pendiente | transito | confirmada | alerta | resuelta
        oculta: false,
        prioridad: false,
      });
    }

    if(!nuevas.length){ status.textContent = "⚠️ No se encontraron facturas en el archivo. Revisá el formato."; input.value=""; return; }

    // ========================================================
    // CRUCE: comparar lo viejo con lo nuevo, sin perder nada
    // ========================================================
    const numerosNuevos = new Set(nuevas.map(n => String(n.id)));
    const viejasPorId = {};
    APP.cobranzas.forEach(c => { viejasPorId[String(c.id)] = c; });

    // 1) Facturas del Excel nuevo: preservar cobros previos y calcular estado
    nuevas.forEach(n => {
      const vieja = viejasPorId[String(n.id)];
      if(vieja){
        n.cobrado = vieja.cobrado || false;
        n.montoCobrado = Number(vieja.montoCobrado) || 0;
        n.administracion = vieja.administracion || "";  // preservar match manual si lo hubo
        n.oculta = vieja.oculta || false;              // preservar ocultamiento
        n.prioridad = vieja.prioridad || false;        // preservar prioridad
      }
      const imp = Number(n.importe)||0;
      const cob = Number(n.montoCobrado)||0;
      // Está en Xubio (sigue en la deuda). Si la marcaste cobrada → en tránsito.
      if(cob > 0 && cob >= imp) n.estadoCruce = "transito";  // pagada en app, Xubio todavía la muestra
      else n.estadoCruce = "pendiente";
    });

    // 2) Facturas que estaban antes y YA NO están en el Excel nuevo (desaparecieron de Xubio)
    const desaparecidas = [];
    APP.cobranzas.forEach(c => {
      if(numerosNuevos.has(String(c.id))) return;       // sigue en Xubio, ya la procesamos arriba
      if(c.estadoCruce === "resuelta") { desaparecidas.push(c); return; } // ya resuelta antes, se mantiene
      const imp = Number(c.importe)||0;
      const cob = Number(c.montoCobrado)||0;
      if(cob >= imp && imp > 0){
        // Estaba cobrada y ya no está en Xubio → cobro confirmado, cerró bien
        desaparecidas.push({ ...c, estadoCruce: "confirmada" });
      } else {
        // Desapareció de Xubio pero NO estaba cobrada → ALERTA
        desaparecidas.push({ ...c, estadoCruce: "alerta" });
      }
    });

    const todas = [...nuevas, ...desaparecidas];

    // Detectar solo las que cambiaron respecto a lo que ya había (para no reescribir 100 iguales)
    const cambiadas = todas.filter(f => {
      const vieja = viejasPorId[String(f.id)];
      if(!vieja) return true; // nueva
      // Comparar los campos que importan
      return vieja.fechaEmision !== f.fechaEmision ||
             vieja.fechaVto !== f.fechaVto ||
             (Number(vieja.importe)||0) !== (Number(f.importe)||0) ||
             (Number(vieja.montoCobrado)||0) !== (Number(f.montoCobrado)||0) ||
             (vieja.cobrado||false) !== (f.cobrado||false) ||
             (vieja.estadoCruce||"pendiente") !== (f.estadoCruce||"pendiente") ||
             (vieja.cliente||"") !== (f.cliente||"") ||
             (vieja.administracion||"") !== (f.administracion||"");
    });

    APP.cobranzas = todas;
    guardarLocal();
    render();
    const nAlertas = desaparecidas.filter(d => d.estadoCruce==="alerta").length;
    if(!cambiadas.length){
      document.getElementById("cobranza-status").textContent = `✅ ${nuevas.length} factura(s) · sin cambios respecto a lo guardado (no se reescribió nada)`;
    } else {
      status.textContent = `✅ ${nuevas.length} en deuda${nAlertas?` · ⚠️ ${nAlertas} alerta(s)`:""}. Guardando ${cambiadas.length} cambio(s)...`;
      const r = await driveSaveCobranzasBulk(cambiadas);
      document.getElementById("cobranza-status").textContent = `✅ ${nuevas.length} en deuda · ${desaparecidas.filter(d=>d.estadoCruce==="confirmada").length} confirmada(s) · ${nAlertas} alerta(s) · ${r.ok} guardada(s)`;
    }
  }catch(e){
    console.error(e);
    status.textContent = "❌ Error al leer el archivo: " + e.message;
  }
  input.value = "";
}

// ============================================================
// LISTA DE PRECIOS — valores sin IVA, con coincidencias por servicio
// ============================================================
const IVA_PCT = 0.21;

// Servicios que usan un valor neto exacto (match por el neto)
// Valor propio guardado de un servicio (según su tipo de contrato)
function valorPropioSvc(svcId){
  const fac = facDe(svcId);
  return (fac.tipoContrato||"horas")==="fijo" ? Number(fac.montoFijo)||0 : Number(fac.valorHora)||0;
}

function serviciosConValor(neto, precioId){
  const precio = APP.precios.find(p => p.id === precioId);
  const tipoPrecio = precio ? (precio.tipo||"hora") : "hora";
  return APP.servicios.filter(s => {
    if(s.estado !== "activo") return false;
    const fac = facDe(s.id);
    const esFijo = (fac.tipoContrato||"horas")==="fijo";
    if(esFijo !== (tipoPrecio==="fijo")) return false; // mismo tipo
    if(fac.precioId) return fac.precioId === precioId;
    return valorPropioSvc(s.id) === Number(neto);
  });
}

// Servicios activos que NO están vinculados y cuyo valor no coincide con ningún precio de su tipo
function serviciosFueraDeLista(){
  const netosHora = new Set(APP.precios.filter(p=>(p.tipo||"hora")!=="fijo").map(p => Number(p.neto)));
  const netosFijo = new Set(APP.precios.filter(p=>(p.tipo||"hora")==="fijo").map(p => Number(p.neto)));
  return APP.servicios.filter(s => {
    if(s.estado !== "activo") return false;
    const fac = facDe(s.id);
    if(fac.precioId){
      return !APP.precios.some(p => p.id === fac.precioId);
    }
    const esFijo = (fac.tipoContrato||"horas")==="fijo";
    const val = valorPropioSvc(s.id);
    if(val <= 0) return false;
    return esFijo ? !netosFijo.has(val) : !netosHora.has(val);
  });
}

let PRECIO_EXPANDIDO = null; // id del precio con la lista de servicios desplegada
let PRECIO_ORDEN = "nombre"; // nombre | neto-asc | neto-desc | uso-desc | uso-asc
function setPrecioOrden(v){ PRECIO_ORDEN = v; render(); }

// Ordena una lista de precios según PRECIO_ORDEN (no muta la original)
function ordenarPrecios(lista){
  const arr = lista.slice();
  const uso = p => serviciosConValor(Number(p.neto)||0, p.id).length;
  const porNombre = (a,b) => (a.nombre||"").localeCompare(b.nombre||"","es");
  switch(PRECIO_ORDEN){
    case "neto-asc":  arr.sort((a,b) => (Number(a.neto)||0) - (Number(b.neto)||0) || porNombre(a,b)); break;
    case "neto-desc": arr.sort((a,b) => (Number(b.neto)||0) - (Number(a.neto)||0) || porNombre(a,b)); break;
    case "uso-desc":  arr.sort((a,b) => uso(b) - uso(a) || porNombre(a,b)); break;
    case "uso-asc":   arr.sort((a,b) => uso(a) - uso(b) || porNombre(a,b)); break;
    default:          arr.sort(porNombre);
  }
  return arr;
}

function filaPrecio(p){
  const neto = Number(p.neto) || 0;
  const iva = Math.round(neto * IVA_PCT);
  const final = neto + iva;
  const svcs = serviciosConValor(neto, p.id);
  const expandido = PRECIO_EXPANDIDO === p.id;
  let filaExpandida = "";
  if(expandido && svcs.length){
    const chips = svcs.map(s => `<span style="background:var(--surface2);border:0.5px solid var(--border);font-size:12px;padding:3px 9px;border-radius:20px;color:var(--text2)">${s.nombre}</span>`).join("");
    filaExpandida = `<tr><td colspan="6" style="padding:4px 14px 12px;background:var(--surface2)">
      <div style="font-size:10px;color:var(--text3);margin:6px 0 6px;text-transform:uppercase">Servicios con este valor</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">${chips}</div>
    </td></tr>`;
  }
  return `<tr>
    <td style="padding:12px 14px;font-weight:500">${p.nombre||"—"}</td>
    <td style="padding:12px 14px;text-align:right;font-family:monospace">${fmtMoneda(neto)}</td>
    <td style="padding:12px 14px;text-align:right;font-family:monospace;color:var(--text2)">${fmtMoneda(iva)}</td>
    <td style="padding:12px 14px;text-align:right;font-family:monospace;font-weight:500">${fmtMoneda(final)}</td>
    <td style="padding:12px 14px;text-align:right">${
      svcs.length
        ? `<button class="btn btn-sm" onclick="PRECIO_EXPANDIDO=${expandido?"null":`'${p.id}'`};render()" style="background:var(--primary-bg);color:var(--primary);border:none;font-size:12px">${svcs.length} servicio(s) ${expandido?"▲":"▼"}</button>`
        : `<span style="font-size:12px;color:var(--text3)">sin uso</span>`
    }</td>
    <td style="padding:12px 14px;text-align:center;white-space:nowrap">
      <button class="btn btn-sm" onclick="abrirAumentoPuntual('${p.id}')" title="Aumentar %">📊</button>
      <button class="btn btn-sm" onclick="editarPrecio('${p.id}')">Editar</button>
      <button class="btn btn-sm" onclick="eliminarPrecio('${p.id}')" style="color:var(--red-txt)">Borrar</button>
    </td>
  </tr>${filaExpandida}`;
}

function tablaPrecios(lista, tituloCol){
  const filas = lista.map(filaPrecio).join("");
  return `<div class="card"><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
    <thead><tr style="background:var(--surface2)">
      <th style="text-align:left;padding:10px 14px;font-size:10px;color:var(--text3);text-transform:uppercase">${tituloCol}</th>
      <th style="text-align:right;padding:10px 14px;font-size:10px;color:var(--text3);text-transform:uppercase">Neto</th>
      <th style="text-align:right;padding:10px 14px;font-size:10px;color:var(--text3);text-transform:uppercase">IVA 21%</th>
      <th style="text-align:right;padding:10px 14px;font-size:10px;color:var(--text3);text-transform:uppercase">Final</th>
      <th style="text-align:right;padding:10px 14px;font-size:10px;color:var(--text3);text-transform:uppercase">En uso</th>
      <th style="padding:10px 14px"></th>
    </tr></thead>
    <tbody>${filas || `<tr><td colspan="6" style="text-align:center;padding:24px;color:var(--text3)">Sin valores en esta sección.</td></tr>`}</tbody>
  </table></div></div>`;
}

function renderPrecios(){
  const porHora = ordenarPrecios(APP.precios.filter(p => (p.tipo||"hora") !== "fijo"));
  const abonos  = ordenarPrecios(APP.precios.filter(p => (p.tipo||"hora") === "fijo"));
  const fuera = serviciosFueraDeLista();

  let bloqueFuera = "";
  if(fuera.length){
    const chips = fuera.map(s => {
      const fac = facDe(s.id);
      const esFijo = (fac.tipoContrato||"horas")==="fijo";
      const monto = esFijo ? Number(fac.montoFijo)||0 : Number(fac.valorHora)||0;
      return `<span style="background:var(--surface);border:0.5px solid var(--border);font-size:12px;padding:3px 9px;border-radius:20px;color:var(--text2)">${s.nombre} · ${fmtMoneda(monto)}${esFijo?" (fijo)":""}</span>`;
    }).join("");
    bloqueFuera = `<div class="card" style="background:var(--amber-bg);border:0.5px solid var(--amber-txt);margin-top:16px">
      <div style="padding:14px 16px">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
          <span style="font-weight:500;color:var(--amber-txt)">⚠️ ${fuera.length} servicio(s) fuera de la lista</span>
        </div>
        <div style="font-size:12px;color:var(--amber-txt);margin-bottom:10px">Su valor no coincide con ningún precio de la lista. Revisá si es un precio distinto o un tema de redondeo.</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px">${chips}</div>
      </div>
    </div>`;
  }

  const ordenOpt = (v,txt) => `<option value="${v}" ${PRECIO_ORDEN===v?"selected":""}>${txt}</option>`;
  const selectorOrden = `<div style="display:flex;align-items:center;gap:6px">
      <span style="font-size:11px;color:var(--text3);text-transform:uppercase;letter-spacing:0.5px">Ordenar</span>
      <select onchange="setPrecioOrden(this.value)" style="padding:7px 10px;border:1px solid var(--border2);border-radius:var(--radius);font-size:12px;background:var(--surface)">
        ${ordenOpt("nombre","Nombre (A→Z)")}
        ${ordenOpt("neto-desc","Valor: mayor a menor")}
        ${ordenOpt("neto-asc","Valor: menor a mayor")}
        ${ordenOpt("uso-desc","Más servicios vinculados")}
        ${ordenOpt("uso-asc","Menos servicios vinculados")}
      </select>
    </div>`;

  return `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:10px">
      ${selectorOrden}
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn" onclick="verHistorialAumentos()">📈 Historial</button>
        <button class="btn" onclick="abrirAumentoGeneral()">📊 Aumento general</button>
        <button class="btn" onclick="vincularServiciosAuto()">🔗 Vincular servicios que coinciden</button>
      </div>
    </div>
    <div style="font-size:12px;color:var(--text2);margin-bottom:14px">Los valores se cargan sin IVA. El final se calcula solo.</div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
      <h3 style="font-size:14px;font-weight:500">Valores por hora</h3>
      <button class="btn btn-sm btn-primary" onclick="nuevoPrecio('hora')">+ Nuevo valor por hora</button>
    </div>
    ${tablaPrecios(porHora, "Valor por hora")}
    <div style="display:flex;justify-content:space-between;align-items:center;margin:20px 0 8px">
      <h3 style="font-size:14px;font-weight:500">Abonos (monto fijo)</h3>
      <button class="btn btn-sm btn-primary" onclick="nuevoPrecio('fijo')">+ Nuevo abono</button>
    </div>
    ${tablaPrecios(abonos, "Abono / monto fijo")}
    ${bloqueFuera}`;
}

function nuevoPrecio(tipo){ abrirModalPrecio(null, tipo||"hora"); }
function editarPrecio(id){ abrirModalPrecio(id); }

function abrirModalPrecio(id, tipoNuevo){
  const p = id ? APP.precios.find(x => x.id === id) : null;
  const tipo = p ? (p.tipo||"hora") : (tipoNuevo||"hora");
  const esFijo = tipo === "fijo";
  const modal = document.getElementById("modal");
  const neto = p ? Number(p.neto)||0 : 0;
  modal.innerHTML = `
    <div class="modal-backdrop" onclick="cerrarModal()"></div>
    <div class="modal-box">
      <div class="modal-title">${p ? "Editar" : "Nuevo"} ${esFijo?"abono (monto fijo)":"valor por hora"}</div>
      <div class="modal-field"><label>Nombre</label>
        <input id="precio-nombre" type="text" value="${p?p.nombre:""}" placeholder="${esFijo?"Ej: Abono edificio chico":"Ej: Hora maestranza"}"></div>
      <div class="modal-field"><label>${esFijo?"Monto fijo neto (sin IVA)":"Valor neto (sin IVA)"}</label>
        <input id="precio-neto" type="number" value="${neto||""}" placeholder="0" oninput="previewPrecio()"></div>
      <input type="hidden" id="precio-tipo" value="${tipo}">
      <div id="precio-preview" style="background:var(--surface2);border-radius:var(--radius);padding:12px;font-size:12px;margin-bottom:14px">
        ${previewTextoPrecio(neto)}
      </div>
      <div class="modal-actions">
        <button class="btn" onclick="cerrarModal()">Cancelar</button>
        <button class="btn btn-primary" onclick="guardarPrecio('${id||""}')">${p?"Guardar":"Crear"}</button>
      </div>
    </div>`;
  modal.style.display = "flex";
}

function previewTextoPrecio(neto){
  neto = Number(neto)||0;
  const iva = Math.round(neto * IVA_PCT);
  const final = neto + iva;
  return `<div style="display:flex;justify-content:space-between;padding:2px 0"><span style="color:var(--text2)">Neto:</span><span style="font-family:monospace">${fmtMoneda(neto)}</span></div>
    <div style="display:flex;justify-content:space-between;padding:2px 0"><span style="color:var(--text2)">IVA 21%:</span><span style="font-family:monospace">${fmtMoneda(iva)}</span></div>
    <div style="display:flex;justify-content:space-between;padding:4px 0;border-top:0.5px solid var(--border);margin-top:4px;font-weight:600"><span>Final:</span><span style="font-family:monospace">${fmtMoneda(final)}</span></div>`;
}

function previewPrecio(){
  const neto = parseFloat(document.getElementById("precio-neto").value)||0;
  const el = document.getElementById("precio-preview");
  if(el) el.innerHTML = previewTextoPrecio(neto);
}

function guardarPrecio(id){
  const nombre = document.getElementById("precio-nombre").value.trim();
  const neto = parseFloat(document.getElementById("precio-neto").value)||0;
  const tipoEl = document.getElementById("precio-tipo");
  const tipo = tipoEl ? tipoEl.value : "hora";
  if(!nombre){ alert("Ingresá un nombre"); return; }
  if(neto <= 0){ alert("Ingresá un valor neto mayor a cero"); return; }

  let recId = id;
  if(id){
    APP.precios = APP.precios.map(p => p.id===id ? {...p, nombre, neto, tipo} : p);
  } else {
    recId = nuevoId("V");
    APP.precios.push({ id:recId, nombre, neto, tipo });
  }
  guardarLocal();
  driveSavePrecio(recId);
  cerrarModal();
  render();
}

function eliminarPrecio(id){
  const p = APP.precios.find(x => x.id === id);
  if(!p) return;
  if(!confirm(`¿Borrar el valor "${p.nombre}"? No afecta a los servicios, solo lo saca de la lista.`)) return;
  APP.precios = APP.precios.filter(x => x.id !== id);
  guardarLocal();
  driveDeletePrecio(id);
  render();
}

// Paso intermedio: vincular automáticamente los servicios cuyo valor
// coincide exacto con un precio de la lista, pero que todavía no están vinculados
function vincularServiciosAuto(){
  // Índices separados por tipo: neto → precioId
  const netoHora = {}, netoFijo = {};
  APP.precios.forEach(p => {
    if((p.tipo||"hora")==="fijo") netoFijo[Number(p.neto)] = p.id;
    else netoHora[Number(p.neto)] = p.id;
  });

  let vinculados = 0;
  const paraGuardar = [];
  APP.servicios.forEach(s => {
    if(s.estado !== "activo") return;
    const fac = facDe(s.id);
    if(fac.precioId) return; // ya vinculado
    const esFijo = (fac.tipoContrato||"horas")==="fijo";
    const val = esFijo ? (Number(fac.montoFijo)||0) : (Number(fac.valorHora)||0);
    const pid = esFijo ? netoFijo[val] : netoHora[val];
    if(pid){
      const iFac = APP.facturacion.findIndex(x => x.svcId === s.id);
      if(iFac >= 0){ APP.facturacion[iFac] = {...APP.facturacion[iFac], precioId:pid}; }
      else { APP.facturacion.push({ svcId:s.id, valorHora:esFijo?0:val, montoFijo:esFijo?val:0, precioId:pid, tipoFactura:"A", tipoContrato:esFijo?"fijo":"horas" }); }
      paraGuardar.push(s.id);
      vinculados++;
    }
  });

  if(!vinculados){
    alert("No hay servicios sin vincular que coincidan con un precio de la lista.\n\n(O ya están todos vinculados, o los que quedan tienen valores que no están en la lista — mirá el bloque ámbar.)");
    return;
  }
  guardarLocal();
  render();
  paraGuardar.forEach(id => driveSaveServicio(id));
  alert(`✅ ${vinculados} servicio(s) vinculados automáticamente a su precio de la lista.`);
}

// ============================================================
// AUMENTOS — puntual y general, con simulación e historial
// ============================================================

// Aumento puntual: un precio específico
function abrirAumentoPuntual(id){
  const p = APP.precios.find(x => x.id === id);
  if(!p) return;
  mostrarModalAumento([p], "puntual", `Aumentar "${p.nombre}"`);
}

// Aumento general: todos los precios
function abrirAumentoGeneral(){
  if(!APP.precios.length){ alert("No hay precios en la lista para aumentar."); return; }
  mostrarModalAumento(APP.precios.slice(), "general", "Aumento general a toda la lista");
}

// Modal con simulación: ves cómo quedaría antes de aplicar
function mostrarModalAumento(precios, tipo, titulo){
  const modal = document.getElementById("modal");
  modal.innerHTML = `
    <div class="modal-backdrop" onclick="cerrarModal()"></div>
    <div class="modal-box" style="max-width:560px">
      <div class="modal-title">${titulo}</div>
      <div class="modal-field"><label>Porcentaje de aumento</label>
        <input id="aum-pct" type="number" step="0.1" placeholder="Ej: 10" oninput="simularAumento('${tipo}')">
      </div>
      <div id="aum-preview" style="max-height:320px;overflow-y:auto;margin-bottom:14px"></div>
      <div class="modal-actions">
        <button class="btn" onclick="cerrarModal()">Cancelar</button>
        <button class="btn btn-primary" onclick="aplicarAumento('${tipo}')">Aplicar aumento</button>
      </div>
    </div>`;
  modal.style.display = "flex";
  // Guardar en memoria qué precios entran en este aumento
  AUMENTO_PRECIOS = precios.map(p => p.id);
}

let AUMENTO_PRECIOS = [];

// Un servicio de ejemplo vinculado a un precio (para mostrar impacto)
function servicioEjemploDePrecio(precioId){
  return APP.servicios.find(s => {
    if(s.estado!=="activo") return false;
    return facDe(s.id).precioId === precioId;
  });
}

function simularAumento(tipo){
  const pct = parseFloat(document.getElementById("aum-pct").value)||0;
  const el = document.getElementById("aum-preview");
  if(!el) return;
  if(!pct){ el.innerHTML = `<div style="font-size:12px;color:var(--text3);padding:8px 0">Ingresá un porcentaje para ver la simulación.</div>`; return; }

  const precios = APP.precios.filter(p => AUMENTO_PRECIOS.includes(p.id))
    .sort((a,b)=>(a.nombre||"").localeCompare(b.nombre||"","es"));

  const filas = precios.map(p => {
    const viejo = Number(p.neto)||0;
    const nuevo = Math.round(viejo * (1 + pct/100));
    const svc = servicioEjemploDePrecio(p.id);
    let ejemplo = "";
    if(svc){
      // Impacto con las horas del mes actual
      const subViejo = subtotalPlano(svc.id, APP.mes.y, APP.mes.m);
      // Simular con el nuevo valor (temporalmente)
      const res = resumenPlanilla(svc.id, APP.mes.y, APP.mes.m);
      const subNuevo = nuevo * res.hsSimples + nuevo * 2 * res.hsFeriado;
      ejemplo = `<div style="font-size:10px;color:var(--text3);margin-top:2px">ej: ${svc.nombre} · ${fmtMoneda(subViejo)} → ${fmtMoneda(subNuevo)} (mes actual)</div>`;
    }
    return `<div style="padding:8px 0;border-bottom:0.5px solid var(--border)">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span style="font-weight:500;font-size:13px">${p.nombre}</span>
        <span style="font-family:monospace;font-size:13px">${fmtMoneda(viejo)} → <strong style="color:var(--green-txt)">${fmtMoneda(nuevo)}</strong></span>
      </div>
      ${ejemplo}
    </div>`;
  }).join("");

  el.innerHTML = `<div style="font-size:11px;color:var(--text3);text-transform:uppercase;margin-bottom:4px">Así quedarían ${precios.length} precio(s)</div>${filas}`;
}

function aplicarAumento(tipo){
  const pct = parseFloat(document.getElementById("aum-pct").value)||0;
  if(!pct){ alert("Ingresá un porcentaje"); return; }
  if(!confirm(`¿Aplicar un aumento del ${pct}% a ${AUMENTO_PRECIOS.length} precio(s)? Se propaga a todos los servicios vinculados.`)) return;

  // Guardar el estado anterior de cada precio (para regresión)
  const detalle = [];
  AUMENTO_PRECIOS.forEach(pid => {
    const p = APP.precios.find(x => x.id === pid);
    if(!p) return;
    const viejo = Number(p.neto)||0;
    const nuevo = Math.round(viejo * (1 + pct/100));
    detalle.push({ precioId:pid, nombre:p.nombre, netoAnterior:viejo, netoNuevo:nuevo });
  });

  // Antes de aplicar: enganchar los servicios que están "vinculados por valor"
  // (su valor propio coincide con el precio pero no tenían precioId guardado).
  // Si no, el aumento no los alcanzaría y habría que revincularlos a mano.
  const svcRelink = [];
  detalle.forEach(d => {
    const precio = APP.precios.find(x => x.id === d.precioId);
    const esFijo = !!(precio && (precio.tipo||"hora")==="fijo");
    APP.servicios.forEach(s => {
      if(s.estado !== "activo") return;
      const fac = facDe(s.id);
      if(fac.precioId) return;                                   // ya vinculado de verdad
      const facFijo = (fac.tipoContrato||"horas")==="fijo";
      if(facFijo !== esFijo) return;                             // distinto tipo
      const val = esFijo ? (Number(fac.montoFijo)||0) : (Number(fac.valorHora)||0);
      if(val === d.netoAnterior){
        const i = APP.facturacion.findIndex(x => x.svcId === s.id);
        if(i >= 0) APP.facturacion[i] = {...APP.facturacion[i], precioId:d.precioId};
        else APP.facturacion.push({ svcId:s.id, valorHora:esFijo?0:val, montoFijo:esFijo?val:0, precioId:d.precioId, tipoFactura:"A", tipoContrato:esFijo?"fijo":"horas", periodoFac:"30" });
        if(!svcRelink.includes(s.id)) svcRelink.push(s.id);
      }
    });
  });

  // Aplicar
  const idsAfectados = [];
  detalle.forEach(d => {
    APP.precios = APP.precios.map(p => p.id===d.precioId ? {...p, neto:d.netoNuevo} : p);
    idsAfectados.push(d.precioId);
  });

  // Registrar en el historial
  const aumId = nuevoId("A");
  const registro = {
    id: aumId,
    fecha: hoyISO(),
    tipo,
    pct,
    detalle: JSON.stringify(detalle),
    quien: APP.auth.usuario,
    timestamp: new Date().toISOString(),
    revertido: false,
  };
  APP.aumentos.push(registro);

  guardarLocal();
  driveSaveAumento(aumId);
  idsAfectados.forEach(id => driveSavePrecio(id));
  svcRelink.forEach(id => driveSaveServicio(id));   // persistir los vínculos reenganchados
  cerrarModal();
  render();
  const extra = svcRelink.length ? `\n\nAdemás se vincularon automáticamente ${svcRelink.length} servicio(s) que coincidían por valor y no estaban enganchados.` : "";
  alert(`✅ Aumento del ${pct}% aplicado a ${detalle.length} precio(s). Ya se refleja en los servicios vinculados.${extra}`);
}

// ============================================================
// HISTORIAL DE AUMENTOS + regresión
// ============================================================
function verHistorialAumentos(){
  APP.screen = "aumentos-historial";
  render();
}

function renderHistorialAumentos(){
  const aumentos = APP.aumentos.slice().sort((a,b)=>(b.timestamp||"").localeCompare(a.timestamp||""));

  const filas = aumentos.map(a => {
    let detalle = [];
    try{ detalle = JSON.parse(a.detalle||"[]"); }catch(e){}
    const resumen = detalle.slice(0,3).map(d => `${d.nombre}: ${fmtMoneda(d.netoAnterior)}→${fmtMoneda(d.netoNuevo)}`).join(" · ")
      + (detalle.length>3?` +${detalle.length-3} más`:"");
    return `<tr style="${a.revertido?'opacity:0.5':''}">
      <td style="padding:10px 12px;font-family:monospace;font-size:11px">${(a.fecha||"").split("-").reverse().join("/")}</td>
      <td style="padding:10px 12px;font-size:12px">${a.tipo==="general"?"General":"Puntual"}</td>
      <td style="padding:10px 12px;font-family:monospace;font-size:13px;font-weight:500">+${a.pct}%</td>
      <td style="padding:10px 12px;font-size:11px;color:var(--text3);max-width:280px">${resumen}</td>
      <td style="padding:10px 12px;font-size:11px;color:var(--text2)">${a.quien||"—"}</td>
      <td style="padding:10px 12px;text-align:right">
        ${a.revertido
          ? `<span style="font-size:11px;color:var(--text3)">revertido</span>`
          : `<button class="btn btn-sm" onclick="revertirAumento('${a.id}')" style="color:var(--red-txt)">Deshacer</button>`}
      </td>
    </tr>`;
  }).join("");

  return `<div style="display:flex;align-items:center;gap:10px;margin-bottom:14px">
      <button class="btn btn-sm" onclick="APP.screen='precios';render()">‹ Volver a la lista</button>
      <h2 style="font-size:16px;font-weight:500">Historial de aumentos</h2>
    </div>
    <div class="card"><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:var(--surface2)">
        <th style="text-align:left;padding:9px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Fecha</th>
        <th style="text-align:left;padding:9px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Tipo</th>
        <th style="text-align:left;padding:9px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">%</th>
        <th style="text-align:left;padding:9px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Detalle</th>
        <th style="text-align:left;padding:9px 12px;font-size:10px;color:var(--text3);text-transform:uppercase">Quién</th>
        <th style="padding:9px 12px"></th>
      </tr></thead>
      <tbody>${filas || `<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--text3)">Todavía no se hicieron aumentos.</td></tr>`}</tbody>
    </table></div></div>`;
}

function revertirAumento(id){
  const a = APP.aumentos.find(x => x.id === id);
  if(!a || a.revertido) return;
  let detalle = [];
  try{ detalle = JSON.parse(a.detalle||"[]"); }catch(e){}
  if(!detalle.length){ alert("No hay detalle para revertir este aumento."); return; }
  if(!confirm(`¿Deshacer el aumento del ${a.pct}%? Los ${detalle.length} precio(s) vuelven a su valor anterior, y eso se propaga a los servicios vinculados.`)) return;

  const idsAfectados = [];
  detalle.forEach(d => {
    // Solo restaurar si el precio todavía existe y está en el valor que dejó este aumento
    const p = APP.precios.find(x => x.id === d.precioId);
    if(p){
      APP.precios = APP.precios.map(x => x.id===d.precioId ? {...x, neto:d.netoAnterior} : x);
      idsAfectados.push(d.precioId);
    }
  });

  APP.aumentos = APP.aumentos.map(x => x.id===id ? {...x, revertido:true} : x);
  guardarLocal();
  driveSaveAumento(id);
  idsAfectados.forEach(pid => driveSavePrecio(pid));
  render();
  alert(`✅ Aumento deshecho. ${idsAfectados.length} precio(s) restaurados a su valor anterior.`);
}

function renderConfig(){
  return `
    <div class="card"><div class="card-header"><h3>📥 Importar servicios desde backup</h3></div>
    <div style="padding:18px">
      <p style="font-size:12px;color:var(--text2);margin-bottom:14px">
        Cargá el archivo <strong>CleanIt_Backup_*.json</strong> para importar todos los servicios, operarios y su distribución de una sola vez, adaptados a la estructura nueva.
      </p>
      <div class="hint-box" style="background:var(--amber-bg);border:0.5px solid var(--amber-txt);color:var(--amber-txt);border-radius:var(--radius);padding:10px 12px;font-size:12px;margin-bottom:14px">
        ⚠️ Esto <strong>reemplaza todo</strong> lo que tengas cargado (servicios, operarios, distribución). Los movimientos no se tocan. Usalo una sola vez para la carga inicial.
      </div>
      <input type="file" id="import-file" accept=".json" style="margin-bottom:12px;font-size:13px">
      <br>
      <button class="btn btn-primary" onclick="importarBackup()">Importar backup</button>
      <div id="import-status" style="margin-top:12px;font-size:12px;color:var(--text2)"></div>
    </div></div>

    <div class="card"><div class="card-header"><h3>🔐 Contraseñas de supervisores</h3></div>
    <div style="padding:18px">
      <p style="font-size:12px;color:var(--text2);margin-bottom:14px">Cambiá la contraseña de cada supervisor o jefe.</p>
      ${APP.supervisores.filter(s=>s.estado==="activo").map(s=>`
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;align-items:center;padding:8px 0;border-bottom:0.5px solid var(--border)">
          <div style="font-size:13px"><strong>${s.nombreCompleto}</strong> <span style="font-size:10px;color:var(--text3)">${s.id}</span></div>
          <div style="display:flex;gap:6px">
            <input type="text" id="clave-${s.id}" value="${s.clave||'super2024'}" style="flex:1;padding:6px 10px;border:1px solid var(--border2);border-radius:var(--radius);font-size:12px">
            <button class="btn btn-sm" onclick="cambiarClaveSup('${s.id}')">Guardar</button>
          </div>
        </div>`).join("") || '<span style="color:var(--text3);font-size:12px">No hay supervisores cargados.</span>'}
    </div></div>`;
}

function cambiarClaveSup(id){
  const val = document.getElementById("clave-"+id).value.trim();
  if(val.length < 6){ alert("La contraseña debe tener al menos 6 caracteres"); return; }
  APP.supervisores = APP.supervisores.map(s => s.id===id ? {...s, clave:val} : s);
  guardarLocal();
  driveSaveSupervisor(id);
  alert("✅ Contraseña actualizada");
}

async function importarBackup(){
  const input = document.getElementById("import-file");
  const status = document.getElementById("import-status");
  if(!input.files.length){ alert("Elegí el archivo de backup"); return; }
  if(!confirm("Esto reemplaza todos los servicios, operarios y distribución actuales. ¿Continuar?")) return;

  try{
    const texto = await input.files[0].text();
    const bk = JSON.parse(texto);
    const svcsBk = (bk.servicios||[]).filter(s => s.activo);
    const opsBk  = (bk.operarios||[]).filter(o => o.activo);

    status.textContent = "Procesando...";

    // 1. Operarios → hoja 3 con IDs nuevos. Mapa nombreCompleto → nuevoId
    APP.operarios = [];
    APP.contadores.O = 0;
    const mapaOpNombre = {}; // nombre corto o completo → id nuevo
    opsBk.forEach(o => {
      const id = nuevoIdSilencioso("O");
      APP.operarios.push({ id, nombreCompleto: o.nombreCompleto||o.nombre, jornada: o.jornada||"reducida", estado:"activo" });
      if(o.nombre) mapaOpNombre[o.nombre.trim().toUpperCase()] = id;
      if(o.nombreCompleto) mapaOpNombre[o.nombreCompleto.trim().toUpperCase()] = id;
    });

    // 2. Servicios → hojas 1, 2, 5
    APP.servicios = [];
    APP.facturacion = [];
    APP.distribucion = [];
    APP.contadores.S = 0;

    svcsBk.forEach(s => {
      const svcId = nuevoIdSilencioso("S");
      // Hoja 1
      APP.servicios.push({
        id: svcId, nombre: s.nombre||"", tipo: s.tipo||"Consorcio",
        cuit: s.cuit||"", mail: s.mail||"", razonSocial: s.razonSocial||"",
        supervisorId: "", // los supervisores se reasignan a mano (nombres viejos)
        estado: "activo", fechaBaja:"", motivoBaja:"",
      });
      // Hoja 2
      APP.facturacion.push({
        svcId, valorHora: s.valorHora||0, tipoFactura: s.tipoFactura||"A",
        tipoContrato: s.tipoContrato||"horas", montoFijo: s.montoFijo||0,
      });
      // Hoja 5 — turnos
      let turnos = [];
      if(s.turnos && s.turnos.length){
        turnos = s.turnos.map(t => ({
          id: "T"+svcId+"_"+Math.random().toString(36).slice(2,7),
          nombre: t.nombre||"Turno",
          frecuencia: "semanal",
          dias: t.dias||[1,2,3,4,5],
          entrada: t.entrada||"08:00",
          salida: t.salida||"12:00",
          horarioPorDia: t.horarioPorDia||{},
          operarioId: mapaOpNombre[(t.operario||"").trim().toUpperCase()] || "",
        }));
      } else {
        // Servicio sin turnos → armar uno con los datos base
        turnos = [{
          id: "T"+svcId+"_0",
          nombre: "Turno único",
          frecuencia: "semanal",
          dias: s.dias||[1,2,3,4,5],
          entrada: s.entrada||"08:00",
          salida: s.salida||"12:00",
          operarioId: mapaOpNombre[(s.operario||"").trim().toUpperCase()] || "",
        }];
      }
      APP.distribucion.push({ svcId, turnos });
    });

    guardarLocal();
    status.textContent = `✅ Importados: ${APP.servicios.length} servicios, ${APP.operarios.length} operarios. Subiendo a Drive...`;

    // 3. Subir todo a Drive uno por uno
    let ok=0, fail=0;
    for(const o of APP.operarios){
      try{ await driveSaveOperario(o.id); ok++; }catch(e){ fail++; }
    }
    for(const s of APP.servicios){
      try{ await driveSaveServicio(s.id); ok++; }catch(e){ fail++; }
    }
    status.textContent = `✅ Importación completa. ${APP.servicios.length} servicios y ${APP.operarios.length} operarios cargados y subidos a Drive.`;
    setTimeout(()=>render(), 1500);

  }catch(e){
    status.textContent = "❌ Error: " + e.message;
    console.error(e);
  }
}

// Genera ID sin guardar en cada paso (para bucles de importación)
function nuevoIdSilencioso(pref){
  APP.contadores[pref] = (APP.contadores[pref]||0) + 1;
  const n = String(APP.contadores[pref]).padStart(pref==="M"?4:3, "0");
  return pref + n;
}

function renderLogin(){
  const supsLogin = APP.supervisores
    .filter(s => s.estado === "activo")
    .map(s => `<option value="${s.id}">${s.nombreCompleto}${s.cargo==="jefe"?" (Jefe)":""}</option>`)
    .join("");
  const fijos = Object.entries(USUARIOS_LOGIN)
    .map(([k,u]) => `<option value="${k}">${u.nombre}</option>`)
    .join("");
  return `<div class="login-wrap"><div class="login-box">
    <div class="login-logo">
      <svg width="56" height="56" viewBox="0 0 100 120" fill="none" style="margin-bottom:12px">
        <path d="M50 0 C50 0 8 42 8 72 C8 94 27 112 50 112 C73 112 92 94 92 72 C92 42 50 0 50 0Z" fill="#1877F2"/>
      </svg>
      <div style="font-size:22px;font-weight:600;color:var(--text)">Clean it</div>
      <div style="font-size:12px;color:var(--text3);margin-top:4px">Gestión de servicios</div>
    </div>
    <div class="login-field">
      <label>¿Quién sos?</label>
      <select id="login-usuario">
        ${fijos}
        ${supsLogin}
      </select>
    </div>
    <div class="login-field">
      <label>Contraseña</label>
      <input id="login-clave" type="password" placeholder="Ingresá tu contraseña"
        onkeydown="if(event.key==='Enter')intentarLogin()">
    </div>
    <div class="login-error" id="login-error"></div>
    <button onclick="intentarLogin()" class="btn btn-primary" style="width:100%;justify-content:center;padding:11px">Ingresar</button>
  </div></div>`;
}

// ============================================================
// RENDER PRINCIPAL
// ============================================================
const RENDERERS = {
  servicios: renderServicios,
  "form-svc": renderFormSvc,
  operarios: renderOperarios,
  "planilla-op": renderPlanillaOperario,
  personal: renderPersonal,
  distribucion: renderDistribucion,
  control: renderControl,
  movimientos: renderMovimientos,
  prefac: renderPrefac,
  balance: renderBalance,
  comparativa: renderComparativa,
  cobranzas: renderCobranzas,
  precios: renderPrecios,
  "aumentos-historial": renderHistorialAumentos,
  reclamos: renderReclamos,
  comercial: renderComercial,
  "comercial-bajas": renderComercialBajas,
  bajas: renderBajas,
  config: renderConfig,
};

function render(){
  const sidebar = document.getElementById("sidebar");
  const topbar  = document.getElementById("topbar");
  const content = document.getElementById("content");
  if(!content) return;

  // Sin sesión → login
  if(!APP.auth.perfil){
    sidebar.style.display = "none";
    topbar.style.display = "none";
    content.style.cssText = "position:fixed;inset:0;z-index:500;padding:0;margin:0;background:var(--bg)";
    content.innerHTML = renderLogin();
    return;
  }

  sidebar.style.display = "";
  topbar.style.display = "";
  content.style.cssText = "";

  // Si la pantalla actual no está permitida, ir a la primera permitida
  // (form-svc es sub-pantalla de servicios)
  const subPantallas = { "form-svc":"servicios", "planilla-op":"operarios", "aumentos-historial":"precios" };
  const screenBase = subPantallas[APP.screen] || APP.screen;
  if(!puedeVer(screenBase)){
    const primera = PERMISOS[APP.auth.perfil].screens[0];
    APP.screen = primera;
  }

  renderNav();

  // Perfil en sidebar
  const perfilEl = document.getElementById("sidebar-perfil");
  if(perfilEl) perfilEl.textContent = APP.auth.usuario || "Clean it";

  // Topbar
  const tituloBase = subPantallas[APP.screen] ? SCREENS[subPantallas[APP.screen]].titulo : (SCREENS[APP.screen]?.titulo || "");
  document.getElementById("topbar-title").textContent = tituloBase;
  document.getElementById("topbar-meta").textContent = `${MESES[APP.mes.m]} ${APP.mes.y}`;

  // Contenido
  const renderer = RENDERERS[APP.screen] || renderServicios;
  content.innerHTML = renderer();
}

const MESES = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];

// ============================================================
// FERIADOS ARGENTINA 2026-2027
// ============================================================
const FERIADOS = {
  "2026-01-01":"Año Nuevo","2026-02-16":"Carnaval","2026-02-17":"Carnaval",
  "2026-03-24":"Memoria","2026-04-02":"Malvinas","2026-04-03":"Viernes Santo",
  "2026-05-01":"Trabajador","2026-05-25":"Revolución de Mayo","2026-06-15":"Güemes",
  "2026-06-20":"Belgrano","2026-07-09":"Independencia","2026-08-17":"San Martín",
  "2026-10-12":"Diversidad","2026-11-23":"Soberanía","2026-12-08":"Inmaculada","2026-12-25":"Navidad",
  "2027-01-01":"Año Nuevo","2027-02-15":"Carnaval","2027-02-16":"Carnaval",
  "2027-03-24":"Memoria","2027-03-26":"Viernes Santo","2027-04-02":"Malvinas",
  "2027-05-01":"Trabajador","2027-05-25":"Revolución de Mayo","2027-06-15":"Güemes",
  "2027-06-21":"Belgrano","2027-07-09":"Independencia","2027-08-16":"San Martín",
  "2027-10-11":"Diversidad","2027-11-22":"Soberanía","2027-12-08":"Inmaculada","2027-12-25":"Navidad",
};

function isoFecha(y,m,d){ return `${y}-${String(m+1).padStart(2,"0")}-${String(d).padStart(2,"0")}`; }

// ¿El servicio estuvo activo durante el mes (y,m)? Decide por fechas, no por el estado de hoy,
// para que la prefacturación/Balance de meses pasados conserven lo que operó entonces.
// Regla acordada: un servicio dado de baja SIN fecha de baja queda afuera.
function activoEnMes(svc, y, m){
  const inicioMes = isoFecha(y,m,1);
  const finMes = isoFecha(y,m, new Date(y,m+1,0).getDate());
  const esBaja = svc.estado !== "activo";
  if(esBaja && !svc.fechaBaja) return false;          // baja sin fecha → afuera
  if(svc.fechaInicio && svc.fechaInicio > finMes) return false;  // empezó después del mes
  if(svc.fechaBaja && svc.fechaBaja < inicioMes) return false;   // baja antes del mes
  return true;
}
// Lo mismo para operarios (alta/baja). Baja sin fecha → afuera.
function operarioActivoEnMes(op, y, m){
  const inicioMes = isoFecha(y,m,1);
  const finMes = isoFecha(y,m, new Date(y,m+1,0).getDate());
  const esBaja = op.estado !== "activo";
  if(esBaja && !op.fechaBaja) return false;
  if(op.fechaAlta && op.fechaAlta > finMes) return false;
  if(op.fechaBaja && op.fechaBaja < inicioMes) return false;
  return true;
}
function esFeriado(iso){ return FERIADOS[iso] || null; }
function hoyISO(){ const d=new Date(); return isoFecha(d.getFullYear(),d.getMonth(),d.getDate()); }
function diasDelMes(y,m){
  const total = new Date(y,m+1,0).getDate();
  const out = [];
  for(let d=1; d<=total; d++){
    const fecha = new Date(y,m,d);
    out.push({ d, dw: fecha.getDay(), iso: isoFecha(y,m,d) });
  }
  return out;
}
function hsEntreHorarios(entrada, salida){
  if(!entrada || !salida) return 0;
  const [h1,m1] = entrada.split(":").map(Number);
  const [h2,m2] = salida.split(":").map(Number);
  return Math.max(0, (h2*60+m2 - (h1*60+m1)) / 60);
}

// ============================================================
// ARRANQUE
// ============================================================
document.addEventListener("DOMContentLoaded", async () => {
  pintarBanner("pending");  // cartel del entorno esperado, desde el primer segundo
  cargarLocal();       // primero lo local (rápido)
  restaurarSesion();
  render();
  // Solo traer de Drive si ya hay sesión activa (sesión restaurada).
  // Si está en la pantalla de login, la carga espera a que ingrese
  // para no pisar el usuario/contraseña que está tipeando.
  if(driveActivo() && APP.auth.perfil){
    const ok = await cargarDeDrive();
    if(ok) render();
  }
});
