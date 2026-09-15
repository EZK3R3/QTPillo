import { TestBed } from '@angular/core/testing';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { AdminService } from './admin.service';

/**
 * E9 — administración con el JWT del administrador: publicar un perfil de ejecución cambia solo el
 * `estado` de filas existentes (el borrador pasa a vigente y el vigente a retirado); nunca edita el
 * contenido del perfil vigente. Un UPDATE filtrado por la RLS (0 filas) no se da por aplicado.
 */

interface Escritura {
  readonly esquema: string;
  readonly tabla: string;
  readonly cambios: Readonly<Record<string, unknown>>;
  readonly filtros: [string, unknown][];
  select: string | null;
}

type Responder = (escritura: Escritura, numero: number) => { data: unknown[] | null; error: unknown };

function clienteEscrituras(responder: Responder) {
  const escrituras: Escritura[] = [];
  const tabla = (esquema: string) => (nombre: string) => ({
    update: (cambios: Record<string, unknown>) => {
      const escritura: Escritura = { esquema, tabla: nombre, cambios, filtros: [], select: null };
      const constructor = {
        eq: (columna: string, valor: unknown) => {
          escritura.filtros.push([columna, valor]);
          return constructor;
        },
        select: (columnas: string) => {
          escritura.select = columnas;
          escrituras.push(escritura);
          return Promise.resolve(responder(escritura, escrituras.length));
        },
      };
      return constructor;
    },
  });
  return { cliente: { from: tabla('public'), schema: (esquema: string) => ({ from: tabla(esquema) }) }, escrituras };
}

function montar(responder: Responder) {
  const { cliente, escrituras } = clienteEscrituras(responder);
  TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { configurado: true, cliente } }] });
  return { servicio: TestBed.inject(AdminService), escrituras };
}

const unaFila: Responder = (e) => ({ data: [{ id: e.filtros[0]?.[1] }], error: null });

describe('AdminService', () => {
  it('publicar retira el vigente y pone vigente el borrador: solo cambia estado, nunca el contenido del perfil', async () => {
    const { servicio, escrituras } = montar(unaFila);
    await servicio.publicarPerfil('perfil-borrador', 'perfil-vigente');
    expect(escrituras).toEqual([
      { esquema: 'antifraude', tabla: 'perfiles_ejecucion', cambios: { estado: 'retirado' }, filtros: [['id', 'perfil-vigente']], select: 'id' },
      { esquema: 'antifraude', tabla: 'perfiles_ejecucion', cambios: { estado: 'vigente' }, filtros: [['id', 'perfil-borrador']], select: 'id' },
    ]);
    for (const e of escrituras) expect(Object.keys(e.cambios)).toEqual(['estado']);
  });

  it('sin perfil vigente publica el borrador en un solo paso', async () => {
    const { servicio, escrituras } = montar(unaFila);
    await servicio.publicarPerfil('perfil-borrador', null);
    expect(escrituras.map((e) => [e.filtros[0]?.[1], e.cambios])).toEqual([['perfil-borrador', { estado: 'vigente' }]]);
  });

  it('si falla la publicación del borrador, el error indica que el vigente ya se retiró (paso «publicar»)', async () => {
    const { servicio, escrituras } = montar((e, n) =>
      n === 2 ? { data: null, error: { code: '23P01', message: 'conflicting key value violates exclusion constraint "perfiles_un_vigente"' } } : unaFila(e, n),
    );
    await expect(servicio.publicarPerfil('perfil-borrador', 'perfil-vigente')).rejects.toMatchObject({ paso: 'publicar', codigo: 'ADM-SOLAPE' });
    expect(escrituras).toHaveLength(2);
  });

  it('si falla el retiro del vigente no se intenta publicar (paso «retirar»)', async () => {
    const { servicio, escrituras } = montar(() => ({ data: null, error: { code: 'P0001', message: 'perfil_transicion_no_permitida: vigente -> retirado' } }));
    await expect(servicio.publicarPerfil('perfil-borrador', 'perfil-vigente')).rejects.toMatchObject({ paso: 'retirar', codigo: 'ADM-TRANSICION' });
    expect(escrituras).toHaveLength(1);
  });

  it('un UPDATE que la RLS filtra (0 filas, sin error) no se da por aplicado: ADM-SIN-FILA', async () => {
    const { servicio } = montar(() => ({ data: [], error: null }));
    await expect(servicio.cambiarRol('perfil-otro', 'validador')).rejects.toMatchObject({ codigo: 'ADM-SIN-FILA' });
  });

  it('rol y catálogos escriben solo el campo editado de la fila indicada', async () => {
    const { servicio, escrituras } = montar(unaFila);
    await servicio.cambiarRol('perfil-otro', 'validador');
    await servicio.actualizarInfraccion('C.02', { verificado: true });
    await servicio.actualizarLiteral('C.24', 'e', false);
    await servicio.actualizarRegla('regla-1', true);
    expect(escrituras).toEqual([
      { esquema: 'public', tabla: 'perfiles', cambios: { rol: 'validador' }, filtros: [['id', 'perfil-otro']], select: 'id' },
      { esquema: 'public', tabla: 'infracciones', cambios: { verificado: true }, filtros: [['codigo', 'C.02']], select: 'codigo' },
      { esquema: 'public', tabla: 'infraccion_literales', cambios: { verificado: false }, filtros: [['codigo_infraccion', 'C.24'], ['literal', 'e']], select: 'literal' },
      { esquema: 'public', tabla: 'reglas_pico_placa', cambios: { verificado: true }, filtros: [['id', 'regla-1']], select: 'id' },
    ]);
  });
});
