// Prueba que ninguna marca ni avance se pierda ni se duplique cuando falla la señal o el servidor.
// Usa el código real de src/lib/api/supabase.ts con un servidor simulado: nunca toca Supabase.
// Uso: npm run probar-cola
//      Para ver que las pruebas detectan el error, se corren con el código de otro commit (dentro del proyecto,
//      para que encuentre node_modules):
//      mkdir .antes && git archive 7eafaae src | tar -x -C .antes && node scripts/probar-cola.mjs .antes ; rm -r .antes
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const proyecto = resolve(import.meta.dirname, '..');
const raiz = resolve(process.argv[2] || proyecto);
let fallas = 0;
const ok = (c, m) => { if (c) console.log('✓ ' + m); else { console.error('✗ ' + m); fallas++; } };

// ---------------------------------------------------------------- Un celular de mentira
const RAPIDO = 40;   // las esperas duran 40 veces menos (25 s de límite → 0.6 s)
const esperaReal = globalThis.setTimeout;
globalThis.setTimeout = (f, ms = 0, ...a) => esperaReal(f, ms / RAPIDO, ...a);
const intervaloReal = globalThis.setInterval;
globalThis.setInterval = (f, ms = 0, ...a) => { const id = intervaloReal(f, ms, ...a); id.unref?.(); return id; };
const pausa = (ms) => new Promise((r) => esperaReal(r, ms));

let conSenal = true;
const locksNode = globalThis.navigator?.locks;
const definir = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
definir('navigator', { get onLine() { return conSenal; }, locks: locksNode, userAgent: 'prueba' });
const almacen = new Map();
definir('localStorage', { getItem: (k) => almacen.get(k) ?? null, setItem: (k, v) => { almacen.set(k, String(v)); }, removeItem: (k) => { almacen.delete(k); } });
definir('window', globalThis);
definir('document', { visibilityState: 'visible', hidden: false, addEventListener() {}, removeEventListener() {} });
definir('location', { href: 'http://prueba.localhost/', origin: 'http://prueba.localhost', pathname: '/', search: '', hash: '' });
globalThis.addEventListener ||= () => {}; globalThis.removeEventListener ||= () => {};
const disco = (globalThis.__disco ??= new Map());

// ---------------------------------------------------------------- El servidor de mentira (Supabase)
const srv = {
  marcas: new Map(), avances: new Map(), fotos: new Set(), llamadas: [],
  rpc: 'ok',          // ok | 503 | perdida (la base guarda pero la respuesta no llega) | colgado | lento
  fotoMala: null,     // ruta de foto que el almacenamiento rechaza por pesada (413)
  rostroMalo: false,  // app_marcar responde «el rostro no coincide»
  perfilNulo: false,  // app_perfil no encuentra al trabajador (lo dieron de baja)
};
function reiniciar() {
  srv.marcas.clear(); srv.avances.clear(); srv.fotos.clear(); srv.llamadas.length = 0;
  srv.rpc = 'ok'; srv.fotoMala = null; srv.rostroMalo = false; srv.perfilNulo = false;
  disco.clear(); conSenal = true; globalThis.__discoLleno = false;
}
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const TIPOS = ['entrada', 'salida_refrigerio', 'regreso_refrigerio', 'salida'];

