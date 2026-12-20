// MODO EN VIVO con Supabase (PostgreSQL en la nube).
// - El celular nunca recibe plantillas biométricas: la comparación facial se hace dentro de la base
//   de datos (función app_marcar), igual que la hora oficial y la geocerca.
// - Si no hay señal, la marca se guarda en el celular y se envía sola al volver la conexión.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { del, get, set } from 'idb-keyval';
import type { Api, MarcaRechazada, SolicitudFirma } from './tipos';
import type {
  Adenda, AprobacionHE, Alerta, Avance, Config, Contrato, Empresa, EventoTiempoReal, Marcacion, Obra, PerfilTrabajador,
  ResultadoAvance, ResultadoMarca, Snapshot, SolicitudAvance, SolicitudMarca, Trabajador, Ubicacion,
} from '../types';
import { CONFIG_INICIAL } from '../types';
import { generarDemo } from '../seed';
import { fechaLima, isoDesdeLima } from '../tiempo';
import { codigoAlta, uuid } from '../util';
import { obtenerUbicacion } from '../geo';
import { siguienteMarca } from '../horas';
import { conLimite, crearCola, esRechazoPorDatos, sinSenal, textoError, type EnCola } from './cola';

const COLUMNAS_TRABAJADOR =
  'id,empresa_id,dni,nombres,apellidos,cargo,telefono,obra_id,pareja_id,remuneracion,codigo_alta,enrolado_at,tiene_rostro,foto_enrolamiento,dispositivo_id,consentimiento_at,activo,demo';

type MarcaConId = SolicitudMarca & { id: string };

// Cola de marcas. Las guardadas por la versión anterior de la app ({ id, req }) se leen igual.
const colaMarcas = crearCola<MarcaConId>('reap-cola-marcas', (x) => {
  const v = x as EnCola<MarcaConId> & { id?: string };
  if (typeof v.intentos === 'number') return v;
  return { req: { ...v.req, id: v.req.id || v.id!, sin_conexion: true }, intentos: 0 };
});
const colaAvances = crearCola<SolicitudAvance>('reap-cola-avances');

// Último perfil del trabajador: con él la app abre aunque no haya señal. Se borra al salir.
const CLAVE_PERFIL = 'reap-perfil-trabajador';
interface PerfilGuardado { clave: string; guardado_at: string; perfil: PerfilTrabajador; }

/** Las marcas que siguen en el celular se muestran como hechas («por enviar»), para que nadie marque dos veces lo mismo.
 *  El tipo se calcula igual que en app_marcar: la siguiente marca del día, en el orden en que se tomaron. */
async function conMarcasPorEnviar(perfil: PerfilTrabajador): Promise<PerfilTrabajador> {
  const hoy = fechaLima();
  const cola = await colaMarcas.leer().catch(() => [] as EnCola<MarcaConId>[]);
  const propias = cola
    .filter((x) => !x.rechazo && x.req.trabajador_id === perfil.trabajador.id && fechaLima(x.req.hora_dispositivo) === hoy && !perfil.marcas_hoy.some((m) => m.id === x.req.id))
    .sort((a, b) => a.req.hora_dispositivo.localeCompare(b.req.hora_dispositivo));
  if (!propias.length) return perfil;
  const marcas = [...perfil.marcas_hoy];
  for (const { req } of propias) {
    const tipo = siguienteMarca(marcas);
    if (!tipo) break;
    marcas.push({
      id: req.id, trabajador_id: req.trabajador_id, empresa_id: perfil.trabajador.empresa_id, obra_id: perfil.obra?.id ?? null, tipo,
      hora_marca: req.hora_dispositivo, hora_servidor: req.hora_dispositivo, hora_dispositivo: req.hora_dispositivo,
      lat_captura: req.ubic_captura?.lat ?? null, lng_captura: req.ubic_captura?.lng ?? null, prec_captura: req.ubic_captura?.precision ?? null,
      lat_subida: null, lng_subida: null, prec_subida: null, distancia_m: null, dentro_obra: null, similitud: null, vida: req.captura.vida,
      foto: null, dispositivo_id: req.dispositivo_id, dispositivo_distinto: false, sin_conexion: true, estado: 'valida', observaciones: [], pendiente: true,
    });
  }
  return { ...perfil, marcas_hoy: marcas };
}

