import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowUp, Crosshair, FolderOpen, HardHat, Pencil, Plus, RotateCcw, X } from 'lucide-react';
import { api } from '../lib/api';
import type { Obra } from '../lib/types';
import { etapasDeObra } from '../lib/types';
import { obtenerUbicacion } from '../lib/geo';
import { Boton, Campo, claseInput, Insignia, Modal, Tarjeta, useAviso } from '../ui/comunes';
import Mapa from '../ui/Mapa';
import { useDatos } from './datos';
import { Titulo } from './Panel';

export default function Obras() {
  const d = useDatos();
  const ir = useNavigate();
  const [editar, setEditar] = useState<Obra | 'nueva' | null>(null);
  const [resaltar, setResaltar] = useState<string | null>(null);
  const tarde = new Date().getHours() >= 17;
  return (
    <div>
      <Titulo titulo="Obras" sub="Cada obra tiene su radio permitido y su carpeta, donde los técnicos registran sus avances del día."
        acciones={<Boton onClick={() => setEditar('nueva')}><Plus size={16} /> Nueva obra</Boton>} />
      <div className="grid gap-4 xl:grid-cols-[1fr_440px]">
        <Tarjeta className="p-3"><Mapa obras={d.s.obras.filter((o) => o.activa)} alto={560} resaltar={resaltar} /></Tarjeta>
        <div className="space-y-2">
          {d.s.obras.map((o) => {
            const n = d.trabajadores.filter((t) => t.obra_id === o.id).length;
            const hoy = d.s.avances.filter((a) => a.obra_id === o.id && a.fecha === d.hoy).length;
            return (
              <Tarjeta key={o.id} className="p-3.5" onMouseEnter={() => setResaltar(o.id)} onMouseLeave={() => setResaltar(null)}>
                <div className="flex items-center gap-3">
                  <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-acero-50 text-acero-700"><HardHat size={20} /></div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-bold text-acero-900">{o.nombre}</p>
                    <p className="truncate text-xs text-acero-500">{o.direccion}, {o.distrito}</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <Insignia tono="azul">Radio {o.radio_m} m</Insignia>
                      <Insignia>{n} trabajador(es)</Insignia>
                      {!o.activa && <Insignia tono="gris">inactiva</Insignia>}
                      {o.activa && (hoy > 0
                        ? <Insignia tono="verde">{hoy} avance(s) hoy</Insignia>
                        : <Insignia tono={tarde ? 'ambar' : 'gris'}>Sin avance hoy</Insignia>)}
                    </div>
                  </div>
                  <button onClick={() => setEditar(o)} className="rounded-lg p-2 text-acero-500 hover:bg-acero-100" title="Editar obra y etapas"><Pencil size={16} /></button>
                </div>
                <Boton variante="secundario" className="mt-3 w-full py-2 text-sm" onClick={() => ir('/admin/obras/' + o.id)}><FolderOpen size={16} /> Abrir carpeta de la obra</Boton>
              </Tarjeta>
            );
          })}
        </div>
      </div>
      {editar && <FormObra o={editar === 'nueva' ? null : editar} onCerrar={() => setEditar(null)} />}
    </div>
  );
}

