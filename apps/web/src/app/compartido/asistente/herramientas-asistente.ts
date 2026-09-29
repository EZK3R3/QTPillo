import { Injectable, Injector, inject } from '@angular/core';
import type { EstadisticasPublicasV1 } from '@contratos/generated/ts/estadisticas_publicas.v1';

import {
  evaluarDigito,
  evaluarPicoPlaca,
  momentoEnZona,
  reglasVigentes,
  semanaDePicoPlaca,
  ZONA_POR_DEFECTO,
  type CiudadPicoPlaca,
  type DiaNoHabil,
  type ReglaPicoPlaca,
  type ResultadoPicoPlaca,
  type TipoVehiculo,
} from '../../funcionalidades/infracciones/picoplaca';
import {
  formatearCop,
  seleccionarParametroVigente,
  valorDeInfraccion,
  type Infraccion,
  type LiteralInfraccion,
  type ParametroAnual,
  type ValorComparendo,
} from '../../funcionalidades/infracciones/valores';
import type { ResultadoVerificacion } from '../../funcionalidades/verificacion/verificacion.logica';
import { VerificacionService } from '../../funcionalidades/verificacion/verificacion.service';
import type { Superficie } from '../superficie/superficie';
import { presentarEstado } from '../ui/estados';
import { MARCADOR_PLACA, acotarResultado, ocultarEnValor, type Llamada, type MapaPlacas, type NombreHerramienta } from './asistente.logica';

/**
 * Superficie fijada en compilación (`define` de angular.json, como en `app.routes.ts`); sin ella (`todo`, `ng test`) no
 * existe.
 */
declare const QX_SUPERFICIE: Superficie | undefined;

/*
 * DA-54 y DD-10: el catálogo de infracciones y las cifras públicas son del portal. Cada condición repite
 * `typeof QX_SUPERFICIE …` en línea: con el `define`, esbuild la pliega y en el build `backoffice` el `import()` ni
 * siquiera se emite (`verificar-chunks.mjs` lo comprueba). La lógica pura de `valores.ts` y `picoplaca.ts` y la
 * verificación pública sí existen en las tres superficies.
 */
const cargarCatalogo =
  typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice'
    ? () => import('../../funcionalidades/infracciones/catalogo.service').then((m) => m.CatalogoService)
    : null;
const cargarCifras =
  typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice'
    ? () => import('../../funcionalidades/transparencia/estadisticas-publicas.service').then((m) => m.EstadisticasPublicasService)
    : null;

/** Resultado de una herramienta: objeto JSON sin placa ni datos personales, de 4 KiB o menos. */
export type ResultadoHerramienta = Record<string, unknown>;

/** Lo que la herramienta necesita del dispositivo: el mapa de placas de la conversación y la hora actual. */
export interface ContextoHerramienta {
  readonly placas: MapaPlacas;
  readonly ahora: Date;
}

const noDisponible = (motivo: string): ResultadoHerramienta => ({ disponible: false, motivo });

// ---------------------------------------------------------------------------------------------
// Revalidación de argumentos (el dominio ya los validó; aquí se vuelve a comprobar antes de usarlos)
// ---------------------------------------------------------------------------------------------

export const TIPOS_VEHICULO: readonly TipoVehiculo[] = ['carro', 'moto', 'taxi', 'bus', 'camion', 'otro'];

export interface ArgumentosPicoPlaca {
  readonly ciudad: string;
  readonly tipo_vehiculo: TipoVehiculo;
  readonly placa: string | null;
  readonly digito: number | null;
  readonly fecha: string | null;
  readonly hora: string | null;
}

const FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const CODIGO_INFRACCION = /^[A-Z]\.\d{2}$/;
const NUMERO_EXPEDIENTE = /^QTP-\d{4}-\d{6}$/;

type Argumentos = Llamada['argumentos'];