function appMarcar(a) {
  if (a.p_id && srv.marcas.has(a.p_id)) {
    const m = srv.marcas.get(a.p_id);
    return m.trabajador_id === a.p_trabajador ? { ok: true, repetido: true, marcacion: m, mensaje: 'ya estaba' } : { ok: false, mensaje: 'no corresponde' };
  }
  if (srv.rostroMalo) return { ok: false, motivo: 'rostro_no_coincide', mensaje: 'El rostro no coincide con el trabajador registrado.' };
  const hechas = [...srv.marcas.values()].filter((m) => m.trabajador_id === a.p_trabajador).length;
  if (hechas >= 4) return { ok: false, motivo: 'jornada_completa', mensaje: 'Ya registraste tus 4 marcas de hoy.' };
  const m = { id: a.p_id || crypto.randomUUID(), trabajador_id: a.p_trabajador, tipo: TIPOS[hechas], foto: a.p_foto, sin_conexion: a.p_sin_conexion, hora_dispositivo: a.p_hora_dispositivo };
  srv.marcas.set(m.id, m);
  return { ok: true, marcacion: m, mensaje: `${m.tipo} registrada` };
}
function appPerfil(a) {
  if (srv.perfilNulo || a.p_dni !== '40000001') return null;
  return {
    trabajador: { id: T, empresa_id: 'e1', dni: a.p_dni, nombres: 'Prueba', apellidos: 'Uno', tiene_rostro: true },
    empresa: { id: 'e1', nombre_corto: 'Empresa' }, obra: { id: 'o1', nombre: 'Obra' }, pareja: null, contrato: null, adendas: [],
    marcas_hoy: [...srv.marcas.values()].filter((m) => m.trabajador_id === T), avances_hoy: [], config: {},
  };
}
function appAvance(a) {
  if (srv.avances.has(a.p_id)) return { ok: true, repetido: true, avance: srv.avances.get(a.p_id), mensaje: 'ya estaba' };
  const v = { id: a.p_id, trabajador_id: a.p_trabajador, etapa: a.p_etapa, fotos: a.p_fotos };
  srv.avances.set(v.id, v);
  return { ok: true, avance: v, mensaje: 'Avance registrado' };
}

globalThis.fetch = async (entrada, init = {}) => {
  const url = String(entrada?.url ?? entrada);
  const foto = url.match(/\/storage\/v1\/object\/evidencias\/(.+)$/);
  if (foto) {
    const ruta = decodeURIComponent(foto[1]);
    srv.llamadas.push('foto ' + ruta);
    if (ruta === srv.fotoMala) return json({ statusCode: '413', error: 'Payload too large', message: 'The object exceeded the maximum allowed size' }, 413);
    if (srv.fotos.has(ruta)) return json({ statusCode: '409', error: 'Duplicate', message: 'The resource already exists' }, 400);
    srv.fotos.add(ruta);
    return json({ Key: 'evidencias/' + ruta, Id: crypto.randomUUID() });
  }
  const rpc = url.match(/\/rest\/v1\/rpc\/(\w+)/);
  if (rpc) {
    const args = JSON.parse(init.body || '{}');
    srv.llamadas.push(rpc[1]);
    const responder = () => rpc[1] === 'app_marcar' ? appMarcar(args) : rpc[1] === 'app_registrar_avance' ? appAvance(args) : rpc[1] === 'app_perfil' ? appPerfil(args) : {};
    if (srv.rpc === '503') return new Response('upstream connect error or disconnect/reset before headers', { status: 503 });
    if (srv.rpc === 'colgado') return new Promise(() => {});
    if (srv.rpc === 'perdida') { responder(); throw new TypeError('Failed to fetch'); }
    if (srv.rpc === 'lento') await pausa(150);
    return json(responder());
  }
  return json({});   // sesión, configuración y lo demás que no se prueba aquí
};

// ---------------------------------------------------------------- El código real de la app
const { createServer } = await import(pathToFileURL(resolve(proyecto, 'node_modules/vite/dist/node/index.js')).href);
const vite = await createServer({
  root: raiz, configFile: false, logLevel: 'error', appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
  resolve: { alias: { 'idb-keyval': resolve(proyecto, 'scripts/simulado/idb-keyval.mjs') } },
});
const { crearApiSupabase } = await vite.ssrLoadModule('/src/lib/api/supabase.ts');
const api = crearApiSupabase('https://simulado.supabase.co', 'clave-publica-de-prueba');

