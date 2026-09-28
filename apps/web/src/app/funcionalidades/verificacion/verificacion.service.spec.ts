import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { PUERTO_MEDICION, type EventoPantalla } from '../../compartido/medicion/puerto-medicion';
import { VERIFICACION_ROTA, VERIFICACION_INTEGRA } from './verificacion.fixtures';
import { VerificacionService } from './verificacion.service';

interface RespuestaRpc {
  readonly data: unknown;
  readonly error: { readonly message: string; readonly code?: string } | null;
}

function montar(respuesta: RespuestaRpc | Error, configurado = true) {
  const rpc = vi.fn(async () => {
    if (respuesta instanceof Error) throw respuesta;
    return respuesta;
  });
  // El cliente simulado no tiene `auth`: si el servicio intentara abrir una sesión, la prueba fallaría.
  TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { configurado, cliente: { rpc } } }] });
  return { servicio: TestBed.inject(VerificacionService), rpc };
}

describe('VerificacionService', () => {
  it('normaliza la entrada y llama a verificar_expediente con el número, sin sesión', async () => {
    const { servicio, rpc } = montar({ data: VERIFICACION_INTEGRA, error: null });
    const r = await servicio.verificar('https://qtpillo.quipux.com/verificar/qtp-2026-000342');
    expect(rpc).toHaveBeenCalledWith('verificar_expediente', { p_numero_expediente: 'QTP-2026-000342' });
    expect(r.estado).toBe('valido');
    expect(r.estado === 'valido' && r.datos.cadena.eventos).toBe(9);
  });

  it('formato inválido: no consulta la base', async () => {
    const { servicio, rpc } = montar({ data: null, error: null });
    expect(await servicio.verificar('QTP-26-42')).toEqual({ estado: 'formato_invalido', numero: 'QTP-26-42' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('sin entorno configurado: sin_configurar sin consultar', async () => {
    const { servicio, rpc } = montar({ data: null, error: null }, false);
    expect((await servicio.verificar('QTP-2026-000342')).estado).toBe('sin_configurar');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('null de la base → no_encontrado, sin distinguir la causa', async () => {
    const { servicio } = montar({ data: null, error: null });
    expect(await servicio.verificar('QTP-2099-999999')).toEqual({ estado: 'no_encontrado', numero: 'QTP-2099-999999' });
  });

  it('una respuesta con campos no declarados no se pinta', async () => {
    const { servicio } = montar({ data: { ...VERIFICACION_INTEGRA, placa: 'ABC123' }, error: null });
    expect(await servicio.verificar('QTP-2026-000342')).toEqual({ estado: 'respuesta_invalida', numero: 'QTP-2026-000342', codigo: 'VER-FORMA' });
  });

  it('una respuesta de otro expediente se rechaza', async () => {
    const { servicio } = montar({ data: VERIFICACION_INTEGRA, error: null });
    expect((await servicio.verificar('QTP-2026-000999')).estado).toBe('respuesta_invalida');
  });

  it('con la medición permitida registra el resultado según la cadena y el código VER-*, nunca el número del expediente', async () => {
    const casos: readonly [RespuestaRpc | Error, string, readonly unknown[]][] = [
      [{ data: VERIFICACION_INTEGRA, error: null }, 'QTP-2026-000342', [{ tipo: 'verificacion', resultado: 'integra' }]],
      [{ data: VERIFICACION_ROTA, error: null }, 'QTP-2026-000343', [{ tipo: 'verificacion', resultado: 'alterada' }]],
      [{ data: null, error: null }, 'QTP-2099-999999', [{ tipo: 'verificacion', resultado: 'no_encontrado' }]],
      [
        { data: null, error: { message: 'TypeError: Failed to fetch' } },
        'QTP-2026-000342',
        [
          { tipo: 'verificacion', resultado: 'error' },
          { tipo: 'error', codigo: 'VER-RED' },
        ],
      ],
      [{ data: null, error: null }, 'QTP-26-42', []],
    ];
    for (const [respuesta, numero, esperados] of casos) {
      TestBed.resetTestingModule();
      const eventos: EventoPantalla[] = [];
      TestBed.configureTestingModule({ providers: [{ provide: PUERTO_MEDICION, useValue: { registrar: (e: EventoPantalla) => eventos.push(e) } }] });
      await montar(respuesta).servicio.verificar(numero);
      expect(eventos, numero).toEqual(esperados);
      expect(JSON.stringify(eventos)).not.toContain(numero);
    }
  });

  it('error de red → sin_conexion; error del servidor o excepción → error con código corto', async () => {
    expect(await montar({ data: null, error: { message: 'TypeError: Failed to fetch' } }).servicio.verificar('QTP-2026-000342')).toEqual({
      estado: 'sin_conexion',
      numero: 'QTP-2026-000342',
      codigo: 'VER-RED',
    });
    TestBed.resetTestingModule();
    expect(await montar({ data: null, error: { message: 'internal', code: 'XX000' } }).servicio.verificar('QTP-2026-000342')).toEqual({
      estado: 'error',
      numero: 'QTP-2026-000342',
      codigo: 'VER-SRV',
    });
    TestBed.resetTestingModule();
    expect((await montar(new Error('boom')).servicio.verificar('QTP-2026-000342')).estado).toBe('error');
  });
});
