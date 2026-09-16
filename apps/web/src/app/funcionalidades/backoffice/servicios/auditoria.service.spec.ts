import { TestBed } from '@angular/core/testing';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { COLUMNAS_EXCLUIDAS_AUDITORIA, TAMANO_PAGINA_AUDITORIA, type FiltroAuditoria } from '../admin/auditoria.logica';
import { clienteSupabaseFalso, fallo, filas, type ResponderFalso } from '../admin/cliente-supabase.fixtures';
import { AuditoriaService } from './auditoria.service';

/** E6.3 — la consulta de auditoría nunca pide ip, user_agent, actor_id ni detalle. */
function montar(responder: ResponderFalso) {
  const { supabase, consultas } = clienteSupabaseFalso(responder);
  TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: supabase }] });
  return { servicio: TestBed.inject(AuditoriaService), consultas };
}

const FILTRO: FiltroAuditoria = { accion: '', actorTipo: '', resultado: '', desde: '2026-09-01', hasta: '2026-09-07' };

const fila = (n: number) => ({
  id: n,
  ocurrido_en: `2026-09-0${(n % 7) + 1}T10:00:00Z`,
  actor_tipo: 'administrador',
  rol: 'administrador',
  accion: 'perfil.publicado',
  objeto_tipo: 'perfil_ejecucion',
  objeto_id: 'p1',
  reporte_id: null,
  resultado: 'ok',
  duracion_ms: 12,
});

describe('AuditoriaService', () => {
  it('pide solo las columnas permitidas, el rango de fechas y el orden descendente con una fila extra', async () => {
    const { servicio, consultas } = montar(() => filas([fila(1)]));
    const pagina = await servicio.pagina(FILTRO);
    expect(pagina).toEqual({
      filas: [{ id: 1, ocurridoEn: '2026-09-02T10:00:00Z', actorTipo: 'administrador', rol: 'administrador', accion: 'perfil.publicado', objetoTipo: 'perfil_ejecucion', objetoId: 'p1', reporteId: null, resultado: 'ok', duracionMs: 12 }],
      hayMas: false,
    });
    const consulta = consultas[0];
    expect(consulta).toMatchObject({ tabla: 'auditoria_log', operacion: 'select', rango: [0, TAMANO_PAGINA_AUDITORIA] });
    for (const prohibida of COLUMNAS_EXCLUIDAS_AUDITORIA) expect(consulta?.columnas?.split(/\s*,\s*/)).not.toContain(prohibida);
    expect(consulta?.filtros).toEqual([
      { operador: 'gte', columna: 'ocurrido_en', valor: '2026-09-01T05:00:00.000Z' },
      { operador: 'lt', columna: 'ocurrido_en', valor: '2026-09-08T05:00:00.000Z' },
    ]);
    expect(consulta?.ordenes).toEqual([
      { columna: 'ocurrido_en', ascendente: false },
      { columna: 'id', ascendente: false },
    ]);
  });

  it('añade los filtros de acción (prefijo escapado), actor y resultado y pagina de 50 en 50', async () => {
    const { servicio, consultas } = montar(() => filas(Array.from({ length: TAMANO_PAGINA_AUDITORIA + 1 }, (_, i) => fila(i))));
    const pagina = await servicio.pagina({ ...FILTRO, accion: ' cliente_integracion. ', actorTipo: 'integracion', resultado: 'denegado' }, 2);
    expect(pagina.filas).toHaveLength(TAMANO_PAGINA_AUDITORIA);
    expect(pagina.hayMas).toBe(true);
    expect(consultas[0]?.filtros.slice(2)).toEqual([
      { operador: 'ilike', columna: 'accion', valor: 'cliente\\_integracion.%' },
      { operador: 'eq', columna: 'actor_tipo', valor: 'integracion' },
      { operador: 'eq', columna: 'resultado', valor: 'denegado' },
    ]);
    expect(consultas[0]?.rango).toEqual([2 * TAMANO_PAGINA_AUDITORIA, 3 * TAMANO_PAGINA_AUDITORIA]);
  });

  it('un rechazo de la RLS llega como ADM-ROL', async () => {
    const { servicio } = montar(() => fallo({ code: '42501', message: 'permission denied for table auditoria_log' }));
    await expect(servicio.pagina(FILTRO)).rejects.toMatchObject({ codigo: 'ADM-ROL' });
  });
});
