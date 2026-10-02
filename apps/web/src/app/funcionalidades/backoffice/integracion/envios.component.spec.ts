import { describe, expect, it, vi } from 'vitest';

import { montarComponente } from '../admin/pruebas-admin.fixtures';
import { ClaveApiService } from './clave-api.service';
import { EnviosComponent } from './envios.component';
import type { EstadisticasEnvios, FilaEnvio } from './envios.logica';
import { IntegracionService } from './integracion.service';

function aviso(n: number): FilaEnvio {
  return {
    avisoId: `2222222${n}-2222-2222-2222-22222222222${n}`,
    numeroExpediente: `QTP-2026-00000${n}`,
    estadoNotificado: n % 2 === 0 ? 'rechazado' : 'aprobado',
    accion: n % 2 === 0 ? 'rechazar' : 'aprobar',
    destino: 'mock',
    resultado: n <= 6 ? 'enviado' : 'no_enviado',
    intentos: n <= 6 ? 1 : 3,
    hashCuerpo: 'c'.repeat(64),
    kid: 'custodia',
    huella: 'a'.repeat(64),
    proximoIntentoEn: null,
    actualizadoEn: '2026-10-01T12:00:00+00:00',
    ultimoError: n > 6 ? 'destino_no_disponible' : null,
  };
}

function pendiente(n: number): FilaEnvio {
  return { ...aviso(n), resultado: 'pendiente', intentos: 0, ultimoError: null };
}

const AVISOS = Array.from({ length: 9 }, (_, i) => aviso(i + 1));
const PENDIENTES = [pendiente(1), pendiente(2)];

const ESTADISTICAS: EstadisticasEnvios = {
  pendientes: 2,
  enviados: 6,
  fallidos: 3,
  porDestino: [{ etiqueta: 'mock', count: 8 }, { etiqueta: 'real', count: 1 }],
  porCausa: [{ etiqueta: 'destino_no_disponible', count: 3 }],
};

function servicioFalso(filas: FilaEnvio[] = AVISOS, estadisticas: EstadisticasEnvios = ESTADISTICAS) {
  const listarAvisos = vi.fn(async (_key: string, _jwt: string | null, opciones: { cursor?: string | null; resultado?: string | null }) => {
    if (opciones.cursor) return { filas: filas.slice(8), siguienteCursor: null };
    return { filas: filas.slice(0, 8), siguienteCursor: filas.length > 8 ? 'c1' : null };
  });
  const conteosAvisos = vi.fn(async () => ({ enviados: 6, noEnviados: 3, pendientes: 2 }));
  const estadisticasAvisos = vi.fn(async () => estadisticas);
  const enviarAviso = vi.fn(async (_k: string, _j: string | null, avisoId: string) => ({ avisoId, ok: true, httpStatus: 200, causaVisible: null, motivo: null }));
  const reintentarAviso = vi.fn(async (_k: string, _j: string | null, avisoId: string) => ({ avisoId, ok: true, httpStatus: 200, causaVisible: null, motivo: null }));
  const enviarMasivo = vi.fn(async (_k: string, _j: string | null, ids: readonly string[]) => ({
    loteId: 'lote-1',
    resultados: ids.map((avisoId, i) => ({ avisoId, ok: i === 0, httpStatus: i === 0 ? 200 : 500, causaVisible: i === 0 ? null : 'destino_no_disponible', motivo: null })),
  }));
  const historialAviso = vi.fn(async () => [
    { origen: 'auto', intentoN: 3, iniciadoEn: '2026-10-01T11:00:00+00:00', ok: false, httpStatus: 500, causaVisible: 'destino_no_disponible', actorSub: null, actorRol: null, accion: null },
    { origen: 'manual', intentoN: null, iniciadoEn: '2026-10-01T12:00:00+00:00', ok: true, httpStatus: 200, causaVisible: null, actorSub: 'uid-validador', actorRol: 'validador', accion: 'reintentar' },
  ]);
  return {
    listarAvisos,
    conteosAvisos,
    estadisticasAvisos,
    enviarAviso,
    reintentarAviso,
    enviarMasivo,
    historialAviso,
    jwtValidador: vi.fn(async () => 'jwt-validador'),
  };
}

async function montar(
  key = 'qtp_test0000000000000000000000000000000000000000000000000000000000',
  filas: FilaEnvio[] = AVISOS,
) {
  const integracion = servicioFalso(filas);
  const claves = { valor: () => key };
  const montaje = await montarComponente(EnviosComponent, [
    { provide: IntegracionService, useValue: integracion },
    { provide: ClaveApiService, useValue: claves },
  ]);
  return { ...montaje, integracion };
}

