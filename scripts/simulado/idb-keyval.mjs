// IndexedDB de mentira para scripts/probar-cola.mjs: guarda en memoria y tarda un poco, como el de verdad.
const disco = (globalThis.__disco ??= new Map());
const pausa = () => new Promise((r) => setTimeout(r, 2 + Math.random() * 6));

export async function get(k) { await pausa(); const v = disco.get(k); return v === undefined ? undefined : structuredClone(v); }
export async function set(k, v) {
  await pausa();
  if (globalThis.__discoLleno) throw new Error('QuotaExceededError: el celular no tiene espacio');
  disco.set(k, structuredClone(v));
}
export async function del(k) { await pausa(); disco.delete(k); }
