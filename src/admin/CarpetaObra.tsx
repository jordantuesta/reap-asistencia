import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Camera, ClipboardList, CloudOff, Download, MapPin, Pencil } from 'lucide-react';
import { api } from '../lib/api';
import type { Avance } from '../lib/types';
import { etapasDeObra } from '../lib/types';
import { exportarAvances } from '../lib/excel';
import { distanciaM, textoDistancia } from '../lib/geo';
import { duracion, fechaCorta, fechaLarga, horaLima, mayus } from '../lib/tiempo';
import { nombreCompleto } from '../lib/util';
import { Avatar, Boton, Cargando, Insignia, Modal, Tarjeta, useAviso, useFoto, Vacio } from '../ui/comunes';
import { useDatos } from './datos';
import { FormObra } from './Obras';
import { Titulo } from './Panel';

/** La carpeta de una obra: lo que los técnicos registraron que avanzaron, día por día y por etapa. */
export default function CarpetaObra() {
  const { id = '' } = useParams();
  const d = useDatos();
  const avisar = useAviso();
  const obra = d.obra.get(id);
  const [avances, setAvances] = useState<Avance[] | null>(null);
  const [error, setError] = useState('');
  const [etapaFiltro, setEtapaFiltro] = useState('');
  const [trabFiltro, setTrabFiltro] = useState('');
  const [foto, setFoto] = useState<string | null>(null);
  const [editar, setEditar] = useState(false);
  const [exportando, setExportando] = useState(false);

  // Se recarga al entrar y cada vez que el panel recibe un cambio (por ejemplo, un avance nuevo en tiempo real)
  useEffect(() => {
    let vivo = true;
    api.avancesDeObra(id)
      .then((a) => { if (vivo) { setAvances(a); setError(''); } })
      .catch((e) => { if (vivo) setError(String((e as Error)?.message || e)); });
    return () => { vivo = false; };
  }, [id, d.actualizado]);

  const etapas = useMemo(() => {
    const base = etapasDeObra(obra, d.s.config);
    const otras = [...new Set((avances || []).map((a) => a.etapa))].filter((e) => !base.includes(e));
    return [...base, ...otras];
  }, [obra, d.s.config, avances]);

  // Horas trabajadas por etapa: las horas del día de cada técnico se reparten entre las etapas que registró ese día
  const porEtapa = useMemo(() => {
    const lista = avances || [];
    const minutos = new Map(d.dias.map((x) => [x.trabajador_id + '|' + x.fecha, x.trabajadoMin]));
    const etapasDelDia = new Map<string, Set<string>>();
    for (const a of lista) {
      const k = a.trabajador_id + '|' + a.fecha;
      etapasDelDia.set(k, (etapasDelDia.get(k) || new Set()).add(a.etapa));
    }
    return etapas.map((e) => {
      const de = lista.filter((a) => a.etapa === e);
      const dias = [...new Set(de.map((a) => a.fecha))].sort();
      let min = 0;
      for (const k of new Set(de.map((a) => a.trabajador_id + '|' + a.fecha))) min += (minutos.get(k) || 0) / (etapasDelDia.get(k)?.size || 1);
      return { etapa: e, registros: de.length, dias: dias.length, min, ultimo: dias.at(-1) || null };
    });
  }, [avances, etapas, d.dias]);

  if (!obra) {
    return <div><Link to="/admin/obras" className="mb-4 inline-flex items-center gap-1 text-sm font-semibold text-acero-600"><ArrowLeft size={16} /> Obras</Link><Vacio titulo="Obra no encontrada" /></div>;
  }

  const lista = (avances || []).filter((a) => (!etapaFiltro || a.etapa === etapaFiltro) && (!trabFiltro || a.trabajador_id === trabFiltro));
  const porDia = new Map<string, Avance[]>();
  for (const a of lista) porDia.set(a.fecha, [...(porDia.get(a.fecha) || []), a]);
  const tecnicos = [...new Set((avances || []).map((a) => a.trabajador_id))].map((t) => d.trab.get(t)).filter(Boolean);
  const ultimo = avances?.[0];
  const maxDias = Math.max(1, ...porEtapa.map((x) => x.dias));
  const diasConAvance = new Set((avances || []).map((a) => a.fecha)).size;

  const descargar = async () => {
    if (!avances?.length) return;
    setExportando(true);
    try { await exportarAvances({ obra, avances, trabajadores: d.trab, empresas: d.emp, etapas }); }
    catch (e) { avisar({ tipo: 'error', titulo: 'No se pudo generar el Excel', texto: String((e as Error)?.message || e) }); }
    finally { setExportando(false); }
  };

  return (
    <div>
      <Link to="/admin/obras" className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-acero-500 hover:text-acero-800"><ArrowLeft size={16} /> Obras</Link>
      <Titulo titulo={obra.nombre} sub={`${obra.direccion}${obra.distrito ? ', ' + obra.distrito : ''}${obra.cliente ? ' · ' + obra.cliente : ''} · Carpeta de la obra: lo que registran los técnicos cada día.`}
        acciones={<>
          <Boton variante="secundario" onClick={() => setEditar(true)}><Pencil size={15} /> Etapas</Boton>
          <Boton onClick={descargar} cargando={exportando} disabled={!avances?.length}><Download size={15} /> Excel</Boton>
        </>} />

      {error && <p className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">No se pudieron cargar los avances: {error}</p>}
      {!avances && !error ? <Cargando texto="Cargando la carpeta…" /> : avances && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Dato t="Avances registrados" v={String(avances.length)} />
            <Dato t="Días con avance" v={String(diasConAvance)} />
            <Dato t="Etapa actual" v={ultimo?.etapa || '—'} />
            <Dato t="Último avance" v={ultimo ? `${fechaCorta(ultimo.fecha)} · ${horaLima(ultimo.creado_at)}` : '—'} />
          </div>

          <div className="grid gap-4 lg:grid-cols-[300px_1fr] xl:grid-cols-[340px_1fr]">
            <Tarjeta className="h-fit p-4 lg:sticky lg:top-4">
              <p className="font-bold text-acero-900">Avance por etapa</p>
              <p className="mb-3 text-xs text-acero-500">Días con avance y horas de los técnicos (las horas, con las marcas de los últimos 35 días).</p>
              <ol className="space-y-2.5">
                {porEtapa.map((x, i) => {
                  const actual = x.etapa === ultimo?.etapa;
                  return (
                    <li key={x.etapa}>
                      <button onClick={() => setEtapaFiltro(etapaFiltro === x.etapa ? '' : x.etapa)} className="w-full text-left">
                        <div className="flex items-center justify-between gap-2 text-sm">
                          <span className={`truncate ${actual ? 'font-bold text-acero-900' : x.registros ? 'font-medium text-acero-800' : 'text-acero-400'}`}>{i + 1}. {x.etapa}</span>
                          {actual ? <Insignia tono="ambar">actual</Insignia> : x.registros ? <span className="text-xs tabular text-acero-500">{x.dias} d</span> : null}
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-acero-100">
                          <div className="h-full rounded-full" style={{ width: `${(x.dias / maxDias) * 100}%`, background: actual ? '#F5A524' : '#2A5580' }} />
                        </div>
                        {x.registros > 0 && <p className="mt-0.5 text-[11px] text-acero-500">{x.registros} registro(s){x.min > 0 ? ` · ${duracion(Math.round(x.min))} trabajadas` : ''} · último {fechaCorta(x.ultimo!)}</p>}
                      </button>
                    </li>
                  );
                })}
              </ol>
            </Tarjeta>

            <div>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <select value={etapaFiltro} onChange={(e) => setEtapaFiltro(e.target.value)} className="rounded-xl bg-white px-3 py-2 text-sm ring-1 ring-acero-200" aria-label="Filtrar por etapa">
                  <option value="">Todas las etapas</option>
                  {etapas.map((e) => <option key={e} value={e}>{e}</option>)}
                </select>
                <select value={trabFiltro} onChange={(e) => setTrabFiltro(e.target.value)} className="rounded-xl bg-white px-3 py-2 text-sm ring-1 ring-acero-200" aria-label="Filtrar por trabajador">
                  <option value="">Todos los trabajadores</option>
                  {tecnicos.map((t) => <option key={t!.id} value={t!.id}>{nombreCompleto(t!)}</option>)}
                </select>
                {(etapaFiltro || trabFiltro) && <button onClick={() => { setEtapaFiltro(''); setTrabFiltro(''); }} className="text-sm font-semibold text-acero-500 hover:text-acero-800">Quitar filtros</button>}
              </div>

              {lista.length === 0 ? (
                <Tarjeta><Vacio icono={<ClipboardList />} titulo={avances.length ? 'Ningún avance con esos filtros' : 'Todavía no hay avances'}
                  texto={avances.length ? undefined : 'Los técnicos los registran desde la app, en la pestaña Obra o al marcar su salida.'} /></Tarjeta>
              ) : [...porDia.entries()].map(([fecha, items]) => (
                <div key={fecha} className="mb-4">
                  <p className="mb-2 text-sm font-bold text-acero-700">{mayus(fechaLarga(fecha))} <span className="font-normal text-acero-400">· {items.length} avance(s)</span></p>
                  <div className="space-y-2">
                    {items.map((a) => {
                      const t = d.trab.get(a.trabajador_id);
                      const dist = a.lat != null && a.lng != null ? distanciaM(a.lat, a.lng, obra.lat, obra.lng) : null;
                      return (
                        <Tarjeta key={a.id} className="p-4">
                          <div className="flex items-start gap-3">
                            {t && <Avatar nombres={t.nombres} apellidos={t.apellidos} size={36} color={d.emp.get(t.empresa_id)?.color} foto={t.foto_enrolamiento} />}
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                <p className="font-semibold text-acero-900">{t ? nombreCompleto(t) : 'Trabajador'}</p>
                                <span className="text-xs text-acero-500">{t?.cargo}</span>
                                <span className="ml-auto text-xs font-semibold tabular text-acero-500">{horaLima(a.creado_at)}</span>
                              </div>
                              <div className="mt-1 flex flex-wrap gap-1">
                                <Insignia tono="ambar">{a.etapa}</Insignia>
                                {a.sin_conexion && <Insignia tono="violeta"><CloudOff size={11} /> Sin señal, enviado después</Insignia>}
                                {dist != null && <Insignia tono={dist <= obra.radio_m ? 'verde' : 'ambar'}><MapPin size={11} /> {dist <= obra.radio_m ? 'En la obra' : `A ${textoDistancia(dist)} de la obra`}</Insignia>}
                              </div>
                              <p className="mt-2 whitespace-pre-line text-sm text-acero-800">{a.descripcion}</p>
                              {a.fotos.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{a.fotos.map((f) => <Miniatura key={f} ruta={f} onAbrir={setFoto} />)}</div>}
                            </div>
                          </div>
                        </Tarjeta>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {foto && <Modal abierto onCerrar={() => setFoto(null)} titulo="Foto del avance" ancho="max-w-3xl"><img src={foto} alt="Foto del avance" className="max-h-[75vh] w-full rounded-xl object-contain" /></Modal>}
      {editar && <FormObra o={obra} onCerrar={() => setEditar(false)} />}
    </div>
  );
}

function Dato({ t, v }: { t: string; v: string }) {
  return (
    <Tarjeta className="p-4">
      <p className="text-xs font-semibold text-acero-500">{t}</p>
      <p className="mt-1 line-clamp-2 text-lg font-extrabold leading-tight text-acero-900" title={v}>{v}</p>
    </Tarjeta>
  );
}

function Miniatura({ ruta, onAbrir }: { ruta: string; onAbrir: (url: string) => void }) {
  const url = useFoto(ruta);
  return (
    <button onClick={() => url && onAbrir(url)} className="grid h-20 w-20 place-items-center overflow-hidden rounded-xl bg-acero-100 text-acero-400 ring-1 ring-acero-200" aria-label="Ver foto">
      {url ? <img src={url} alt="Foto del avance" className="h-full w-full object-cover" /> : <Camera size={20} />}
    </button>
  );
}