const soloClaves = (argumentos: Argumentos, permitidas: readonly string[]): boolean =>
  Object.keys(argumentos).every((clave) => permitidas.includes(clave));

function fechaValida(texto: string): boolean {
  const m = FECHA.exec(texto);
  if (!m) return false;
  const [anio, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const control = new Date(Date.UTC(anio, mes - 1, dia));
  return control.getUTCMonth() === mes - 1 && control.getUTCDate() === dia;
}

/** `codigo` opcional `X.NN`; nada más. `null` si no son válidos. */
export function argumentosInfracciones(argumentos: Argumentos): { readonly codigo: string | null } | null {
  if (!soloClaves(argumentos, ['codigo'])) return null;
  const codigo = argumentos['codigo'];
  if (codigo === undefined) return { codigo: null };
  return typeof codigo === 'string' && CODIGO_INFRACCION.test(codigo) ? { codigo } : null;
}

/** Ciudad (2-60), tipo, marcador `[PLACA_n]`, dígito 0-9, fecha `AAAA-MM-DD` y hora `HH:mm`. `null` si algo no cumple. */
export function argumentosPicoPlaca(argumentos: Argumentos): ArgumentosPicoPlaca | null {
  if (!soloClaves(argumentos, ['ciudad', 'tipo_vehiculo', 'placa', 'digito', 'fecha', 'hora'])) return null;
  const { ciudad, tipo_vehiculo: tipo, placa, digito, fecha, hora } = argumentos;
  if (typeof ciudad !== 'string' || ciudad.trim().length < 2 || ciudad.length > 60) return null;
  if (tipo !== undefined && !(TIPOS_VEHICULO as readonly unknown[]).includes(tipo)) return null;
  if (placa !== undefined && (typeof placa !== 'string' || !MARCADOR_PLACA.test(placa))) return null;
  if (digito !== undefined && (typeof digito !== 'number' || !Number.isInteger(digito) || digito < 0 || digito > 9)) return null;
  if (fecha !== undefined && (typeof fecha !== 'string' || !fechaValida(fecha))) return null;
  if (hora !== undefined && (typeof hora !== 'string' || !HORA.test(hora))) return null;
  return {
    ciudad: ciudad.trim(),
    tipo_vehiculo: (tipo as TipoVehiculo | undefined) ?? 'carro',
    placa: (placa as string | undefined) ?? null,
    digito: (digito as number | undefined) ?? null,
    fecha: (fecha as string | undefined) ?? null,
    hora: (hora as string | undefined) ?? null,
  };
}

/** `numero` `QTP-AAAA-NNNNNN`; nada más. */
export function argumentosVerificacion(argumentos: Argumentos): { readonly numero: string } | null {
  if (!soloClaves(argumentos, ['numero'])) return null;
  const numero = argumentos['numero'];
  return typeof numero === 'string' && NUMERO_EXPEDIENTE.test(numero) ? { numero } : null;
}

// ---------------------------------------------------------------------------------------------
// Resultados (funciones puras sobre las filas del catálogo y las respuestas públicas)
// ---------------------------------------------------------------------------------------------

/** Pesos colombianos con espacio normal (sin el espacio duro de `Intl`): «$ 1.423.500». */
export function pesos(valor: number | null): string | null {
  return valor === null ? null : formatearCop(valor).replace(/\s/g, ' ');
}

/** Códigos del piloto primero (C.02, C.03, C.14, C.24, B.03); el resto, en su orden. */
const CODIGOS_PILOTO = ['C.02', 'C.03', 'C.14', 'C.24', 'B.03'];

export interface DatosCatalogo {
  readonly infracciones: readonly Infraccion[];
  readonly literales: readonly LiteralInfraccion[];
  readonly parametros: readonly ParametroAnual[];
  readonly valores: readonly ValorComparendo[];
}

/**
 * Catálogo de infracciones: con `codigo`, la ficha (descripción, literales, cuantía en SMLDV, valor del año en pesos,
 * descuentos, inmovilización, fuente y si está verificada); sin él, la lista de códigos con su descripción.
 */
export function resultadoInfracciones(datos: DatosCatalogo, codigo: string | null, ahora: Date): ResultadoHerramienta {
  const parametro = seleccionarParametroVigente(datos.parametros, ahora);
  const base = {
    disponible: true,
    anio: parametro?.anio ?? null,
    valor_smldv: parametro?.valor_smldv === null || parametro?.valor_smldv === undefined ? null : pesos(Number(parametro.valor_smldv)),
    fuente_valor_smldv: parametro?.decreto ?? null,
  };
  const vigentes = datos.infracciones.filter((i) => i.vigente);
  if (codigo === null) {
    const orden = (c: string) => (CODIGOS_PILOTO.includes(c) ? CODIGOS_PILOTO.indexOf(c) : CODIGOS_PILOTO.length);
    const lista = [...vigentes].sort((a, b) => orden(a.codigo) - orden(b.codigo));
    return {
      ...base,
      total: vigentes.length,
      infracciones: lista.map((i) => ({ codigo: i.codigo, descripcion: i.descripcion.slice(0, 120), cuantia_smldv: Number(i.cuantia_smldv) })),
    };
  }
  const infraccion = vigentes.find((i) => i.codigo === codigo);
  if (!infraccion) return { ...base, encontrado: false, codigo, codigos_disponibles: vigentes.map((i) => i.codigo) };
  const valor = valorDeInfraccion(infraccion, datos.valores, parametro);
  return {
    ...base,
    encontrado: true,
    codigo: infraccion.codigo,
    descripcion: infraccion.descripcion,
    categoria: infraccion.categoria,
    articulo: infraccion.articulo_cnt,
    literales: datos.literales
      .filter((l) => l.codigo_infraccion === infraccion.codigo)
      .map((l) => ({ literal: l.literal, descripcion: l.descripcion.slice(0, 200) })),
    cuantia_smldv: valor.smldv,
    valor: pesos(valor.cop),
    valor_calculado: valor.calculado,
    valor_medios_electronicos: pesos(valor.mediosElectronicos),
    valor_con_descuento_50: pesos(valor.descuento50),
    valor_con_descuento_25: pesos(valor.descuento25),
    inmoviliza: infraccion.inmoviliza,
    fuente: valor.fuente ?? infraccion.fuente_normativa,
    verificado: infraccion.verificado && valor.verificado,
  };
}

const DIAS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];

