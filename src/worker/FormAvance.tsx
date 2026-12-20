import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Loader2, X } from 'lucide-react';
import { api } from '../lib/api';
import type { PerfilTrabajador, ResultadoAvance, SolicitudAvance } from '../lib/types';
import { etapasDeObra } from '../lib/types';
import { obtenerUbicacion } from '../lib/geo';
import { fechaLarga, fechaLima, mayus } from '../lib/tiempo';
import { comprimirImagen, uuid } from '../lib/util';
import { Boton } from '../ui/comunes';

const MAX_FOTOS = 4;
const CLAVE_ETAPA = 'reap-ultima-etapa';

function ultimaEtapa(obraId: string | null): string {
  try { const g = JSON.parse(localStorage.getItem(CLAVE_ETAPA) || '{}'); return (obraId && g[obraId]) || ''; } catch { return ''; }
}
function recordarEtapa(obraId: string | null, etapa: string) {
  if (!obraId) return;
  try { const g = JSON.parse(localStorage.getItem(CLAVE_ETAPA) || '{}'); g[obraId] = etapa; localStorage.setItem(CLAVE_ETAPA, JSON.stringify(g)); } catch { /* sin almacenamiento */ }
}

/** Pantalla para que el técnico registre lo que avanzó en el día (va a la carpeta de la obra). */
export default function FormAvance({ perfil, inicial, onCerrar, onListo }: {
  perfil: PerfilTrabajador;
  inicial?: SolicitudAvance;          // para corregir uno que el servidor rechazó
  onCerrar: () => void;
  onListo: (r: ResultadoAvance) => void;
}) {
  const t = perfil.trabajador;
  const etapas = etapasDeObra(perfil.obra, perfil.config);
  // El id se crea al abrir la pantalla: tocar "Enviar" dos veces o reintentar no crea dos avances.
  // Al corregir uno rechazado se usa un id nuevo: el rechazado nunca entró a la base y sus fotos podrían haber cambiado.
  const [id] = useState(() => uuid());
  const [etapa, setEtapa] = useState(() => {
    const previa = inicial?.etapa || ultimaEtapa(t.obra_id) || perfil.avances_hoy.at(-1)?.etapa || '';
    return etapas.includes(previa) ? previa : '';
  });
  const [texto, setTexto] = useState(inicial?.descripcion || '');
  const [fotos, setFotos] = useState<string[]>(inicial?.fotos || []);
  const [procesando, setProcesando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const entrada = useRef<HTMLInputElement>(null);
  const cajaError = useRef<HTMLParagraphElement>(null);
  // El aviso de error queda abajo del formulario: se lleva a la vista solo cuando aparece uno nuevo
  useEffect(() => { if (error) cajaError.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [error]);

  const agregarFotos = async (archivos: FileList | null) => {
    if (!archivos?.length) return;
    setProcesando(true);
    setError('');
    const nuevas: string[] = [];
    for (const a of Array.from(archivos).slice(0, MAX_FOTOS - fotos.length)) {
      try { nuevas.push(await comprimirImagen(a)); }
      catch { setError('No se pudo leer una de las fotos. Intenta tomarla de nuevo.'); }
    }
    setFotos((f) => [...f, ...nuevas].slice(0, MAX_FOTOS));
    setProcesando(false);
    if (entrada.current) entrada.current.value = '';
  };

  const enviar = async () => {
    if (!etapa) { setError('Elige en qué etapa de la obra trabajaste.'); return; }
    if (texto.trim().length < 5) { setError('Escribe qué se avanzó hoy (al menos unas palabras).'); return; }
    setEnviando(true);
    setError('');
    let ubicacion = inicial?.ubicacion ?? null;
    if (!ubicacion) { try { ubicacion = await obtenerUbicacion({ maxEdadMs: 60000, timeoutMs: 8000 }); } catch { /* se registra sin ubicación */ } }
    const req: SolicitudAvance = {
      id, trabajador_id: t.id, etapa, descripcion: texto.trim(), fotos,
      hora_dispositivo: inicial?.hora_dispositivo || new Date().toISOString(), ubicacion,
    };
    try {
      const r = await api.registrarAvance(req);
      if (r.ok) {
        recordarEtapa(t.obra_id, etapa);
        if (inicial) await api.descartarAvancePendiente(inicial.id).catch(() => {});
        onListo(r);
      }
      else setError(r.mensaje);
    } catch (e) {
      setError('No se pudo guardar el avance: ' + String((e as Error)?.message || e));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-papel">
      <header className="fondo-marca safe-top px-5 pb-5 pt-4 text-white">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wider text-white/60">Avance del día</p>
          <button onClick={onCerrar} className="grid h-9 w-9 place-items-center rounded-full bg-white/10" aria-label="Cerrar"><X size={18} /></button>
        </div>
        <h1 className="mt-1 text-xl font-extrabold">{perfil.obra?.nombre || 'Obra'}</h1>
        <p className="text-sm text-white/60">{mayus(fechaLarga(inicial ? fechaLima(inicial.hora_dispositivo) : fechaLima()))}</p>
      </header>

      <div className="scroll-fino flex-1 space-y-5 overflow-y-auto px-4 py-5">
        <section>
          <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-acero-500">¿En qué etapa trabajaste?</p>
          <div className="flex flex-wrap gap-2">
            {etapas.map((e) => (
              <button key={e} onClick={() => setEtapa(e)}
                className={`rounded-full px-3.5 py-2 text-[13px] font-semibold ring-1 transition ${etapa === e ? 'bg-ambar-500 text-acero-950 ring-ambar-500' : 'bg-white text-acero-700 ring-acero-200'}`}>
                {e}
              </button>
            ))}
          </div>
        </section>

        <section>
          <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-acero-500">¿Qué se avanzó hoy?</p>
          <textarea value={texto} onChange={(e) => setTexto(e.target.value.slice(0, 2000))} rows={5}
            placeholder="Ej. Instalamos y aplomamos las guías del piso 6 al 9. Mañana fijamos los soportes del piso 10."
            className="w-full rounded-2xl border-0 bg-white p-3.5 text-[15px] leading-relaxed text-acero-900 ring-1 ring-acero-200 placeholder:text-acero-400 focus:outline-none focus:ring-2 focus:ring-acero-500" />
          <p className="mt-1 text-right text-[11px] text-acero-400">{texto.length} / 2000</p>
        </section>

        <section>
          <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-acero-500">Fotos del avance <span className="font-medium normal-case tracking-normal text-acero-400">(opcional, hasta {MAX_FOTOS})</span></p>
          <div className="grid grid-cols-4 gap-2">
            {fotos.map((f, i) => (
              <div key={i} className="relative aspect-square overflow-hidden rounded-xl ring-1 ring-acero-200">
                <img src={f} alt={`Foto ${i + 1}`} className="h-full w-full object-cover" />
                <button onClick={() => setFotos((x) => x.filter((_, j) => j !== i))} className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-acero-950/70 text-white" aria-label="Quitar foto"><X size={13} /></button>
              </div>
            ))}
            {fotos.length < MAX_FOTOS && (
              <button onClick={() => entrada.current?.click()} disabled={procesando}
                className="grid aspect-square place-items-center rounded-xl border-2 border-dashed border-acero-200 bg-white text-acero-500">
                {procesando ? <Loader2 size={22} className="girar" /> : <div className="flex flex-col items-center gap-1"><ImagePlus size={22} /><span className="text-[10px] font-semibold">Agregar</span></div>}
              </button>
            )}
          </div>
          <input ref={entrada} type="file" accept="image/*" multiple className="hidden" onChange={(e) => void agregarFotos(e.target.files)} />
        </section>

        {error && <p ref={cajaError} className="rounded-xl bg-red-50 p-3 text-sm font-medium text-red-700" role="alert">{error}</p>}
      </div>

      <div className="safe-bottom flex gap-2 border-t border-acero-100 bg-white p-4">
        <Boton variante="secundario" className="h-12 flex-1" onClick={onCerrar} disabled={enviando}>Cancelar</Boton>
        <Boton variante="acento" className="h-12 flex-[2] text-base" cargando={enviando} disabled={procesando} onClick={enviar}>Enviar avance</Boton>
      </div>
    </div>
  );
}
