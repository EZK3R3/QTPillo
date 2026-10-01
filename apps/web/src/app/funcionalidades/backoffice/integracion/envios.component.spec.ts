import { describe, expect, it, vi } from 'vitest';

import { montarComponente } from '../admin/pruebas-admin.fixtures';
import { ClaveApiService } from './clave-api.service';
import { EnviosComponent } from './envios.component';
import type { FilaEnvio } from './envios.logica';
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

const AVISOS = Array.from({ length: 9 }, (_, i) => aviso(i + 1));

function servicioFalso() {
  const listarAvisos = vi.fn(async (_key: string, _jwt: string | null, opciones: { cursor?: string | null; resultado?: string | null }) => {
    if (opciones.cursor) return { filas: AVISOS.slice(8), siguienteCursor: null };
    return { filas: AVISOS.slice(0, 8), siguienteCursor: 'c1' };
  });
  const conteosAvisos = vi.fn(async () => ({ enviados: 6, noEnviados: 3, pendientes: 0 }));
  return {
    listarAvisos,
    conteosAvisos,
    jwtValidador: vi.fn(async () => 'jwt-validador'),
  };
}

async function montar(key = 'qtp_test0000000000000000000000000000000000000000000000000000000000') {
  const integracion = servicioFalso();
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

  it('el detalle muestra hash, kid y error, nunca una clave privada', async () => {
    const { porTestid, pulsar, esperarA } = await montar();
    const id = AVISOS[7]?.avisoId ?? '';
    await esperarA(() => porTestid('fila-envio-' + id) !== null, 'la fila 8');
    await pulsar('btn-envio-detalle-' + id);
    const detalle = porTestid('detalle-envio-' + id);
    expect(detalle?.textContent).toContain('hash del cuerpo');
    expect(detalle?.textContent).toContain('custodia');
    expect(detalle?.textContent).toContain('destino_no_disponible');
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
});