/** Nombre del día ISO (lunes = 1). */
export function nombreDia(diaSemana: number): string {
  return DIAS[diaSemana - 1] ?? '';
}

const sinTildes = (texto: string): string =>
  texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Ciudad del catálogo por su nombre sin tildes ni mayúsculas: igual, luego una contiene a la otra al inicio, luego dentro. */
export function buscarCiudad(ciudades: readonly CiudadPicoPlaca[], nombre: string): CiudadPicoPlaca | null {
  const buscado = sinTildes(nombre);
  if (!buscado) return null;
  const normales = ciudades.map((c) => [c, sinTildes(c.nombre)] as const);
  return (
    normales.find(([, n]) => n === buscado)?.[0] ??
    normales.find(([, n]) => n.startsWith(`${buscado} `) || buscado.startsWith(`${n} `))?.[0] ??
    normales.find(([, n]) => n.includes(buscado))?.[0] ??
    null
  );
}

const horaCorta = (hora: string): string => hora.slice(0, 5);

export interface DatosPicoPlaca {
  readonly ciudades: readonly CiudadPicoPlaca[];
  readonly reglas: readonly ReglaPicoPlaca[];
  readonly diasNoHabiles: readonly DiaNoHabil[];
}

/**
 * Pico y placa con los motores de `picoplaca.ts`: con la placa (recuperada en el dispositivo desde su marcador) o con un
 * dígito, si aplica en la fecha y hora; sin ninguno, la semana con los dígitos de cada día. Sin hora, la respuesta dice
 * si el vehículo queda restringido ese día (dentro de la franja). La placa nunca va en el resultado: solo su marcador.
 */
