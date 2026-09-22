import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';

import { SesionService } from '../../../compartido/clientes/sesion.service';
import { SalidaSesionService } from '../../captura/servicios/salida-sesion.service';
import { montarComponente, proveedorDialogo } from '../admin/pruebas-admin.fixtures';
import { ClaveApiService } from './clave-api.service';
import { IntegracionShellComponent, SECCIONES_INTEGRACION } from './integracion-shell.component';

const CLAVE = `qtp_${'a'.repeat(64)}`;

async function montar(rol: 'validador' | 'administrador') {
  const montaje = await montarComponente(IntegracionShellComponent, [
    provideRouter([]),
    proveedorDialogo(),
    ClaveApiService,
    { provide: SesionService, useValue: { rol: () => rol, uid: () => 'u1' } },
    { provide: SalidaSesionService, useValue: { cerrarSesion: async () => 'salio' } },
  ]);
  return { ...montaje, claves: montaje.componente['claves'] as ClaveApiService };
}

describe('IntegracionShellComponent', () => {
  it('el validador ve salud y auditoría; la administración ve además clientes, playground y escenarios', async () => {
    const validador = await montar('validador');
    expect(validador.porTestid('tab-integracion-salud')).not.toBeNull();
    expect(validador.porTestid('tab-integracion-auditoria')).not.toBeNull();
    expect(validador.porTestid('tab-integracion-playground')).toBeNull();
    expect(validador.porTestid('tab-integracion-clientes')).toBeNull();
    expect(validador.porTestid('tab-integracion-escenarios')).toBeNull();

    const administrador = await montar('administrador');
    for (const seccion of SECCIONES_INTEGRACION) {
      expect(administrador.porTestid(`tab-integracion-${seccion.ruta === '.' ? 'salud' : seccion.ruta}`)).not.toBeNull();
    }
  });

  it('salir de la consola borra la api key de la memoria de la pestaña', async () => {
    const { componente, claves } = await montar('administrador');
    claves.establecer(CLAVE);
    expect(claves.hayClave()).toBe(true);
    componente.ngOnDestroy();
    expect(claves.hayClave()).toBe(false);
    expect(claves.valor()).toBe('');
  });

  it('explica de qué va la consola sin prometer nada que no haga', async () => {
    const { porTestid } = await montar('administrador');
    expect(porTestid('pantalla-integracion')?.textContent).toContain('validador humano');
    expect(porTestid('pantalla-integracion')?.textContent).toContain('auditoría');
  });
});
