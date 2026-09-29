import { Dialog } from '@angular/cdk/dialog';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { AyudaVerificacionComponent } from './ayuda-verificacion.component';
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

/** `Dialog` falso: registra las aperturas sin crear overlay; `openDialogs` permite probar el dedupe. */
interface DialogEspiado {
  readonly open: ReturnType<typeof vi.fn>;
  readonly openDialogs: { componentInstance: unknown }[];
}

async function montar(respuesta: Promise<ResultadoVerificacion>, numero = 'QTP-2026-000342', contexto?: ContextoVerificacion) {
  const verificar = vi.fn(() => respuesta);
  const dialogo: DialogEspiado = { open: vi.fn(), openDialogs: [] };
  TestBed.configureTestingModule({
    imports: [ExpedientePublicoComponent],
    providers: [
      provideRouter([]),
      { provide: VerificacionService, useValue: { verificar } },
      { provide: Dialog, useValue: dialogo },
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
  return { fixture, raiz, porTestid, todos, verificar, dialogo };
}

describe('ExpedientePublicoComponent', () => {
  it('mientras consulta muestra el esqueleto con la forma del documento y aria-busy', async () => {
    const { porTestid, raiz, verificar } = await montar(new Promise<ResultadoVerificacion>(() => undefined));
    expect(verificar).toHaveBeenCalledWith('QTP-2026-000342');
    expect(porTestid('verificacion-cargando')).not.toBeNull();
    expect(raiz.querySelector('[data-testid="cuerpo-documento"]')?.getAttribute('aria-busy')).toBe('true');
    expect(porTestid('resultado-integridad')).toBeNull();
  });

  it('cadena íntegra: resultado sin hash, referencia, datos, evidencias, cadena, sellos, firma y pie', async () => {
    const { porTestid, todos, raiz } = await montar(Promise.resolve(valido(VERIFICACION_INTEGRA)));
    const resultado = porTestid('resultado-integridad');
    expect(resultado?.getAttribute('role')).toBe('status');
    expect(resultado?.getAttribute('data-integra')).toBe('true');
    expect(resultado?.textContent).toContain('Cadena íntegra');
    expect(porTestid('frase-integridad')?.textContent).toContain('Cadena íntegra: 9 movimientos revisados por el sistema.');
    expect(porTestid('frase-integridad')?.textContent).not.toMatch(/hash|cabeza|Ed25519/i);
    expect(porTestid('frase-integridad')?.querySelector('[data-testid="hash-valor"]')).toBeNull();

    // La secuencia del documento es encabezado → veredicto → datos → referencia → evidencias.
    const bloques = [
      ...raiz.querySelectorAll(
        '.cabecera, [data-testid="resultado-integridad"], [data-testid="datos-expediente"], [data-testid="referencia-consulta"], [data-testid="evidencias-publicas"]',
      ),
    ];
    expect(bloques.map((b) => (b.classList.contains('cabecera') ? 'cabecera' : b.getAttribute('data-testid')))).toEqual([
      'cabecera',
      'resultado-integridad',
      'datos-expediente',
      'referencia-consulta',
      'evidencias-publicas',
    ]);

    expect(porTestid('badge-estado')?.textContent).toContain('Aprobado');
    expect(porTestid('dato-ciudad')?.textContent).toContain('Medellín');
    expect(porTestid('dato-recibido')?.textContent).toContain('hora de Colombia');
    expect(porTestid('dato-infraccion')?.textContent).toContain('C.02');
    expect(porTestid('referencia-consulta')?.textContent).toContain('4f7a1b2c…a9c012');
    expect(porTestid('referencia-consulta')?.querySelector('[data-testid="hash-copiar"]')).not.toBeNull();
    expect(porTestid('referencia-consulta')?.textContent).toContain('no sirve para buscarlo');
    expect(todos('evidencia-publica')).toHaveLength(3);
    expect(todos('huella-coincide')).toHaveLength(1);
    expect(porTestid('huella-coincide')?.textContent).toContain('Coincide con lo informado por el dispositivo');
    expect(todos('huella-sin-comparar')).toHaveLength(2);
    expect(porTestid('huella-sin-comparar')?.textContent).toBe('Sin comparación disponible');
    expect(porTestid('cadena-resumen')?.textContent).toContain('9 movimientos · última actualización');
    expect(porTestid('cadena-eventos')).toBeNull();
    expect(porTestid('cadena-custodia')?.textContent).not.toMatch(/Génesis|Cabeza/i);
    expect(todos('evento-publico')).toHaveLength(9);
    expect(porTestid('evento-publico')?.querySelector('[data-testid="hash-valor"]')).toBeNull();
    expect(todos('sello')).toHaveLength(1);
    expect(porTestid('sello')?.textContent).toContain('Bitcoin (OpenTimestamps)');
    expect(porTestid('firma-eventos')?.textContent).toContain('Hay firma registrada en 9 de 9 movimientos.');
    expect(porTestid('firma')?.textContent).not.toContain('Ed25519');
    expect(porTestid('sin-datos-personales')?.textContent).toBe('Este expediente no contiene datos personales.');
    expect(porTestid('verificado-en')?.textContent).toContain('hora de Colombia');
    expect(porTestid('btn-como-leer')?.textContent?.trim()).toBe('¿Cómo leer esta verificación?');
    expect(porTestid('btn-copiar-enlace')).not.toBeNull();
    expect(porTestid('btn-imprimir')).not.toBeNull();
    expect(porTestid('lnk-verificar-otro')?.getAttribute('href')).toBe('/verificar');
    expect(porTestid('qr-codigo')?.getAttribute('data-valor')).toMatch(/\/verificar\/QTP-2026-000342$/);
    expect(porTestid('franja-superior')).not.toBeNull();
    expect(porTestid('lnk-ir-qtpillo')?.getAttribute('href')).toBe('/');
    expect(raiz.querySelector('nav')).toBeNull();
  });

  it('la ayuda vive en el encabezado, fuera del anuncio del veredicto y única en el DOM', async () => {
    const { porTestid, todos, raiz } = await montar(Promise.resolve(valido(VERIFICACION_INTEGRA)));
    const cabecera = raiz.querySelector('.cabecera');
    const resultado = porTestid('resultado-integridad');
    const boton = porTestid('btn-como-leer');
    expect(cabecera).not.toBeNull();
    expect(cabecera?.querySelector('h1.titulo')).not.toBeNull();
    expect(cabecera?.contains(boton as Node)).toBe(true);
    expect(resultado?.contains(boton as Node)).toBe(false);
    expect(todos('btn-como-leer')).toHaveLength(1);
    // El encabezado precede al veredicto, y el veredicto a los datos: la ayuda no se interpone.
    expect((cabecera?.compareDocumentPosition(resultado as Node) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      (resultado?.compareDocumentPosition(porTestid('datos-expediente') as Node) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('la secuencia encabezado → veredicto → datos se mantiene con cadena rota y en el backoffice', async () => {
    const casos: [ResultadoVerificacion, ContextoVerificacion | undefined][] = [
      [valido(VERIFICACION_ROTA), undefined],
      [valido(VERIFICACION_INTEGRA), CONTEXTO_BACKOFFICE],
    ];
    for (const [respuesta, contexto] of casos) {
      TestBed.resetTestingModule();
      const { porTestid, todos, raiz } = await montar(Promise.resolve(respuesta), respuesta.numero, contexto);
      expect(todos('btn-como-leer')).toHaveLength(1);
      expect(raiz.querySelector('[role="status"]')?.contains(porTestid('btn-como-leer') as Node)).toBe(false);
      const cabecera = raiz.querySelector('.cabecera');
      expect((cabecera?.compareDocumentPosition(porTestid('resultado-integridad') as Node) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(
        (porTestid('resultado-integridad')?.compareDocumentPosition(porTestid('datos-expediente') as Node) ?? 0) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it('la ayuda de lectura no se imprime', async () => {
    await montar(Promise.resolve(valido(VERIFICACION_INTEGRA)));
    const css = [...document.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n');
    expect(css).toMatch(/@media print[\s\S]*\.ayuda-lectura[^{}]*\{[^}]*display:\s*none/);
  });

  it('«¿Cómo leer esta verificación?» abre el modal y el dedupe evita duplicarlo', async () => {
    const { porTestid, raiz, dialogo } = await montar(Promise.resolve(valido(VERIFICACION_INTEGRA)));
    porTestid('btn-como-leer')?.click();
    expect(dialogo.open).toHaveBeenCalledTimes(1);
    expect(dialogo.open).toHaveBeenCalledWith(
      AyudaVerificacionComponent,
      expect.objectContaining({ ariaLabelledBy: 'qx-como-leer-titulo', restoreFocus: true, backdropClass: 'cdk-overlay-dark-backdrop' }),
    );
    // Con el modal ya abierto, un segundo click no lo duplica.
    dialogo.openDialogs.push({ componentInstance: Object.create(AyudaVerificacionComponent.prototype) as unknown });
    porTestid('btn-como-leer')?.click();
    expect(dialogo.open).toHaveBeenCalledTimes(1);
    expect(raiz.querySelector('nav')).toBeNull();
  });

  it('imprimir abre el detalle de la cadena y no abre el modal de ayuda', async () => {
    const imprimir = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const { porTestid, fixture, dialogo } = await montar(Promise.resolve(valido(VERIFICACION_INTEGRA)));
    porTestid('btn-imprimir')?.click();
    await new Promise((resolver) => setTimeout(resolver, 5));
    fixture.detectChanges();
    expect(imprimir).toHaveBeenCalledTimes(1);
    expect(dialogo.open).not.toHaveBeenCalled();
    expect(porTestid('cadena-detalle')?.hasAttribute('open')).toBe(true);
    imprimir.mockRestore();
  });

  it('cadena rota: «Cadena rota» sin inventar el punto de ruptura; faltantes en lenguaje llano', async () => {
    const { porTestid, todos } = await montar(Promise.resolve(valido(VERIFICACION_ROTA)), 'QTP-2026-000343');
    const resultado = porTestid('resultado-integridad');
    expect(resultado?.getAttribute('data-integra')).toBe('false');
    expect(resultado?.textContent).toContain('Cadena rota');
    expect(porTestid('frase-integridad')?.textContent).not.toMatch(/#\d|ruptura|hash|cabeza/i);
    expect(porTestid('sello-sin-registro')?.textContent).toBe('No hay sello de tiempo registrado');
    expect(porTestid('sello-pendiente')).toBeNull();
    expect(porTestid('firma-pendiente')?.textContent).toBe('Aún no hay firma registrada.');
    expect(todos('huella-no-coincide')).toHaveLength(1);
    expect(porTestid('huella-no-coincide')?.textContent).toContain('No coincide con lo informado por el dispositivo');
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