export function resultadoPicoPlaca(datos: DatosPicoPlaca, argumentos: ArgumentosPicoPlaca, placa: string | null, ahora: Date): ResultadoHerramienta {
  const ciudad = buscarCiudad(datos.ciudades, argumentos.ciudad);
  if (!ciudad) {
    return { disponible: true, ciudad_reconocida: false, ciudades_disponibles: datos.ciudades.map((c) => c.nombre) };
  }
  const zona = ciudad.timezone || ZONA_POR_DEFECTO;
  const hoy = momentoEnZona(ahora, zona);
  const fecha = argumentos.fecha ?? hoy?.fecha ?? '';
  const conHora = argumentos.hora ?? (argumentos.fecha === null ? (hoy?.hora ?? null) : null);
  const fechaHora = `${fecha}T${conHora ?? '00:00'}`;
  const tipo = argumentos.tipo_vehiculo;
  const comun = { disponible: true, ciudad_reconocida: true, ciudad: ciudad.nombre, tipo_vehiculo: tipo };
  const delTipo = datos.reglas.some((r) => r.ciudad_id === ciudad.codigo_dane && r.tipo_vehiculo === tipo);

  if (placa === null && argumentos.digito === null) {
    const semana = semanaDePicoPlaca(fecha, ciudad.codigo_dane, tipo, datos.reglas, datos.diasNoHabiles);
    const reglas = semana.flatMap((d) => (d.regla ? [d.regla] : []));
    return {
      ...comun,
      consulta: 'semana',
      tipo_regulado: delTipo,
      semana: semana.map((d) => ({
        fecha: d.fecha,
        dia: nombreDia(d.diaSemana),
        digitos: d.regla ? [...d.regla.digitos] : [],
        posicion_digito: d.regla?.posicion_digito ?? null,
        franja: d.regla ? { inicio: horaCorta(d.regla.hora_inicio), fin: horaCorta(d.regla.hora_fin) } : null,
        dia_no_habil: d.diaNoHabil && d.regla && !d.regla.aplica_dias_no_habiles ? d.diaNoHabil.descripcion : null,
      })),
      exenciones: (reglas[0]?.exenciones ?? []).slice(0, 8),
      fuente: reglas[0]?.fuente_normativa ?? null,
      verificado: reglas.length > 0 && reglas.every((r) => r.verificado),
    };
  }

  let resultado: ResultadoPicoPlaca;
  if (placa !== null) {
    resultado = evaluarPicoPlaca({ placa, tipoVehiculo: tipo, fechaHora, ciudad, reglas: datos.reglas, diasNoHabiles: datos.diasNoHabiles });
  } else {
    const momento = momentoEnZona(fechaHora, zona);
    const delDia = momento ? reglasVigentes(datos.reglas, ciudad.codigo_dane, tipo, momento.fecha).find((r) => r.dia_semana === momento.diaSemana) : undefined;
    resultado = evaluarDigito({
      digito: argumentos.digito ?? -1,
      posicion: delDia?.posicion_digito ?? 'ultimo',
      tipoVehiculo: tipo,
      fechaHora,
      ciudad,
      reglas: datos.reglas,
      diasNoHabiles: datos.diasNoHabiles,
    });
  }
  return {
    ...comun,
    consulta: placa !== null ? 'placa' : 'digito',
    ...(placa !== null ? { placa: argumentos.placa } : {}),
    fecha: resultado.momento.fecha,
    dia: nombreDia(resultado.momento.diaSemana),
    hora_consultada: conHora,
    motivo: resultado.motivo,
    aplica_a_esa_hora: conHora === null ? null : resultado.aplica,
    restringido_ese_dia: resultado.motivo === 'aplica' || resultado.motivo === 'fuera_de_horario',
    digito: resultado.digito ?? null,
    posicion_digito: resultado.regla?.posicion_digito ?? null,
    digitos_restringidos: resultado.regla ? [...resultado.regla.digitos] : [],
    franja: resultado.franja ? { inicio: horaCorta(resultado.franja.inicio), fin: horaCorta(resultado.franja.fin) } : null,
    dia_no_habil: resultado.diaNoHabil?.descripcion ?? null,
    exenciones: resultado.exenciones.slice(0, 8),
    fuente: resultado.fuente ?? null,
    verificado: resultado.verificado,
  };
}

