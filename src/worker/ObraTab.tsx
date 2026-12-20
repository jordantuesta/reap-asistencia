import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Camera, ClipboardList, CloudOff, HardHat, Plus, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import type { Avance, PerfilTrabajador, SolicitudAvance } from '../lib/types';
import { fechaLarga, fechaLima, horaLima, mayus, sumarDias } from '../lib/tiempo';
import { Boton, Insignia, useAviso, useFoto } from '../ui/comunes';
import FormAvance from './FormAvance';

type Pendiente = SolicitudAvance & { rechazo?: string };

/** Pestaña «Obra»: el técnico registra y revisa los avances de su obra. */
export default function ObraTab({ perfil, recargar, abrirAlEntrar, onAbierto }: {
  perfil: PerfilTrabajador;
  recargar: () => Promise<void> | void;
  abrirAlEntrar?: boolean;
  onAbierto?: () => void;
}) {
  const t = perfil.trabajador;
  const avisar = useAviso();
  const hoy = fechaLima();
  const [form, setForm] = useState<{ inicial?: SolicitudAvance } | null>(null);
  const [pendientes, setPendientes] = useState<Pendiente[]>([]);
  const [anteriores, setAnteriores] = useState<Avance[] | null>(null);

  const cargar = useCallback(async () => {
    api.avancesPendientes(t.id).then(setPendientes).catch(() => {});
    api.historial(t.id, sumarDias(hoy, -14))
      .then((h) => setAnteriores((h.avances || []).filter((a) => a.fecha < hoy).sort((a, b) => b.creado_at.localeCompare(a.creado_at))))
      .catch(() => setAnteriores([]));
  }, [t.id, hoy]);

  useEffect(() => { void cargar(); }, [cargar, perfil.avances_hoy.length]);
  useEffect(() => { if (abrirAlEntrar && perfil.obra) { setForm({}); onAbierto?.(); } }, [abrirAlEntrar, perfil.obra, onAbierto]);

  const descartar = async (p: Pendiente) => {
    if (!confirm('¿Descartar este avance? Se borrará de tu celular y no se enviará.')) return;
    await api.descartarAvancePendiente(p.id);
    void cargar();
  };

  const porDia = new Map<string, Avance[]>();
  for (const a of anteriores || []) porDia.set(a.fecha, [...(porDia.get(a.fecha) || []), a]);

  return (
    <div className="px-4 pb-6 pt-5 safe-top">
      <h1 className="text-2xl font-extrabold text-acero-900">Mi obra</h1>
      <div className="mt-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-acero-100">
        <div className="flex items-start gap-3">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-acero-50 text-acero-700"><HardHat size={22} /></div>
          <div className="min-w-0 flex-1">
            <p className="truncate font-bold text-acero-900">{perfil.obra?.nombre || 'Sin obra asignada'}</p>
            <p className="text-xs text-acero-500">Cada día, registra qué se avanzó. Queda en la carpeta de la obra y RR. HH. lo ve al instante.</p>
          </div>
        </div>
        {perfil.obra ? (
          <Boton variante="acento" className="mt-4 h-12 w-full text-base" onClick={() => setForm({})}><Plus size={18} /> {perfil.avances_hoy.length ? "Agregar otro avance de hoy" : "Registrar avance de hoy"}</Boton>
        ) : (
          <p className="mt-3 rounded-xl bg-ambar-50 p-3 text-sm text-ambar-700">Pide a RR. HH. que te asigne una obra para registrar avances.</p>
        )}
      </div>

      {pendientes.length > 0 && (
        <div className="mt-4 space-y-2">
          {pendientes.map((p) => (
            <div key={p.id} className={`rounded-2xl p-3.5 ring-1 ${p.rechazo ? 'bg-red-50 ring-red-200' : 'bg-ambar-50 ring-ambar-200'}`}>
              <p className={`flex items-center gap-1.5 text-xs font-bold ${p.rechazo ? 'text-red-700' : 'text-ambar-700'}`}>
                {p.rechazo ? <><AlertTriangle size={14} /> No se pudo registrar</> : <><CloudOff size={14} /> Guardado en tu celular · se enviará solo</>}
              </p>
              <p className="mt-1 text-sm font-semibold text-acero-900">{p.etapa}</p>
              <p className="line-clamp-2 text-sm text-acero-700">{p.descripcion}</p>
              {p.rechazo && (
                <>
                  <p className="mt-1 text-xs text-red-700">{p.rechazo}</p>
                  <div className="mt-2 flex gap-2">
                    <Boton variante="secundario" className="px-3 py-1.5 text-xs" onClick={() => setForm({ inicial: p })}>Corregir</Boton>
                    <Boton variante="secundario" className="px-3 py-1.5 text-xs text-red-700" onClick={() => void descartar(p)}><Trash2 size={13} /> Descartar</Boton>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      )}

      <h2 className="mt-6 text-sm font-bold text-acero-900">Hoy</h2>
      {perfil.avances_hoy.length === 0 ? (
        <p className="mt-2 rounded-2xl bg-white p-4 text-sm text-acero-500 ring-1 ring-acero-100">Todavía no registraste tu avance de hoy.</p>
      ) : (
        <div className="mt-2 space-y-2">{perfil.avances_hoy.map((a) => <TarjetaAvance key={a.id} a={a} />)}</div>
      )}

      {porDia.size > 0 && <h2 className="mt-6 text-sm font-bold text-acero-900">Días anteriores</h2>}
      {[...porDia.entries()].map(([fecha, lista]) => (
        <div key={fecha} className="mt-3">
          <p className="mb-1.5 text-xs font-semibold text-acero-500">{mayus(fechaLarga(fecha))}</p>
          <div className="space-y-2">{lista.map((a) => <TarjetaAvance key={a.id} a={a} />)}</div>
        </div>
      ))}
      {anteriores && anteriores.length === 0 && perfil.avances_hoy.length === 0 && (
        <div className="mt-6 flex flex-col items-center gap-2 text-center text-acero-400"><ClipboardList size={28} /><p className="text-xs">Aquí verás tus avances de las últimas dos semanas.</p></div>
      )}

      {form && (
        <FormAvance perfil={perfil} inicial={form.inicial} onCerrar={() => setForm(null)}
          onListo={(r) => {
            setForm(null);
            avisar(r.en_cola
              ? { tipo: 'info', titulo: 'Avance guardado en tu celular', texto: 'Se enviará solo cuando vuelva la señal.' }
              : { tipo: 'exito', titulo: 'Avance registrado', texto: 'Ya está en la carpeta de la obra.' });
            void recargar();
            void cargar();
          }} />
      )}
    </div>
  );
}

function TarjetaAvance({ a }: { a: Avance }) {
  return (
    <div className="rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-acero-100">
      <div className="flex items-center justify-between gap-2">
        <Insignia tono="ambar">{a.etapa}</Insignia>
        <span className="text-xs font-semibold tabular text-acero-500">{horaLima(a.creado_at)}{a.sin_conexion ? ' · sin señal' : ''}</span>
      </div>
      <p className="mt-2 whitespace-pre-line text-sm text-acero-800">{a.descripcion}</p>
      {a.fotos.length > 0 && <div className="mt-2 flex gap-1.5">{a.fotos.map((f) => <Miniatura key={f} ruta={f} />)}</div>}
    </div>
  );
}

/** Las fotos ya enviadas son privadas (solo el panel las abre): en el celular se ve la foto local o un ícono. */
function Miniatura({ ruta }: { ruta: string }) {
  const url = useFoto(ruta);
  return (
    <div className="grid h-16 w-16 place-items-center overflow-hidden rounded-lg bg-acero-100 text-acero-400">
      {url ? <img src={url} alt="Foto del avance" className="h-full w-full object-cover" /> : <Camera size={20} />}
    </div>
  );
}
