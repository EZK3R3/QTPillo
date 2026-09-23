import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { CONTEXTO_VERIFICACION, type ContextoVerificacion } from './contexto-verificacion';
import { ExpedientePublicoComponent } from './expediente-publico.component';
import { VERIFICACION_INTEGRA, VERIFICACION_PURGADA, VERIFICACION_ROTA } from './verificacion.fixtures';
import type { ResultadoVerificacion, VerificacionExpediente } from './verificacion.logica';
import { VerificacionService } from './verificacion.service';

const valido = (datos: VerificacionExpediente): ResultadoVerificacion => ({ estado: 'valido', numero: datos.numero_expediente, datos });

/** Contexto del backoffice tal como lo declara su ruta (la constante vive en backoffice.routes.ts). */
const CONTEXTO_BACKOFFICE: ContextoVerificacion = {
  base: '/backoffice/verificar',
  salida: { ruta: '/backoffice', etiqueta: 'Ir a la bandeja' },
  incrustado: true,
};

async function montar(respuesta: Promise<ResultadoVerificacion>, numero = 'QTP-2026-000342', contexto?: ContextoVerificacion) {
  const verificar = vi.fn(() => respuesta);
  TestBed.configureTestingModule({
    imports: [ExpedientePublicoComponent],
    providers: [
      provideRouter([]),
      { provide: VerificacionService, useValue: { verificar } },
      ...(contexto ? [{ provide: CONTEXTO_VERIFICACION, useValue: contexto }] : []),
    ],
  });
  const fixture = TestBed.createComponent(ExpedientePublicoComponent);
  fixture.componentRef.setInput('expediente', numero);
  fixture.detectChanges();
  await fixture.whenStable();
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const todos = (id: string) => raiz.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`);
  return { fixture, raiz, porTestid, todos, verificar };
}

describe('ExpedientePublicoComponent', () => {
  it('mientras consulta muestra el esqueleto con la forma del documento y aria-busy', async () => {
    const { porTestid, raiz, verificar } = await montar(new Promise<ResultadoVerificacion>(() => undefined));
    expect(verificar).toHaveBeenCalledWith('QTP-2026-000342');
    expect(porTestid('verificacion-cargando')).not.toBeNull();
    expect(raiz.querySelector('[data-testid="cuerpo-documento"]')?.getAttribute('aria-busy')).toBe('true');
    expect(porTestid('resultado-integridad')).toBeNull();
  });

  it('cadena íntegra: resultado arriba, frase técnica, datos, evidencias, cadena, sellos, firma y pie', async () => {
    const { porTestid, todos, raiz } = await montar(Promise.resolve(valido(VERIFICACION_INTEGRA)));
    const resultado = porTestid('resultado-integridad');
    expect(resultado?.getAttribute('role')).toBe('status');
    expect(resultado?.getAttribute('data-integra')).toBe('true');
    expect(resultado?.textContent).toContain('Cadena íntegra');
    expect(porTestid('frase-integridad')?.textContent).toContain('Cadena íntegra: 9 eventos, hash de cabeza');
    expect(porTestid('frase-integridad')?.querySelector('[data-testid="hash-valor"]')?.textContent).toBe('4f7a1b2c…a9c012');

    // El resultado va antes que cualquier otro bloque del documento.
    const bloques = [...raiz.querySelectorAll('[data-testid="resultado-integridad"], [data-testid="datos-expediente"], [data-testid="evidencias-publicas"]')];
    expect(bloques.map((b) => b.getAttribute('data-testid'))).toEqual(['resultado-integridad', 'datos-expediente', 'evidencias-publicas']);

    expect(porTestid('badge-estado')?.textContent).toContain('Aprobado');
    expect(porTestid('dato-ciudad')?.textContent).toContain('Medellín');
    expect(porTestid('dato-recibido')?.textContent).toContain('hora de Colombia');
    expect(porTestid('dato-infraccion')?.textContent).toContain('C.02');
    expect(todos('evidencia-publica')).toHaveLength(3);
    expect(todos('huella-coincide')).toHaveLength(1);
    expect(todos('evento-publico')).toHaveLength(9);
    expect(todos('sello')).toHaveLength(1);
    expect(porTestid('sello')?.textContent).toContain('Bitcoin (OpenTimestamps)');
    expect(porTestid('firma-eventos')?.textContent).toContain('9 de 9');
    expect(porTestid('sin-datos-personales')?.textContent).toBe('Este expediente no contiene datos personales.');
    expect(porTestid('verificado-en')?.textContent).toContain('hora de Colombia');
    expect(porTestid('btn-copiar-enlace')).not.toBeNull();
    expect(porTestid('btn-imprimir')).not.toBeNull();
    expect(porTestid('lnk-verificar-otro')?.getAttribute('href')).toBe('/verificar');
    expect(porTestid('qr-codigo')?.getAttribute('data-valor')).toMatch(/\/verificar\/QTP-2026-000342$/);
    expect(porTestid('franja-superior')).not.toBeNull();
    expect(porTestid('lnk-ir-qtpillo')?.getAttribute('href')).toBe('/');
    expect(raiz.querySelector('nav')).toBeNull();
  });

  it('cadena rota: «Cadena rota» sin inventar el punto de ruptura; pendientes explícitos', async () => {
    const { porTestid, todos } = await montar(Promise.resolve(valido(VERIFICACION_ROTA)), 'QTP-2026-000343');
    const resultado = porTestid('resultado-integridad');
    expect(resultado?.getAttribute('data-integra')).toBe('false');
    expect(resultado?.textContent).toContain('Cadena rota');
    expect(porTestid('frase-integridad')?.textContent).not.toMatch(/#\d|ruptura/i);
    expect(porTestid('sello-pendiente')?.textContent).toBe('Sello de tiempo pendiente');
    expect(porTestid('firma-pendiente')?.textContent).toBe('Firma pendiente');
    expect(todos('huella-no-coincide')).toHaveLength(1);
    expect(porTestid('dato-decision')?.textContent).toContain('Sin decisión final');
    expect(porTestid('dato-infraccion')).toBeNull();
  });

  it('expediente purgado: sigue verificándose y rotula los archivos eliminados', async () => {
    const { porTestid, todos } = await montar(Promise.resolve(valido(VERIFICACION_PURGADA)), 'QTP-2025-000017');
    expect(porTestid('resultado-integridad')?.textContent).toContain('Cadena íntegra');
    expect(porTestid('badge-estado')?.textContent).toContain('Archivado');
    expect(todos('evidencia-purgada')).toHaveLength(3);
    expect(porTestid('evidencia-purgada')?.textContent).toContain('Archivo eliminado por retención, huella conservada');
  });

  it('un valor de enum sin etiqueta se muestra crudo en mono', async () => {
    const datos: VerificacionExpediente = {
      ...VERIFICACION_INTEGRA,
      cadena: {
        ...VERIFICACION_INTEGRA.cadena,
        eventos_detalle: [{ ...VERIFICACION_INTEGRA.cadena.eventos_detalle[0], accion: 'accion_futura' }],
      },
    };
    const { porTestid } = await montar(Promise.resolve(valido(datos)));
    expect(porTestid('valor-crudo')?.tagName).toBe('CODE');
    expect(porTestid('valor-crudo')?.textContent).toBe('accion_futura');
  });

  it('no encontrado: mensaje sin oráculo', async () => {
    const { porTestid } = await montar(Promise.resolve({ estado: 'no_encontrado', numero: 'QTP-2099-999999' }), 'QTP-2099-999999');
    const bloque = porTestid('expediente-no-encontrado');
    expect(bloque?.textContent).toContain('No encontramos un expediente con ese número. Revisa que esté completo.');
    expect(bloque?.textContent).not.toMatch(/permiso|acceso|privad/i);
    expect(porTestid('resultado-integridad')).toBeNull();
  });

  it('sin conexión, sin configurar, respuesta inválida y error tienen su propio mensaje', async () => {
    const casos: [ResultadoVerificacion, string][] = [
      [{ estado: 'sin_conexion', numero: 'QTP-2026-000342', codigo: 'VER-RED' }, 'verificacion-sin-conexion'],
      [{ estado: 'sin_configurar', numero: 'QTP-2026-000342' }, 'verificacion-sin-configurar'],
      [{ estado: 'respuesta_invalida', numero: 'QTP-2026-000342', codigo: 'VER-FORMA' }, 'verificacion-respuesta-invalida'],
      [{ estado: 'error', numero: 'QTP-2026-000342', codigo: 'VER-SRV' }, 'verificacion-error'],
      [{ estado: 'formato_invalido', numero: 'QTP-1' }, 'expediente-formato-invalido'],
    ];
    for (const [resultado, testid] of casos) {
      TestBed.resetTestingModule();
      const { porTestid } = await montar(Promise.resolve(resultado));
      expect(porTestid(testid), testid).not.toBeNull();
      expect(porTestid('resultado-integridad')).toBeNull();
    }
  });

  it('verificación pública: documento a página completa, sin marco incrustado', async () => {
    const { raiz } = await montar(Promise.resolve(valido(VERIFICACION_INTEGRA)));
    expect(raiz.querySelector('qx-documento-verificacion')?.classList.contains('incrustado')).toBe(false);
    expect(raiz.querySelector('[data-testid="lnk-ir-qtpillo"]')?.textContent?.trim()).toBe('Ir a QTPillo');
  });
});

describe('ExpedientePublicoComponent dentro del backoffice (CONTEXTO_VERIFICACION)', () => {
  it('«Verificar otro» y la salida se quedan en el backoffice; el QR sigue siendo el enlace público', async () => {
    const { porTestid, raiz } = await montar(Promise.resolve(valido(VERIFICACION_INTEGRA)), 'QTP-2026-000342', CONTEXTO_BACKOFFICE);
    expect(porTestid('lnk-verificar-otro')?.getAttribute('href')).toBe('/backoffice/verificar');
    expect(porTestid('lnk-ir-qtpillo')?.getAttribute('href')).toBe('/backoffice');
    expect(porTestid('lnk-ir-qtpillo')?.textContent?.trim()).toBe('Ir a la bandeja');
    const qr = porTestid('qr-codigo')?.getAttribute('data-valor') ?? '';
    expect(qr).toMatch(/\/verificar\/QTP-2026-000342$/);
    expect(qr).not.toContain('/backoffice');
    expect(raiz.querySelector('qx-documento-verificacion')?.classList.contains('incrustado')).toBe(true);
  });

  it('en los estados sin documento, volver a buscar también es la búsqueda del backoffice', async () => {
    const casos: [ResultadoVerificacion, string][] = [
      [{ estado: 'no_encontrado', numero: 'QTP-2099-999999' }, 'expediente-no-encontrado'],
      [{ estado: 'formato_invalido', numero: 'QTP-1' }, 'expediente-formato-invalido'],
    ];
    for (const [resultado, testid] of casos) {
      TestBed.resetTestingModule();
      const { porTestid } = await montar(Promise.resolve(resultado), resultado.numero, CONTEXTO_BACKOFFICE);
      expect(porTestid(testid)?.querySelector('[data-testid="lnk-verificar-otro"]')?.getAttribute('href'), testid).toBe('/backoffice/verificar');
    }
  });
});