const T = '7a000000-0000-4000-8000-000000000001';
let n = 0;
const solicitud = (extra = {}) => ({
  id: `5e000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  trabajador_id: T, dispositivo_id: 'cel-1', hora_dispositivo: new Date(Date.now() - 60000).toISOString(),
  captura: { embedding: [0.1, 0.2], foto: 'data:image/jpeg;base64,/9j/4AAQ', real: 0.9, vida: 0.9, reto_superado: true },
  ubic_captura: { lat: -12.1, lng: -77.03, precision: 10 }, ubic_subida: null, sin_conexion: false, ...extra,
});
const cola = (clave = 'reap-cola-marcas') => disco.get(clave) || [];
async function escenario(nombre, fn) {
  reiniciar();
  const limite = new Promise((_, mal) => esperaReal(() => mal(new Error('se quedó esperando más de 10 s')), 10000));
  try { await Promise.race([fn(), limite]); } catch (e) { ok(false, `${nombre}: ${e?.message || e}`); }
}

// ---------------------------------------------------------------- Escenarios
await escenario('503', async () => {
  srv.rpc = '503';
  const r = await api.marcar(solicitud());
  ok(r.motivo === 'en_cola' && cola().length === 1 && srv.marcas.size === 0, 'servidor caído (503) al marcar: la marca queda guardada en el celular');
  srv.rpc = 'ok';
  const enviados = await api.enviarPendientes();
  const [m] = srv.marcas.values();
  ok(enviados === 1 && cola().length === 0 && srv.marcas.size === 1 && m?.sin_conexion === true, 'al volver el servidor se envía sola, con la hora en que se tomó');
});

await escenario('perdida', async () => {
  srv.rpc = 'perdida';
  const r = await api.marcar(solicitud());
  ok(r.motivo === 'en_cola' && cola().length === 1, 'la base guardó pero la respuesta no llegó: la marca sigue en el celular');
  srv.rpc = 'ok';
  await api.enviarPendientes();
  ok(srv.marcas.size === 1 && [...srv.marcas.values()][0].tipo === 'entrada' && cola().length === 0,
    'al reenviarla no se duplica ni se vuelve «salida a refrigerio»');
});

await escenario('colgado', async () => {
  srv.rpc = 'colgado';
  const inicio = Date.now();
  const r = await api.marcar(solicitud());
  ok(r.motivo === 'en_cola' && cola().length === 1 && Date.now() - inicio < 5000, 'servidor colgado: la pantalla no se queda esperando y la marca queda guardada');
});

await escenario('reenvio-503', async () => {
  conSenal = false;
  await api.marcar(solicitud());
  conSenal = true;
  srv.rpc = '503';
  const enviados = await api.enviarPendientes();
  ok(enviados === 0 && cola().length === 1 && cola()[0].intentos === 1 && !cola()[0].rechazo, 'si al reenviar el servidor falla (503), la marca no se borra');
});

await escenario('rechazo', async () => {
  conSenal = false;
  await api.marcar(solicitud());
  conSenal = true;
  srv.rostroMalo = true;
  await api.enviarPendientes();
  const rech = await api.marcasRechazadas(T);
  ok(rech.length === 1 && /rostro/.test(rech[0].rechazo) && (await api.pendientesSinConexion()) === 0,
    'si el servidor la rechaza (rostro), se aparta y se avisa fijo; no cuenta como pendiente');
  const llamadas = srv.llamadas.length;
  await api.enviarPendientes();
  ok(srv.llamadas.length === llamadas, 'lo rechazado no se reenvía solo');
  await api.descartarMarcaRechazada(rech[0].id);
  ok(cola().length === 0, '«Entendido» la quita del celular');
});

await escenario('durante', async () => {
  conSenal = false;
  await api.marcar(solicitud());
  conSenal = true;
  srv.rpc = 'lento';
  const envio = api.enviarPendientes();
  await pausa(20);
  conSenal = false;
  const r = await api.marcar(solicitud());   // marca nueva mientras se envía la anterior
  await envio;
  conSenal = true;
  ok(r.motivo === 'en_cola' && cola().length === 1, 'una marca hecha durante un envío no se pierde');
  srv.rpc = 'ok';
  await api.enviarPendientes();
  ok(srv.marcas.size === 2 && cola().length === 0, 'y después se envía');
});

await escenario('dos-a-la-vez', async () => {
  conSenal = false;
  await api.marcar(solicitud()); await api.marcar(solicitud());
  conSenal = true;
  srv.rpc = 'lento';
  const [a, b] = await Promise.all([api.enviarPendientes(), api.enviarPendientes()]);
  const llamadas = srv.llamadas.filter((x) => x === 'app_marcar').length;
  ok(a + b === 2 && srv.marcas.size === 2 && llamadas === 2 && cola().length === 0, `dos envíos a la vez: cada marca se envía una vez (${llamadas} envíos)`);
});

await escenario('cola-vieja', async () => {
  const vieja = solicitud(); const idViejo = '5e000000-0000-4000-8000-0000000000ff';
  delete vieja.id;
  disco.set('reap-cola-marcas', [{ id: idViejo, req: { ...vieja, sin_conexion: true } }]);   // como la guardaba la versión anterior
  const enviados = await api.enviarPendientes();
  ok(enviados === 1 && srv.marcas.has(idViejo) && cola().length === 0, 'las marcas guardadas por la versión anterior también se envían');
});

await escenario('foto-pesada', async () => {
  conSenal = false;
  const a = solicitud(); const b = solicitud();
  await api.marcar(a); await api.marcar(b);
  conSenal = true;
  srv.fotoMala = `marcas/${new Date(a.hora_dispositivo).toLocaleDateString('en-CA', { timeZone: 'America/Lima' })}/${a.id}.jpg`;
  await api.enviarPendientes();
  ok(srv.marcas.size === 1 && srv.marcas.has(b.id) && cola().length === 1 && !!cola()[0].rechazo, 'una foto que el servidor rechaza se aparta y no traba las demás');
});

await escenario('foto-repetida', async () => {
  srv.rpc = 'perdida';
  await api.marcar(solicitud());
  srv.rpc = 'ok';
  await api.enviarPendientes();
  ok(srv.fotos.size === 1 && srv.marcas.size === 1, 'al reenviar, la foto no se sube dos veces');
});

await escenario('sin-senal', async () => {
  conSenal = false;
  const r = await api.marcar(solicitud());
  ok(r.motivo === 'en_cola' && srv.llamadas.length === 0 && (await api.pendientesSinConexion()) === 1, 'sin señal: se guarda sin intentar enviar');
});

await escenario('disco-lleno', async () => {
  globalThis.__discoLleno = true;
  const r1 = await api.marcar(solicitud());
  ok(r1.ok && srv.marcas.size === 1, 'si el celular no puede guardar pero hay señal, la marca igual se envía');
  conSenal = false;
  const r2 = await api.marcar(solicitud());
  ok(!r2.ok && r2.motivo !== 'en_cola' && /no pudo guardar/.test(r2.mensaje), 'si tampoco hay señal, lo dice claro (no promete enviarla)');
});

await escenario('solo-avances', async () => {
  srv.rpc = '503';
  const r = await api.registrarAvance({ id: '5a000000-0000-4000-8000-000000000001', trabajador_id: T, etapa: 'Guías', descripcion: 'Instalamos guías.', fotos: [], hora_dispositivo: new Date().toISOString(), ubicacion: null });
  ok(r.en_cola && cola('reap-cola-avances').length === 1, 'avance con el servidor caído: queda guardado');
  srv.rpc = 'ok';
  const enviados = await api.enviarPendientes();
  ok(enviados === 1 && srv.avances.size === 1 && cola('reap-cola-avances').length === 0, 'sin marcas pendientes, los avances igual se envían');
});

// ---------------------------------------------------------------- Abrir la app sin señal
const abrir = () => api.perfil('e1', '40000001');
const falla = (p) => p.then(() => false, () => true);

await escenario('abrir-sin-datos', async () => {
  conSenal = false;
  ok(await falla(abrir()), 'sin señal y sin datos guardados en el celular: avisa (no se queda cargando)');
});

await escenario('abrir-sin-senal', async () => {
  const enLinea = await abrir();
  ok(enLinea && !enLinea.sin_senal_desde, 'con señal: trae los datos del servidor');
  conSenal = false;
  const llamadas = srv.llamadas.length;
  const p = await abrir();
  ok(p?.trabajador.id === T && !!p.sin_senal_desde && srv.llamadas.length === llamadas, 'sin señal: abre con los datos guardados en el celular');
  ok(await falla(api.perfil('e1', '40000002')), 'sin señal, otro DNI: no abre con datos ajenos');
});

await escenario('abrir-colgado', async () => {
  await abrir();
  srv.rpc = 'colgado';
  const p = await abrir();
  ok(!!p?.sin_senal_desde, 'servidor colgado: abre con lo guardado en vez de quedarse cargando');
});

await escenario('por-enviar', async () => {
  await abrir();
  conSenal = false;
  await api.marcar(solicitud());
  const p1 = await abrir();
  ok(p1.marcas_hoy.length === 1 && p1.marcas_hoy[0].tipo === 'entrada' && p1.marcas_hoy[0].pendiente, 'la entrada guardada sin señal se ve como hecha («por enviar»)');
  await api.marcar(solicitud());
  const p2 = await abrir();
  ok(p2.marcas_hoy.map((m) => m.tipo).join() === 'entrada,salida_refrigerio', 'la siguiente marca sin señal es la salida a refrigerio, no otra entrada');
  conSenal = true;
  await api.enviarPendientes();
  const p3 = await abrir();
  ok(p3.marcas_hoy.length === 2 && !p3.marcas_hoy.some((m) => m.pendiente) && [...srv.marcas.values()].map((m) => m.tipo).join() === 'entrada,salida_refrigerio',
    'al volver la señal quedan las mismas dos marcas, ya enviadas');
});

await escenario('por-enviar-sin-duplicar', async () => {
  const s = solicitud();
  await api.marcar(s);                                               // llega al servidor
  disco.set('reap-cola-marcas', [{ req: { ...s, sin_conexion: true }, intentos: 0 }]);   // y aún figura en el celular
  const p = await abrir();
  ok(p.marcas_hoy.length === 1, 'una marca que ya llegó no se cuenta dos veces');
});

await escenario('dia-anterior', async () => {
  await api.marcar(solicitud());
  await abrir();
  const g = disco.get('reap-perfil-trabajador');
  disco.set('reap-perfil-trabajador', { ...g, guardado_at: new Date(Date.now() - 26 * 3600e3).toISOString() });
  conSenal = false;
  const p = await abrir();
  ok(p.marcas_hoy.length === 0, 'datos guardados ayer: hoy empieza sin marcas (no arrastra las de ayer)');
});

await escenario('salir', async () => {
  await abrir();
  conSenal = false;
  await api.marcar(solicitud());
  await api.olvidarPerfilGuardado();
  ok(await falla(abrir()) && cola().length === 1, 'al salir se borran los datos del celular, pero la marca por enviar se queda');
});

await escenario('baja', async () => {
  await abrir();
  srv.perfilNulo = true;
  ok((await abrir()) === null && !disco.has('reap-perfil-trabajador'), 'si lo dieron de baja, se borran sus datos del celular');
});

await vite.close();
console.log(fallas ? `\n${fallas} prueba(s) fallaron` : '\nTODO OK');
process.exit(fallas ? 1 : 0);