/** Resumen público de `verificar_expediente()`: estado para el público, cadena, evidencias, sellos y firma; nunca PII. */
export function resultadoVerificacion(resultado: ResultadoVerificacion): ResultadoHerramienta {
  switch (resultado.estado) {
    case 'valido': {
      const d = resultado.datos;
      const sellos = (estado: string) => d.sellos.filter((s) => s.estado === estado).length;
      return {
        disponible: true,
        encontrado: true,
        numero: d.numero_expediente,
        estado: presentarEstado(d.estado).etiqueta,
        ciudad: d.ciudad,
        recibido_el: d.recibido_en.slice(0, 10),
        decidido_el: d.decision_final_en,
        codigo_infraccion: d.codigo_infraccion,
        evidencias: d.evidencias.length,
        cadena_integra: d.cadena.integra,
        eventos_cadena: d.cadena.eventos,
        sellos_confirmados: sellos('confirmado'),
        sellos_pendientes: sellos('pendiente'),
        firmado: d.firma.huella !== null && d.firma.eventos_firmados > 0,
        eventos_firmados: d.firma.eventos_firmados,
      };
    }
    case 'no_encontrado':
      return { disponible: true, encontrado: false, numero: resultado.numero };
    case 'formato_invalido':
      return noDisponible('numero_invalido');
    case 'sin_conexion':
      return noDisponible('sin_conexion');
    default:
      return noDisponible('verificacion_no_disponible');
  }
}

type CifraPublica = EstadisticasPublicasV1['totales']['recibidos'];
const cifra = (c: CifraPublica): number | string => (c.suprimido ? 'suprimida' : c.n);
const periodo = (p: EstadisticasPublicasV1['totales']) => ({
  recibidos: cifra(p.recibidos),
  en_proceso: cifra(p.en_proceso),
  decididos_por_una_persona: cifra(p.decididos_por_persona),
  aprobados: cifra(p.aprobados),
  rechazados: cifra(p.rechazados),
  no_verificables: cifra(p.no_verificables),
});

/**
 * Cifras públicas de la última instantánea (`estadisticas_publicas.v1`): cada cifra redondeada a múltiplos de 5 o
 * `suprimida` si no alcanza el mínimo publicable. `null` = la base aún no calcula ninguna.
 */
export function resultadoCifras(estadisticas: EstadisticasPublicasV1 | null): ResultadoHerramienta {
  if (!estadisticas) return noDisponible('sin_cifras');
  return {
    disponible: true,
    generado_el: estadisticas.generado_en.slice(0, 10),
    minimo_publicable: estadisticas.k,
    totales: periodo(estadisticas.totales),
    ultimos_30_dias: periodo(estadisticas.ultimos_30_dias),
    mediana_horas_hasta_decision_90_dias: estadisticas.mediana_horas_decision_90d,
    expedientes_con_cadena_verificada: cifra(estadisticas.integridad.expedientes),
    expedientes_integros: cifra(estadisticas.integridad.integros),
    aprobados_por_codigo: estadisticas.por_codigo.map((f) => ({ codigo: f.codigo, aprobados: f.suprimido ? 'suprimida' : f.n })),
    por_mes: estadisticas.por_mes.map((m) => ({ mes: m.mes, recibidos: cifra(m.recibidos), aprobados: cifra(m.aprobados) })),
  };
}