export function FormObra({ o, onCerrar }: { o: Obra | null; onCerrar: () => void }) {
  const d = useDatos();
  const avisar = useAviso();
  const [f, setF] = useState<Obra>(o ? { ...o, etapas: etapasDeObra(o, d.s.config) } : {
    id: '', nombre: '', cliente: '', direccion: '', distrito: '', lat: -12.0972, lng: -77.0365, radio_m: d.s.config.radio_defecto_m, activa: true,
    etapas: [...etapasDeObra(null, d.s.config)],
  });
  const [nueva, setNueva] = useState('');
  const [ubicando, setUbicando] = useState(false);
  const [guardando, setGuardando] = useState(false);

  const aqui = async () => {
    setUbicando(true);
    try { const u = await obtenerUbicacion({ maxEdadMs: 0, timeoutMs: 15000 }); setF((x) => ({ ...x, lat: u.lat, lng: u.lng })); avisar({ tipo: 'info', titulo: `Ubicación tomada (±${u.precision} m)` }); }
    catch (e) { avisar({ tipo: 'error', titulo: 'No se pudo obtener la ubicación', texto: (e as Error).message }); }
    finally { setUbicando(false); }
  };

  const agregarEtapa = () => {
    const e = nueva.trim().slice(0, 80);
    if (!e || f.etapas.includes(e)) { setNueva(''); return; }
    setF((x) => ({ ...x, etapas: [...x.etapas, e] }));
    setNueva('');
  };
  const mover = (i: number, paso: -1 | 1) => setF((x) => {
    const et = [...x.etapas];
    const j = i + paso;
    if (j < 0 || j >= et.length) return x;
    [et[i], et[j]] = [et[j], et[i]];
    return { ...x, etapas: et };
  });

  const guardar = async () => {
    if (!f.nombre.trim()) { avisar({ tipo: 'error', titulo: 'Falta el nombre de la obra' }); return; }
    if (!f.etapas.length) { avisar({ tipo: 'error', titulo: 'Agrega al menos una etapa', texto: 'Los técnicos eligen la etapa al registrar su avance.' }); return; }
    setGuardando(true);
    try { await api.guardarObra({ ...f, demo: o?.demo ?? false }); await d.recargar(); avisar({ tipo: 'exito', titulo: 'Obra guardada' }); onCerrar(); }
    catch (e) { avisar({ tipo: 'error', titulo: 'No se pudo guardar la obra', texto: String((e as Error)?.message || e) }); }
    finally { setGuardando(false); }
  };

  return (
    <Modal abierto onCerrar={onCerrar} titulo={o ? 'Editar obra' : 'Nueva obra'} ancho="max-w-4xl"
      pie={<><Boton variante="secundario" onClick={onCerrar}>Cancelar</Boton><Boton cargando={guardando} onClick={guardar}>Guardar</Boton></>}>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3">
          <Campo etiqueta="Nombre de la obra"><input className={claseInput} value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} placeholder="Ej. Edificio Los Pinos" /></Campo>
          <Campo etiqueta="Cliente / constructora"><input className={claseInput} value={f.cliente} onChange={(e) => setF({ ...f, cliente: e.target.value })} /></Campo>
          <Campo etiqueta="Dirección"><input className={claseInput} value={f.direccion} onChange={(e) => setF({ ...f, direccion: e.target.value })} /></Campo>
          <Campo etiqueta="Distrito"><input className={claseInput} value={f.distrito} onChange={(e) => setF({ ...f, distrito: e.target.value })} /></Campo>
          <Campo etiqueta={`Radio permitido: ${f.radio_m} m`} ayuda="Entre 100 y 200 m funciona bien dentro de edificios.">
            <input type="range" min={50} max={500} step={10} value={f.radio_m} onChange={(e) => setF({ ...f, radio_m: Number(e.target.value) })} className="w-full accent-acero-700" />
          </Campo>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.activa} onChange={(e) => setF({ ...f, activa: e.target.checked })} className="accent-acero-700" /> Obra activa</label>

          <div className="rounded-2xl bg-acero-50/60 p-3 ring-1 ring-acero-100">
            <div className="flex items-center justify-between">
              <p className="text-sm font-bold text-acero-900">Etapas de la obra</p>
              <button onClick={() => setF({ ...f, etapas: [...etapasDeObra(null, d.s.config)] })} className="flex items-center gap-1 text-xs font-semibold text-acero-500 hover:text-acero-800" title="Volver a las etapas por defecto"><RotateCcw size={12} /> Por defecto</button>
            </div>
            <p className="mb-2 text-xs text-acero-500">Los técnicos eligen una al registrar su avance del día. El orden es el de la obra.</p>
            <ol className="space-y-1">
              {f.etapas.map((e, i) => (
                <li key={e} className="flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-sm ring-1 ring-acero-100">
                  <span className="w-5 text-xs font-bold tabular text-acero-400">{i + 1}</span>
                  <span className="flex-1 truncate text-acero-800">{e}</span>
                  <button onClick={() => mover(i, -1)} disabled={i === 0} className="rounded p-1 text-acero-400 hover:bg-acero-50 disabled:opacity-30" aria-label="Subir"><ArrowUp size={14} /></button>
                  <button onClick={() => mover(i, 1)} disabled={i === f.etapas.length - 1} className="rounded p-1 text-acero-400 hover:bg-acero-50 disabled:opacity-30" aria-label="Bajar"><ArrowDown size={14} /></button>
                  <button onClick={() => setF({ ...f, etapas: f.etapas.filter((x) => x !== e) })} className="rounded p-1 text-red-400 hover:bg-red-50" aria-label={`Quitar ${e}`}><X size={14} /></button>
                </li>
              ))}
            </ol>
            <div className="mt-2 flex gap-2">
              <input className={claseInput} value={nueva} maxLength={80} onChange={(e) => setNueva(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); agregarEtapa(); } }} placeholder="Nueva etapa, ej. Instalación de botoneras" />
              <Boton variante="secundario" onClick={agregarEtapa}><Plus size={15} /> Agregar</Boton>
            </div>
          </div>
        </div>
        <div>
          <Mapa obras={[f]} alto={330} onClic={(lat, lng) => setF((x) => ({ ...x, lat, lng }))} centro={[f.lat, f.lng]} resaltar={f.id || null} />
          <p className="mt-2 text-xs text-acero-500">Haz clic en el mapa para ubicar la obra, o usa tu ubicación actual estando en el lugar.</p>
          <Boton variante="secundario" className="mt-2 w-full" cargando={ubicando} onClick={aqui}><Crosshair size={16} /> Usar mi ubicación actual</Boton>
          <p className="mt-2 font-mono text-[11px] text-acero-400">{f.lat.toFixed(5)}, {f.lng.toFixed(5)}</p>
        </div>
      </div>
    </Modal>
  );
}
