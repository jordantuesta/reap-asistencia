// Colas del celular (modo en vivo): marcas y avances guardados hasta que el servidor diga qué hizo con ellos.
// Reglas (aprendizajes/errores-programacion.md):
// - Primero se guarda en el celular y después se envía.
// - Solo sale de la cola lo que el servidor confirmó o rechazó por sus datos; lo rechazado se aparta y se avisa fijo.
// - Cada registro lleva un id creado en el celular: reenviarlo no lo duplica (la base lo reconoce).
// - Los cambios a la cola van de uno en uno (también entre pestañas) y son cortos: nunca esperan a la red.
// - Un solo envío de la cola a la vez por celular.
// - Ninguna espera es eterna.

import { get, set, del } from 'idb-keyval';

export interface EnCola<T> {
  req: T;
  intentos: number;
  rechazo?: string;   // el servidor lo rechazó por sus datos: no se reenvía solo
  directo?: number;   // se está enviando ahora mismo desde la pantalla (hora en ms): la cola no lo toca por un rato
}

/** Lo que dura como máximo un envío desde la pantalla (fotos + función). Pasado eso, la cola puede reintentarlo. */
const DIRECTO_MS = 3 * 60 * 1000;

type Locks = { request: (nombre: string, opciones: { ifAvailable?: boolean }, fn: (lock: unknown) => Promise<unknown>) => Promise<unknown> };
const locks = (): Locks | undefined =>
  typeof navigator !== 'undefined' ? ((navigator as unknown as { locks?: Locks }).locks) : undefined;

export const sinSenal = () => typeof navigator !== 'undefined' && navigator.onLine === false;

export interface Cola<T extends { id: string }> {
  leer(): Promise<EnCola<T>[]>;
  /** Guarda (o reemplaza) el registro. Se llama ANTES de intentar enviarlo. */
  guardar(req: T, directo?: boolean): Promise<void>;
  quitar(id: string): Promise<void>;
  apartar(id: string, motivo: string): Promise<void>;
  /** El envío desde la pantalla no tuvo respuesta: la cola ya puede reintentarlo. */
  soltar(id: string): Promise<void>;
  sumarIntento(id: string): Promise<void>;
  /** Envía lo pendiente, de uno en uno. Devuelve cuántos llegaron. */
  enviar(enviarUno: (req: T) => Promise<{ ok: boolean; mensaje: string }>): Promise<number>;
}

export function crearCola<T extends { id: string }>(clave: string, normalizar: (x: unknown) => EnCola<T> = (x) => x as EnCola<T>): Cola<T> {
  let cadena: Promise<unknown> = Promise.resolve();
  /** Cambio corto y exclusivo (leer → modificar → guardar sin que otro se meta en medio). */
  function enTurno<R>(fn: () => Promise<R>): Promise<R> {
    const l = locks();
    if (l) return l.request(clave, {}, fn) as Promise<R>;
    const p = cadena.then(fn, fn);
    cadena = p.catch(() => {});
    return p;
  }
  const leer = async (): Promise<EnCola<T>[]> => (((await get(clave)) as unknown[] | undefined) || []).map(normalizar);
  const escribir = async (c: EnCola<T>[]) => { if (c.length) await set(clave, c); else await del(clave); };
  const quitar = (id: string) => enTurno(async () => { await escribir((await leer()).filter((x) => x.req.id !== id)); });
  const cambiar = (id: string, f: (x: EnCola<T>) => void) => enTurno(async () => {
    const c = await leer();
    const x = c.find((y) => y.req.id === id);
    if (x) { f(x); await escribir(c); }
  });

  let enviandoAqui = false;
  /** Solo un envío de la cola a la vez. Si ya hay uno en curso, no hace nada (se reintenta después). */
  async function comoEmisor(fn: () => Promise<number>): Promise<number> {
    const l = locks();
    if (l) return (await l.request(clave + '-envio', { ifAvailable: true }, async (lock) => (lock ? fn() : 0))) as number;
    if (enviandoAqui) return 0;
    enviandoAqui = true;
    try { return await fn(); } finally { enviandoAqui = false; }
  }

  return {
    leer: () => enTurno(leer),
    guardar: (req, directo = false) => enTurno(async () => {
      const c = await leer();
      const i = c.findIndex((x) => x.req.id === req.id);
      const nuevo: EnCola<T> = { req, intentos: i >= 0 ? c[i].intentos : 0, ...(directo ? { directo: Date.now() } : {}) };
      if (i >= 0) c[i] = nuevo; else c.push(nuevo);
      await escribir(c);
    }),
    quitar,
    apartar: (id, motivo) => cambiar(id, (x) => { x.rechazo = motivo; delete x.directo; }),
    soltar: (id) => cambiar(id, (x) => { delete x.directo; }),
    sumarIntento: (id) => cambiar(id, (x) => { x.intentos++; }),
    enviar: (enviarUno) => comoEmisor(async () => {
      if (sinSenal()) return 0;
      const ahora = Date.now();
      const lista = (await enTurno(leer)).filter((x) => !x.rechazo && !(x.directo && ahora - x.directo < DIRECTO_MS));
      let enviados = 0;
      for (const item of lista) {
        const id = item.req.id;
        try {
          const r = await enviarUno(item.req);
          if (r.ok) { await quitar(id); enviados++; }
          else await cambiar(id, (x) => { x.rechazo = r.mensaje; delete x.directo; });
        } catch (e) {
          if (esRechazoPorDatos(e)) await cambiar(id, (x) => { x.rechazo = 'El servidor no lo aceptó: ' + textoError(e); delete x.directo; });
          else { await cambiar(id, (x) => { x.intentos++; }); break; }   // sin señal o servidor caído: se reintenta después
        }
      }
      return enviados;
    }),
  };
}

export const textoError = (e: unknown) => String((e as { message?: string })?.message || e);

/** Errores en los que el servidor sí respondió y dijo que el dato no sirve (no tiene sentido reintentar). */
export function esRechazoPorDatos(e: unknown): boolean {
  const x = e as { code?: string; status?: number; statusCode?: string | number };
  const c = String(x?.code || '');
  if (/^(22|23)/.test(c) || c === '42501') return true;
  // Almacenamiento de fotos: 400, 403, 413, 415 y 422 son respuestas sobre el archivo, no falta de señal
  // (statusCode a veces trae un texto como «InvalidMimeType»: por eso se mira también status)
  return [Number(x?.statusCode), Number(x?.status)].some((s) => [400, 403, 413, 415, 422].includes(s));
}

/** Ninguna espera es eterna: si pasa el límite, se trata como falta de señal (el registro sigue en la cola). */
export function conLimite<T>(p: PromiseLike<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = setTimeout(() => reject(new Error('Tiempo de espera agotado (network)')), ms);
    p.then((v) => { clearTimeout(id); resolve(v); }, (e) => { clearTimeout(id); reject(e); });
  });
}
