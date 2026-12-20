// Cola de avances en el celular (modo en vivo).
// Reglas (aprendizajes/errores-programacion.md):
// - Primero se guarda en el celular y después se envía.
// - Solo sale de la cola lo que el servidor confirmó o rechazó por sus datos; lo rechazado se aparta y se avisa fijo.
// - Cada avance lleva un id creado en el celular: reenviarlo no lo duplica (la base usa on conflict).
// - Los cambios a la cola van de uno en uno (también entre pestañas) y son cortos: nunca esperan a la red.
// - Un solo envío de la cola a la vez por celular.

import { get, set, del } from 'idb-keyval';
import type { SolicitudAvance } from '../types';

const CLAVE = 'reap-cola-avances';

export interface AvanceEnCola {
  req: SolicitudAvance;
  intentos: number;
  rechazo?: string;          // el servidor lo rechazó por sus datos: no se reenvía solo
}

type Locks = { request: (nombre: string, opciones: { ifAvailable?: boolean }, fn: (lock: unknown) => Promise<unknown>) => Promise<unknown> };
const locks = (): Locks | undefined =>
  typeof navigator !== 'undefined' ? ((navigator as unknown as { locks?: Locks }).locks) : undefined;

let cadena: Promise<unknown> = Promise.resolve();
/** Cambio corto y exclusivo sobre la cola (leer → modificar → guardar sin que otro se meta en medio). */
function enTurno<T>(fn: () => Promise<T>): Promise<T> {
  const l = locks();
  if (l) return l.request(CLAVE, {}, fn) as Promise<T>;
  const p = cadena.then(fn, fn);
  cadena = p.catch(() => {});
  return p;
}

const leer = async (): Promise<AvanceEnCola[]> => ((await get(CLAVE)) as AvanceEnCola[] | undefined) || [];
const escribir = async (c: AvanceEnCola[]) => { if (c.length) await set(CLAVE, c); else await del(CLAVE); };

export const leerCola = () => enTurno(leer);

/** Guarda (o reemplaza) el avance en el celular. Se llama ANTES de intentar enviarlo. */
export const guardarEnCola = (req: SolicitudAvance) => enTurno(async () => {
  const c = await leer();
  const i = c.findIndex((x) => x.req.id === req.id);
  if (i >= 0) c[i] = { req, intentos: c[i].intentos }; else c.push({ req, intentos: 0 });
  await escribir(c);
});

export const quitarDeCola = (id: string) => enTurno(async () => { await escribir((await leer()).filter((x) => x.req.id !== id)); });

export const marcarRechazo = (id: string, motivo: string) => enTurno(async () => {
  const c = await leer();
  const x = c.find((y) => y.req.id === id);
  if (x) { x.rechazo = motivo; await escribir(c); }
});

export const sumarIntento = (id: string) => enTurno(async () => {
  const c = await leer();
  const x = c.find((y) => y.req.id === id);
  if (x) { x.intentos++; await escribir(c); }
});

let enviandoAqui = false;
/** Solo un envío de la cola a la vez. Si ya hay uno en curso, no hace nada (se reintenta después). */
export async function comoEmisor(fn: () => Promise<number>): Promise<number> {
  const l = locks();
  if (l) return (await l.request(CLAVE + '-envio', { ifAvailable: true }, async (lock) => (lock ? fn() : 0))) as number;
  if (enviandoAqui) return 0;
  enviandoAqui = true;
  try { return await fn(); } finally { enviandoAqui = false; }
}

/** Errores en los que el servidor sí respondió y dijo que el dato no sirve (no tiene sentido reintentar). */
export function esRechazoPorDatos(e: unknown): boolean {
  const x = e as { code?: string; status?: number; statusCode?: string | number };
  const c = String(x?.code || '');
  if (/^(22|23)/.test(c) || c === '42501') return true;
  // Almacenamiento de fotos: 400, 403, 413, 415 y 422 son respuestas sobre el archivo, no falta de señal
  const s = Number(x?.statusCode ?? x?.status);
  return [400, 403, 413, 415, 422].includes(s);
}

/** Ninguna espera es eterna: si pasa el límite, se trata como falta de señal (el avance sigue en la cola). */
export function conLimite<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = setTimeout(() => reject(new Error('Tiempo de espera agotado (network)')), ms);
    p.then((v) => { clearTimeout(id); resolve(v); }, (e) => { clearTimeout(id); reject(e); });
  });
}