// ---------------------------------------------------------------------------------------------
// Ejecutor
// ---------------------------------------------------------------------------------------------

/**
 * Ejecuta en el dispositivo las herramientas que pide el asistente con los motores ya probados de la web: catálogo de
 * infracciones (`CatalogoService` + `valores.ts`), pico y placa (`CatalogoService` + `picoplaca.ts`, con la placa del
 * mapa local), verificación pública (`VerificacionService`) y cifras públicas (`EstadisticasPublicasService`). Revalida
 * los argumentos, oculta cualquier dato personal que quedara en el resultado y lo acota a 4 KiB. Nunca lanza: una
 * falla es un resultado `{ disponible: false, motivo }`. Se carga con `import()` en la primera llamada.
 */
@Injectable({ providedIn: 'root' })
export class HerramientasAsistente {
  private readonly injector = inject(Injector);
  private readonly verificacion = inject(VerificacionService);

  async ejecutar(llamada: Llamada, contexto: ContextoHerramienta): Promise<ResultadoHerramienta> {
    let resultado: ResultadoHerramienta;
    try {
      resultado = await this.despachar(llamada.nombre, llamada.argumentos, contexto);
    } catch {
      resultado = noDisponible('error_herramienta');
    }
    return acotarResultado(ocultarEnValor(resultado) as ResultadoHerramienta);
  }

  private async despachar(nombre: NombreHerramienta, argumentos: Argumentos, contexto: ContextoHerramienta): Promise<ResultadoHerramienta> {
    switch (nombre) {
      case 'consultar_infracciones': {
        const args = argumentosInfracciones(argumentos);
        if (!args) return noDisponible('argumentos_invalidos');
        if (!cargarCatalogo) return noDisponible('herramienta_no_disponible');
        const catalogo = this.injector.get(await cargarCatalogo());
        await catalogo.cargarCatalogo();
        if (catalogo.estadoCatalogo() !== 'listo') return noDisponible(motivoCarga(catalogo.estadoCatalogo()));
        const datos = { infracciones: catalogo.infracciones(), literales: catalogo.literales(), parametros: catalogo.parametros(), valores: catalogo.valores() };
        return resultadoInfracciones(datos, args.codigo, contexto.ahora);
      }
      case 'consultar_pico_y_placa': {
        const args = argumentosPicoPlaca(argumentos);
        if (!args) return noDisponible('argumentos_invalidos');
        const placa = args.placa === null ? null : contexto.placas.resolver(args.placa);
        if (args.placa !== null && placa === null) return noDisponible('placa_no_disponible');
        if (!cargarCatalogo) return noDisponible('herramienta_no_disponible');
        const catalogo = this.injector.get(await cargarCatalogo());
        await catalogo.cargarPicoPlaca();
        if (catalogo.estadoPicoPlaca() !== 'listo') return noDisponible(motivoCarga(catalogo.estadoPicoPlaca()));
        const datos = { ciudades: catalogo.ciudades(), reglas: catalogo.reglas(), diasNoHabiles: catalogo.diasNoHabiles() };
        return resultadoPicoPlaca(datos, args, placa, contexto.ahora);
      }
      case 'verificar_expediente': {
        const args = argumentosVerificacion(argumentos);
        if (!args) return noDisponible('argumentos_invalidos');
        return resultadoVerificacion(await this.verificacion.verificar(args.numero));
      }
      case 'consultar_cifras_publicas': {
        if (Object.keys(argumentos).length) return noDisponible('argumentos_invalidos');
        if (!cargarCifras) return noDisponible('herramienta_no_disponible');
        try {
          return resultadoCifras(await this.injector.get(await cargarCifras()).cargar());
        } catch {
          return noDisponible('cifras_no_disponibles');
        }
      }
    }
  }
}

function motivoCarga(estado: string): string {
  if (estado === 'sin_conexion') return 'sin_conexion';
  return 'catalogo_no_disponible';
}