describe('EnviosComponent', () => {
  it('pinta conteos y tabla de ocho filas, y la segunda página trae una', async () => {
    const { porTestid, todos, pulsar, esperarA } = await montar();
    await esperarA(() => todos('fila-envio-' + AVISOS[0]?.avisoId).length > 0, 'las filas');

    expect(porTestid('envios-conteos-enviados')?.textContent).toContain('6');
    expect(porTestid('envios-conteos-no-enviados')?.textContent).toContain('3');
    const paginaUno = porTestid('tabla-envios')?.querySelectorAll('tbody tr') ?? [];
    expect(paginaUno).toHaveLength(8);

    await pulsar('btn-envios-siguiente');
    await esperarA(() => porTestid('envios-pagina')?.textContent?.includes('Página 2') === true, 'la página 2');
    const paginaDos = porTestid('tabla-envios')?.querySelectorAll('tbody tr') ?? [];
    expect(paginaDos).toHaveLength(1);
    expect(porTestid<HTMLButtonElement>('btn-envios-siguiente')?.disabled).toBe(true);
  });

  it('sin api key no llama al servicio y explica cómo cargarla', async () => {
    const { porTestid, integracion } = await montar('');
    expect(porTestid('envios-sin-clave')).not.toBeNull();
    expect(porTestid('tabla-envios')).toBeNull();
    expect(integracion.listarAvisos).not.toHaveBeenCalled();
    expect(integracion.conteosAvisos).not.toHaveBeenCalled();
  });

  it('el detalle muestra hash, kid, error y causa, nunca una clave privada', async () => {
    const { porTestid, pulsar, esperarA } = await montar();
    const id = AVISOS[7]?.avisoId ?? '';
    await esperarA(() => porTestid('fila-envio-' + id) !== null, 'la fila 8');
    await pulsar('btn-envio-detalle-' + id);
    const detalle = porTestid('detalle-envio-' + id);
    expect(detalle?.textContent).toContain('hash del cuerpo');
    expect(detalle?.textContent).toContain('custodia');
    expect(detalle?.textContent).toContain('destino_no_disponible');
    expect(porTestid('causa-fallo-' + id)?.textContent).toContain('Destino no disponible');
    expect((detalle?.textContent ?? '').toLowerCase()).not.toContain('clave privada');
  });

  it('filtrar por resultado reinicia la página y consulta con el filtro', async () => {
    const { escribir, pulsar, integracion, esperarA, porTestid } = await montar();
    await esperarA(() => porTestid('select-envios-resultado') !== null, 'el filtro');
    await escribir('select-envios-resultado', 'no_enviado', 'change');
    await pulsar('btn-filtrar-envios');
    const ultima = integracion.listarAvisos.mock.calls.at(-1);
    expect(ultima?.[2]).toMatchObject({ resultado: 'no_enviado', cursor: null });
  });

  it('un fallo del servicio se muestra como aviso y deja la tabla vacía', async () => {
    const integracion = servicioFalso();
    integracion.listarAvisos.mockRejectedValueOnce(new Error('api_key_invalida'));
    const { porTestid, esperarA } = await montarComponente(EnviosComponent, [
      { provide: IntegracionService, useValue: integracion },
      { provide: ClaveApiService, useValue: { valor: () => 'qtp_test' } },
    ]).then((m) => ({ ...m, integracion }));
    await esperarA(() => porTestid('aviso-envios-error') !== null, 'el aviso de error');
    expect(porTestid('aviso-envios-error')?.textContent).toContain('api_key_invalida');
  });

  it('selecciona, pide confirmación y muestra parciales del lote', async () => {
    const { porTestid, marcar, pulsar, integracion, esperarA } = await montar(undefined, PENDIENTES);
    const [a, b] = PENDIENTES;
    await esperarA(() => porTestid('check-envio-' + a?.avisoId) !== null, 'las casillas');
    await marcar('check-envio-' + a?.avisoId, true);
    await marcar('check-envio-' + b?.avisoId, true);
    await pulsar('btn-enviar-masivo');
    await esperarA(() => porTestid('dialogo-confirmar-masivo') !== null, 'el diálogo');
    expect(integracion.enviarMasivo).not.toHaveBeenCalled();
    await pulsar('btn-confirmar-masivo');
    await esperarA(() => porTestid('resultado-masivo-por-aviso') !== null, 'los resultados');
    expect(integracion.enviarMasivo).toHaveBeenCalledTimes(1);
    const resultados = porTestid('resultado-masivo-por-aviso')?.textContent ?? '';
    expect(resultados).toContain('Enviado');
    expect(resultados).toContain('Destino no disponible');
  });

  it('cancelar la confirmación no envía nada', async () => {
    const { marcar, pulsar, integracion, esperarA, porTestid } = await montar(undefined, PENDIENTES);
    const [a] = PENDIENTES;
    await esperarA(() => porTestid('check-envio-' + a?.avisoId) !== null, 'la casilla');
    await marcar('check-envio-' + a?.avisoId, true);
    await pulsar('btn-enviar-masivo');
    await pulsar('btn-cancelar-masivo');
    expect(integracion.enviarMasivo).not.toHaveBeenCalled();
    expect(porTestid('resultado-masivo-por-aviso')).toBeNull();
  });

  it('un aviso enviado no ofrece reintento', async () => {
    const { porTestid, esperarA } = await montar();
    const id = AVISOS[0]?.avisoId ?? '';
    await esperarA(() => porTestid('fila-envio-' + id) !== null, 'la fila enviada');
    expect(porTestid('btn-reintentar-' + id)).toBeNull();
    const fallido = AVISOS[7]?.avisoId ?? '';
    expect(porTestid('btn-reintentar-' + fallido)).not.toBeNull();
  });

  it('las estadísticas del período y sus desgloses se pintan', async () => {
    const { porTestid, esperarA } = await montar();
    await esperarA(() => porTestid('estadisticas-envios') !== null, 'las estadísticas');
    expect(porTestid('estadisticas-enviados')?.textContent).toContain('6');
    expect(porTestid('desglose-destino')?.textContent).toContain('Simulado');
    expect(porTestid('desglose-causa')?.textContent).toContain('Destino no disponible');
  });
});
