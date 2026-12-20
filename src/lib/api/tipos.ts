import type {
  Adenda, AprobacionHE, Alerta, Avance, CapturaFacial, Config, Empresa, EventoTiempoReal, Marcacion, Obra,
  PerfilTrabajador, ResultadoAvance, ResultadoMarca, Snapshot, SolicitudAvance, SolicitudMarca, Trabajador, Contrato, Ubicacion,
} from '../types';

export interface ResultadoSimple { ok: boolean; mensaje: string; }

/** Marca guardada sin señal que el servidor no aceptó (por ejemplo, el rostro no coincidió). */
export interface MarcaRechazada { id: string; hora_dispositivo: string; rechazo: string; }

export interface SolicitudFirma {
  trabajador_id: string;
  adenda_id: string;
  captura: CapturaFacial;
  ubicacion: Ubicacion | null;
  dispositivo_id: string;
}

/** Contrato común para el modo local (demo sin internet) y el modo Supabase (en vivo). */
export interface Api {
  modo: 'local' | 'supabase';

  // ---------- App del trabajador
  empresas(): Promise<Empresa[]>;
  perfil(empresaId: string, dni: string): Promise<PerfilTrabajador | null>;
  enrolar(trabajadorId: string, codigo: string, captura: CapturaFacial, dispositivoId: string): Promise<ResultadoSimple>;
  marcar(req: SolicitudMarca): Promise<ResultadoMarca>;
  historial(trabajadorId: string, desde: string): Promise<{ marcas: Marcacion[]; aprobaciones: AprobacionHE[]; avances: Avance[] }>;
  verAdenda(trabajadorId: string, adendaId: string): Promise<void>;
  firmarAdenda(req: SolicitudFirma): Promise<ResultadoSimple & { adenda?: Adenda }>;
  /** Avance del día. Primero se guarda en el celular y después se envía: no se pierde si falla la señal o el servidor. */
  registrarAvance(req: SolicitudAvance): Promise<ResultadoAvance>;
  /** Avances guardados en el celular que aún no llegan al servidor (solo los del trabajador indicado).
   *  `rechazo` = el servidor dijo que no son válidos: no se reenvían solos, el trabajador los corrige o descarta. */
  avancesPendientes(trabajadorId: string): Promise<(SolicitudAvance & { rechazo?: string })[]>;
  descartarAvancePendiente(id: string): Promise<void>;
  marcasRechazadas(trabajadorId: string): Promise<MarcaRechazada[]>;
  descartarMarcaRechazada(id: string): Promise<void>;
  /** Borra del celular los datos guardados del trabajador (al salir). Las marcas por enviar se quedan. */
  olvidarPerfilGuardado(): Promise<void>;
  pendientesSinConexion(): Promise<number>;
  enviarPendientes(): Promise<number>;

  // ---------- Panel administrativo
  sesionAdmin(): Promise<{ email: string } | null>;
  ingresarAdmin(email: string, clave: string): Promise<ResultadoSimple>;
  salirAdmin(): Promise<void>;
  snapshot(desde: string): Promise<Snapshot>;
  guardarEmpresa(e: Empresa): Promise<void>;
  guardarObra(o: Obra): Promise<Obra>;
  guardarTrabajador(t: Trabajador, contrato?: Contrato): Promise<Trabajador>;
  reiniciarRostro(trabajadorId: string): Promise<string>;
  guardarConfig(c: Config): Promise<void>;
  enviarAdenda(contratoId: string, nuevaFechaFin: string): Promise<Adenda>;
  resolverAlerta(id: string, estado: Alerta['estado']): Promise<void>;
  resolverHorasExtra(items: { trabajador_id: string; fecha: string }[], estado: AprobacionHE['estado']): Promise<void>;
  cargarDemo(): Promise<void>;
  urlFoto(ruta: string | null): Promise<string | null>;
  /** Todo el historial de avances de una obra (la carpeta de la obra). */
  avancesDeObra(obraId: string): Promise<Avance[]>;

  // ---------- Tiempo real
  suscribir(cb: (e: EventoTiempoReal) => void): () => void;
}

export type { Trabajador };