function dataUrlABlob(dataUrl: string): Blob {
  const [cab, b64] = dataUrl.split(',');
  const mime = cab.match(/data:(.*?);/)?.[1] || 'image/jpeg';
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}


export function crearApiSupabase(url: string, clave: string): Api {
  const sb: SupabaseClient = createClient(url, clave, { auth: { persistSession: true, storageKey: 'reap-sesion-admin' } });
  const cacheUrls = new Map<string, { url: string; vence: number }>();

  async function subirFoto(carpeta: string, dataUrl: string): Promise<string> {
    const ruta = `${carpeta}/${fechaLima()}/${uuid()}.jpg`;
    const { error } = await sb.storage.from('evidencias').upload(ruta, dataUrlABlob(dataUrl), { contentType: 'image/jpeg', upsert: false });
    if (error) throw error;
    return ruta;
  }

  async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await sb.rpc(fn, args);
    if (error) throw error;
    return data as T;
  }

  /** Trae todas las filas (Supabase devuelve máximo 1000 por consulta). */
  async function todo<T>(tabla: string, columnas = '*', filtro?: (q: any) => any): Promise<T[]> {
    const out: T[] = [];
    for (let desde = 0; ; desde += 1000) {
      let q = sb.from(tabla).select(columnas).range(desde, desde + 999);
      if (filtro) q = filtro(q);
      const { data, error } = await q;
      if (error) throw error;
      out.push(...((data || []) as T[]));
      if (!data || data.length < 1000) break;
    }
    return out;
  }



  async function enviarMarca(req: MarcaConId): Promise<ResultadoMarca> {
    let foto = req.captura.foto;
    if (foto.startsWith('data:')) {
      const ruta = `marcas/${fechaLima(req.hora_dispositivo)}/${req.id}.jpg`;   // ruta fija: reenviar no duplica la foto
      await subirFotoEn(ruta, foto);
      foto = ruta;
    }
    return conLimite(rpc<ResultadoMarca>('app_marcar', {
      p_trabajador: req.trabajador_id,
      p_embedding: req.captura.embedding,
      p_real: req.captura.real,
      p_vida: req.captura.vida,
      p_reto: req.captura.reto_superado,
      p_foto: foto,
      p_dispositivo: req.dispositivo_id,
      p_hora_dispositivo: req.hora_dispositivo,
      p_lat_cap: req.ubic_captura?.lat ?? null,
      p_lng_cap: req.ubic_captura?.lng ?? null,
      p_prec_cap: req.ubic_captura?.precision ?? null,
      p_lat_sub: req.ubic_subida?.lat ?? null,
      p_lng_sub: req.ubic_subida?.lng ?? null,
      p_prec_sub: req.ubic_subida?.precision ?? null,
      p_sin_conexion: req.sin_conexion,
      p_id: req.id,
    }), 25000);
  }

  async function subirFotoEn(ruta: string, dataUrl: string) {
    const { error } = await conLimite(sb.storage.from('evidencias').upload(ruta, dataUrlABlob(dataUrl), { contentType: 'image/jpeg', upsert: false }), 30000);
    // Si ya existe, es un reenvío de la misma foto: está bien
    if (error && !/exist|duplicate/i.test(String(error.message)) && String((error as { statusCode?: string }).statusCode) !== '409') throw error;
  }

  async function enviarAvance(req: SolicitudAvance, sinConexion: boolean): Promise<ResultadoAvance> {
    const dia = fechaLima(req.hora_dispositivo);
    const rutas: string[] = [];
    for (let i = 0; i < req.fotos.length; i++) {
      const foto = req.fotos[i];
      if (!foto.startsWith('data:')) { rutas.push(foto); continue; }
      const ruta = `avances/${dia}/${req.id}-${i + 1}.jpg`;   // ruta fija: reenviar no duplica la foto
      await subirFotoEn(ruta, foto);
      rutas.push(ruta);
    }
    return conLimite(rpc<ResultadoAvance>('app_registrar_avance', {
      p_id: req.id, p_trabajador: req.trabajador_id, p_etapa: req.etapa, p_descripcion: req.descripcion,
      p_fotos: rutas, p_hora_dispositivo: req.hora_dispositivo,
      p_lat: req.ubicacion?.lat ?? null, p_lng: req.ubicacion?.lng ?? null, p_prec: req.ubicacion?.precision ?? null,
      p_sin_conexion: sinConexion,
    }), 25000);
  }

  /** Envía las marcas guardadas en el celular, con la hora en que se tomaron. Devuelve cuántas llegaron. */
  function enviarMarcasEnCola(): Promise<number> {
    let ubicSubida: Ubicacion | null | undefined;   // dónde está el celular al subirlas (se pide una sola vez)
    return colaMarcas.enviar(async (req) => {
      if (ubicSubida === undefined) {
        try { ubicSubida = await obtenerUbicacion({ maxEdadMs: 60000, timeoutMs: 8000 }); } catch { ubicSubida = null; }
      }
      return enviarMarca({ ...req, ubic_subida: ubicSubida, sin_conexion: true });
    });
  }

  /** Envía los avances guardados en el celular. Devuelve cuántos llegaron. */
  const enviarAvancesEnCola = () => colaAvances.enviar((req) => enviarAvance(req, true));

  const api: Api = {
    modo: 'supabase',

    async empresas() {
      const { data, error } = await sb.from('empresas').select('*').order('nombre');
      if (error) throw error;
      return data as Empresa[];
    },

    async perfil(empresaId, dni) {
      const clave = `${empresaId}|${dni.trim()}`;
      let p: PerfilTrabajador | null;
      try {
        if (sinSenal()) throw new Error('Sin señal');
        p = await conLimite(rpc<PerfilTrabajador | null>('app_perfil', { p_empresa: empresaId, p_dni: dni.trim() }), 15000);
      } catch (e) {
        if (esRechazoPorDatos(e)) throw e;
        // Sin señal o el servidor no responde: se abre con lo último guardado en este celular
        const g = await get<PerfilGuardado>(CLAVE_PERFIL).catch(() => undefined);
        if (!g || g.clave !== clave) throw e;
        const deHoy = fechaLima(g.guardado_at) === fechaLima();
        return conMarcasPorEnviar({
          ...g.perfil, sin_senal_desde: g.guardado_at,
          marcas_hoy: deHoy ? g.perfil.marcas_hoy : [], avances_hoy: deHoy ? g.perfil.avances_hoy : [],
        });
      }
      if (!p) { await del(CLAVE_PERFIL).catch(() => {}); return null; }
      const perfil = { ...p, config: { ...CONFIG_INICIAL, ...(p.config || {}) } };
      await set(CLAVE_PERFIL, { clave, guardado_at: new Date().toISOString(), perfil } satisfies PerfilGuardado).catch(() => {});
      return conMarcasPorEnviar(perfil);
    },

    async enrolar(trabajadorId, codigo, captura, dispositivoId) {
      const foto = await subirFoto('rostros', captura.foto);
      return rpc('app_enrolar', { p_trabajador: trabajadorId, p_codigo: codigo.trim(), p_embedding: captura.embedding, p_foto: foto, p_dispositivo: dispositivoId });
    },

    async marcar(solicitud) {
      const req: MarcaConId = { ...solicitud, id: solicitud.id || uuid() };
      // Primero en el celular. Si desde la cola sale después, va como «sin conexión»: cuenta la hora en que se tomó.
      let guardada = true;
      try { await colaMarcas.guardar({ ...req, sin_conexion: true }, true); } catch { guardada = false; }
      const enCola = (mensaje: string): ResultadoMarca => guardada
        ? { ok: false, motivo: 'en_cola', mensaje }
        : { ok: false, mensaje: 'No hay conexión con el servidor y el celular no pudo guardar la marca. Vuelve a intentarlo en un momento.' };
      if (sinSenal()) {
        if (guardada) await colaMarcas.soltar(req.id).catch(() => {});
        return enCola('Sin señal: tu marca quedó guardada en el celular y se enviará sola cuando vuelva la conexión.');
      }
      try {
        const r = await enviarMarca(req);
        if (guardada) await colaMarcas.quitar(req.id).catch(() => {});   // el servidor respondió: el resultado se ve en pantalla
        return r;
      } catch (e) {
        if (esRechazoPorDatos(e)) {
          if (guardada) await colaMarcas.quitar(req.id).catch(() => {});
          return { ok: false, mensaje: 'El servidor no aceptó la marca: ' + textoError(e) };
        }
        if (guardada) await colaMarcas.soltar(req.id).catch(() => {});
        return enCola('No hubo respuesta del servidor: tu marca quedó guardada en el celular y se enviará sola.');
      }
    },

    async marcasRechazadas(trabajadorId) {
      return (await colaMarcas.leer())
        .filter((x) => x.rechazo && x.req.trabajador_id === trabajadorId)
        .map((x): MarcaRechazada => ({ id: x.req.id, hora_dispositivo: x.req.hora_dispositivo, rechazo: x.rechazo! }));
    },

    async descartarMarcaRechazada(id) { await colaMarcas.quitar(id); },
    async olvidarPerfilGuardado() { await del(CLAVE_PERFIL); },

    async registrarAvance(req) {
      let guardado = true;
      try { await colaAvances.guardar(req, true); } catch { guardado = false; }   // primero en el celular
      const enCola = (mensaje: string): ResultadoAvance => guardado
        ? { ok: true, en_cola: true, mensaje }
        : { ok: false, mensaje: 'No hay conexión con el servidor y el celular no pudo guardar el avance. Vuelve a intentarlo en un momento.' };
      if (sinSenal()) {
        if (guardado) await colaAvances.soltar(req.id).catch(() => {});
        return enCola('Sin señal: tu avance quedó guardado en el celular y se enviará solo cuando vuelva la conexión.');
      }
      try {
        const r = await enviarAvance(req, false);
        if (guardado) await colaAvances.quitar(req.id).catch(() => {});   // llegó, o el servidor dijo que no es válido (el formulario muestra el motivo)
        return r;
      } catch (e) {
        if (esRechazoPorDatos(e)) {
          if (guardado) await colaAvances.quitar(req.id).catch(() => {});
          return { ok: false, mensaje: 'El servidor no aceptó el avance: ' + textoError(e) };
        }
        if (guardado) await colaAvances.soltar(req.id).catch(() => {});
        return enCola('No hubo respuesta del servidor: tu avance quedó guardado en el celular y se enviará solo.');
      }
    },

    async avancesPendientes(trabajadorId) {
      return (await colaAvances.leer()).filter((x) => x.req.trabajador_id === trabajadorId).map((x) => ({ ...x.req, rechazo: x.rechazo }));
    },

    async descartarAvancePendiente(id) { await colaAvances.quitar(id); },

    async pendientesSinConexion() {
      const [m, a] = await Promise.all([colaMarcas.leer(), colaAvances.leer()]);
      return m.filter((x) => !x.rechazo).length + a.filter((x) => !x.rechazo).length;
    },

    async enviarPendientes() {
      if (sinSenal()) return 0;
      // Cada cola por su lado: si una no tiene nada (o se traba), la otra igual se envía
      const [m, a] = await Promise.all([enviarMarcasEnCola().catch(() => 0), enviarAvancesEnCola().catch(() => 0)]);
      return m + a;
    },

    async historial(trabajadorId, desde) {
      return rpc('app_historial', { p_trabajador: trabajadorId, p_desde: desde });
    },

    async verAdenda(trabajadorId, adendaId) {
      await rpc('app_ver_adenda', { p_trabajador: trabajadorId, p_adenda: adendaId });
    },

    async firmarAdenda(req: SolicitudFirma) {
      const foto = await subirFoto('firmas', req.captura.foto);
      return rpc('app_firmar_adenda', {
        p_trabajador: req.trabajador_id, p_adenda: req.adenda_id, p_embedding: req.captura.embedding,
        p_real: req.captura.real, p_vida: req.captura.vida, p_reto: req.captura.reto_superado, p_foto: foto,
        p_lat: req.ubicacion?.lat ?? null, p_lng: req.ubicacion?.lng ?? null, p_dispositivo: req.dispositivo_id,
      });
    },

    // ---------- Admin
    async sesionAdmin() {
      const { data } = await sb.auth.getSession();
      return data.session ? { email: data.session.user.email || '' } : null;
    },
    async ingresarAdmin(email, clave) {
      const { error } = await sb.auth.signInWithPassword({ email, password: clave });
      return error ? { ok: false, mensaje: 'Correo o contraseña incorrectos.' } : { ok: true, mensaje: 'Bienvenido' };
    },
    async salirAdmin() { await sb.auth.signOut(); },

    async snapshot(desde) {
      const desdeIso = isoDesdeLima(desde, '00:00');
      const [empresas, obras, trabajadores, contratos, adendas, marcaciones, alertas, aprobaciones, avances, cfg] = await Promise.all([
        todo<Empresa>('empresas'),
        todo<Obra>('obras'),
        todo<Trabajador>('trabajadores', COLUMNAS_TRABAJADOR),
        todo<Contrato>('contratos'),
        todo<Adenda>('adendas'),
        todo<Marcacion>('marcaciones', '*', (q) => q.gte('hora_marca', desdeIso).order('hora_marca')),
        todo<Alerta>('alertas', '*', (q) => q.gte('fecha', desdeIso).order('fecha')),
        todo<AprobacionHE>('aprobaciones'),
        todo<Avance>('avances', '*', (q) => q.gte('fecha', desde).order('creado_at')),
        sb.from('configuracion').select('datos').eq('id', 1).maybeSingle(),
      ]);
      const config: Config = { ...CONFIG_INICIAL, ...((cfg.data?.datos as Partial<Config>) || {}) };
      const s: Snapshot = { empresas, obras: obras.map((o) => ({ ...o, etapas: o.etapas || [] })), trabajadores, contratos, adendas, marcaciones, alertas, aprobaciones, avances, config };
      return s;
    },

    async guardarEmpresa(e) {
      const { error } = await sb.from('empresas').upsert(e);
      if (error) throw error;
    },

    async guardarObra(o) {
      const obra = { ...o, id: o.id || uuid() };
      const { error } = await sb.from('obras').upsert(obra);
      if (error) throw error;
      return obra;
    },

    async guardarTrabajador(t, contrato) {
      const { embedding, ...resto } = t;
      const nuevo = !t.id;
      const fila = { ...resto, id: t.id || uuid(), demo: nuevo ? false : t.demo };
      if (nuevo) Object.assign(fila, { codigo_alta: codigoAlta(), foto_enrolamiento: null, enrolado_at: null, consentimiento_at: null, dispositivo_id: null });
      else {
        // No pisar datos del registro facial que pudieron cambiar desde el celular
        for (const k of ['codigo_alta', 'foto_enrolamiento', 'enrolado_at', 'consentimiento_at', 'dispositivo_id'] as const) delete (fila as Partial<typeof fila>)[k];
      }
      const { tiene_rostro, ...sinGenerada } = fila as typeof fila & { tiene_rostro?: boolean };
      const { data, error } = await sb.from('trabajadores').upsert(sinGenerada).select(COLUMNAS_TRABAJADOR).single();
      if (error) throw error;
      if (fila.pareja_id) await sb.from('trabajadores').update({ pareja_id: fila.id }).eq('id', fila.pareja_id);
      if (contrato) {
        const c = { ...contrato, id: contrato.id || uuid(), trabajador_id: fila.id, empresa_id: fila.empresa_id, demo: false };
        const r = await sb.from('contratos').upsert(c);
        if (r.error) throw r.error;
      }
      return data as unknown as Trabajador;
    },

    async reiniciarRostro(id) {
      const codigo = codigoAlta();
      const { error } = await sb.from('trabajadores').update({
        embedding: null, foto_enrolamiento: null, enrolado_at: null, dispositivo_id: null, codigo_alta: codigo,
      }).eq('id', id);
      if (error) throw error;
      return codigo;
    },

    async guardarConfig(c) {
      const { error } = await sb.from('configuracion').upsert({ id: 1, datos: c });
      if (error) throw error;
    },

    async enviarAdenda(contratoId, nuevaFechaFin) {
      const { data: c, error: e1 } = await sb.from('contratos').select('*').eq('id', contratoId).single();
      if (e1) throw e1;
      const { count } = await sb.from('adendas').select('id', { count: 'exact', head: true }).eq('contrato_id', contratoId);
      const a: Adenda = {
        id: uuid(), contrato_id: c.id, trabajador_id: c.trabajador_id, empresa_id: c.empresa_id, numero: (count || 0) + 1,
        fecha_fin_anterior: c.fecha_fin || fechaLima(), nueva_fecha_fin: nuevaFechaFin, enviada_at: new Date().toISOString(),
        vista_at: null, estado: 'enviada', firmada_at: null, firma_foto: null, firma_similitud: null, firma_lat: null,
        firma_lng: null, firma_dispositivo: null, codigo_verificacion: null, demo: false,
      };
      const { error } = await sb.from('adendas').insert(a);
      if (error) throw error;
      return a;
    },

    async resolverAlerta(id, estado) {
      const { error } = await sb.from('alertas').update({ estado }).eq('id', id);
      if (error) throw error;
    },

    async resolverHorasExtra(items, estado) {
      const ahora = new Date().toISOString();
      const filas = items.map((i) => ({ trabajador_id: i.trabajador_id, fecha: i.fecha, estado, resuelto_at: ahora, demo: false }));
      const { error } = await sb.from('aprobaciones').upsert(filas, { onConflict: 'trabajador_id,fecha' });
      if (error) throw error;
    },

    async cargarDemo() {
      const d = generarDemo();
      const chk = (r: { error: unknown }) => { if (r.error) throw r.error; };
      chk(await sb.from('empresas').upsert(d.empresas, { ignoreDuplicates: true }));
      chk(await sb.from('obras').upsert(d.obras, { ignoreDuplicates: true }));
      // Obras demo creadas antes del seguimiento de obras: ponerles las etapas de ejemplo
      const { data: obrasDemo } = await sb.from('obras').select('id,etapas').eq('demo', true);
      for (const o of (obrasDemo || []) as { id: string; etapas: string[] | null }[]) {
        const plantilla = d.obras.find((x) => x.id === o.id);
        if (plantilla && !o.etapas?.length) chk(await sb.from('obras').update({ etapas: plantilla.etapas }).eq('id', o.id));
      }
      chk(await sb.from('trabajadores').upsert(d.trabajadores.map(({ embedding, tiene_rostro, ...r }) => r), { ignoreDuplicates: true }));
      for (const tabla of ['avances', 'adendas', 'alertas', 'marcaciones', 'aprobaciones', 'contratos']) {
        chk(await sb.from(tabla).delete().eq('demo', true));
      }
      const lotes = async (tabla: string, filas: object[]) => {
        for (let i = 0; i < filas.length; i += 500) chk(await sb.from(tabla).insert(filas.slice(i, i + 500)));
      };
      // No duplicar contratos de quienes ya tienen uno editado/creado en vivo
      const { data: contratosReales } = await sb.from('contratos').select('id,trabajador_id');
      const conContrato = new Set((contratosReales || []).map((x: { trabajador_id: string }) => x.trabajador_id));
      await lotes('contratos', d.contratos.filter((c) => !conContrato.has(c.trabajador_id)));
      const idsContrato = new Set([...(contratosReales || []).map((x: { id: string }) => x.id), ...d.contratos.map((c) => c.id)]);
      await lotes('adendas', d.adendas.filter((a) => idsContrato.has(a.contrato_id)));
      await lotes('marcaciones', d.marcaciones);
      await lotes('alertas', d.alertas);
      await lotes('avances', d.avances);
      // Si RR. HH. ya aprobó/rechazó un día, se respeta su decisión
      for (let i = 0; i < d.aprobaciones.length; i += 500) {
        chk(await sb.from('aprobaciones').upsert(d.aprobaciones.slice(i, i + 500), { onConflict: 'trabajador_id,fecha', ignoreDuplicates: true }));
      }
    },

    async avancesDeObra(obraId) {
      return todo<Avance>('avances', '*', (q) => q.eq('obra_id', obraId).order('creado_at', { ascending: false }));
    },

    async urlFoto(ruta) {
      if (!ruta) return null;
      if (ruta.startsWith('data:') || ruta.startsWith('http')) return ruta;
      const c = cacheUrls.get(ruta);
      if (c && c.vence > Date.now()) return c.url;
      const { data } = await sb.storage.from('evidencias').createSignedUrl(ruta, 3600);
      if (!data?.signedUrl) return null;
      cacheUrls.set(ruta, { url: data.signedUrl, vence: Date.now() + 3500 * 1000 });
      return data.signedUrl;
    },

    suscribir(cb: (e: EventoTiempoReal) => void) {
      const ch = sb.channel('reap-panel')
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'marcaciones' }, (p) => cb({ tipo: 'marcacion', dato: p.new }))
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'alertas' }, (p) => cb({ tipo: 'alerta', dato: p.new }))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'adendas' }, (p) => cb({ tipo: 'adenda', dato: p.new }))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'trabajadores' }, () => cb({ tipo: 'trabajador' }))
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'avances' }, (p) => cb({ tipo: 'avance', dato: p.new }))
        .subscribe();
      return () => { void sb.removeChannel(ch); };
    },
  };
  return api;
}
