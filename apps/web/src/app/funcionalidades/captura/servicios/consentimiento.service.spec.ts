import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { CLAVE_CONSENTIMIENTO, ConsentimientoService, avisoIntegro, type AvisoLegal } from './consentimiento.service';
import { sha256Hex } from './hash.service';

/** E5 — consentimiento: hash de `contenido_md` comparado con `avisos_legales.sha256`, registro local y una vez por versión. */

const TEXTO = '# Aviso de tratamiento de datos\n\nAutorización según la Ley 1581 de 2012 (texto sintético de prueba).';
const AVISO_ID = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';

type Respuesta = { data: unknown; error: { code?: string; message: string } | null } | Error;

function montar(respuesta: Respuesta) {
  const llamadas: string[] = [];
  const cadena = {
    select: vi.fn((columnas: string) => (llamadas.push(`select:${columnas}`), cadena)),
    is: vi.fn((columna: string, valor: unknown) => (llamadas.push(`is:${columna}:${String(valor)}`), cadena)),
    order: vi.fn(() => cadena),
    limit: vi.fn(() => cadena),
    maybeSingle: vi.fn(async () => {
      if (respuesta instanceof Error) throw respuesta;
      return respuesta;
    }),
  };
  const from = vi.fn(() => cadena);
  TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { configurado: true, cliente: { from } } }] });
  return { servicio: TestBed.inject(ConsentimientoService), from, llamadas };
}

async function avisoVigente(): Promise<AvisoLegal> {
  return { id: AVISO_ID, version: '2026-09-v1', titulo: 'Aviso de tratamiento de datos', contenido_md: TEXTO, sha256: await sha256Hex(TEXTO) };
}

describe('ConsentimientoService', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('carga el aviso vigente cuando el SHA-256 del texto recibido coincide con avisos_legales.sha256', async () => {
    const aviso = await avisoVigente();
    const { servicio, from, llamadas } = montar({ data: aviso, error: null });
    expect(await servicio.cargarVigente()).toEqual(aviso);
    expect(from).toHaveBeenCalledWith('avisos_legales');
    expect(llamadas).toContain('is:vigente_hasta:null');
    expect(llamadas.some((l) => l.includes('contenido_md') && l.includes('sha256'))).toBe(true);
  });

  it('si el texto no corresponde a su huella no se ofrece aceptar (CON-HASH)', async () => {
    const aviso = await avisoVigente();
    const { servicio } = montar({ data: { ...aviso, sha256: 'f'.repeat(64) }, error: null });
    await expect(servicio.cargarVigente()).rejects.toMatchObject({ codigo: 'CON-HASH' });
    expect(await avisoIntegro({ contenido_md: `${TEXTO} `, sha256: aviso.sha256 })).toBe(false);
    expect(await avisoIntegro({ contenido_md: TEXTO, sha256: aviso.sha256 })).toBe(true);
  });

  it('sin aviso vigente, con error de la base o sin red, el error lleva su código', async () => {
    await expect(montar({ data: null, error: null }).servicio.cargarVigente()).rejects.toMatchObject({ codigo: 'CON-SIN-AVISO' });
    TestBed.resetTestingModule();
    await expect(montar({ data: null, error: { code: '42501', message: 'permiso' } }).servicio.cargarVigente()).rejects.toMatchObject({ codigo: 'CON-SIN-AVISO' });
    TestBed.resetTestingModule();
    await expect(montar({ data: null, error: { message: 'Failed to fetch' } }).servicio.cargarVigente()).rejects.toMatchObject({ codigo: 'CON-RED' });
    TestBed.resetTestingModule();
    await expect(montar(new TypeError('Failed to fetch')).servicio.cargarVigente()).rejects.toMatchObject({ codigo: 'CON-RED' });
  });

  it('aceptar guarda aviso_legal_id y hash en el dispositivo; mientras el aviso vigente sea el mismo no se vuelve a pedir', async () => {
    const aviso = await avisoVigente();
    const { servicio } = montar({ data: aviso, error: null });
    expect(servicio.estaAceptado(aviso)).toBe(false);

    const registro = servicio.aceptar(aviso);
    expect(registro).toMatchObject({ aviso_legal_id: AVISO_ID, sha256: aviso.sha256, version: aviso.version, excluir_fotos_entrenamiento: false });
    expect(new Date(registro.aceptado_en).toISOString()).toBe(registro.aceptado_en);
    expect(JSON.parse(localStorage.getItem(CLAVE_CONSENTIMIENTO) ?? '{}')).toEqual(registro);
    expect(servicio.guardado()).toEqual(registro);
    expect(servicio.estaAceptado(aviso)).toBe(true);

    // Un aviso nuevo (otra fila u otro texto) vuelve a pedir el consentimiento.
    expect(servicio.estaAceptado({ id: '9e0f1a2b-3c4d-4e5f-8a6b-7c8d9e0f1a2b', sha256: aviso.sha256 })).toBe(false);
    expect(servicio.estaAceptado({ id: AVISO_ID, sha256: 'e'.repeat(64) })).toBe(false);
  });

  it('RD-02: la elección de excluir las fotos del entrenamiento viaja con la aceptación; un registro anterior vale «no excluir»', async () => {
    const aviso = await avisoVigente();
    const { servicio } = montar({ data: aviso, error: null });
    expect(servicio.aceptar(aviso, true).excluir_fotos_entrenamiento).toBe(true);
    expect(JSON.parse(localStorage.getItem(CLAVE_CONSENTIMIENTO) ?? '{}').excluir_fotos_entrenamiento).toBe(true);
    expect(servicio.guardado()?.excluir_fotos_entrenamiento).toBe(true);
    localStorage.setItem(CLAVE_CONSENTIMIENTO, JSON.stringify({ aviso_legal_id: AVISO_ID, sha256: aviso.sha256, version: aviso.version, aceptado_en: '2026-09-14T00:00:00.000Z' }));
    expect(servicio.guardado()).toEqual({ aviso_legal_id: AVISO_ID, sha256: aviso.sha256, version: aviso.version, aceptado_en: '2026-09-14T00:00:00.000Z', excluir_fotos_entrenamiento: false });
    expect(servicio.estaAceptado(aviso)).toBe(true);
  });

  it('un registro local corrupto o incompleto no cuenta como aceptado', async () => {
    const aviso = await avisoVigente();
    const { servicio } = montar({ data: aviso, error: null });
    localStorage.setItem(CLAVE_CONSENTIMIENTO, '{no es json');
    expect(servicio.estaAceptado(aviso)).toBe(false);
    localStorage.setItem(CLAVE_CONSENTIMIENTO, JSON.stringify({ aviso_legal_id: AVISO_ID, version: aviso.version, aceptado_en: '2026-09-14T00:00:00.000Z' }));
    expect(servicio.guardado()).toBeNull();
    expect(servicio.estaAceptado(aviso)).toBe(false);
  });
});
