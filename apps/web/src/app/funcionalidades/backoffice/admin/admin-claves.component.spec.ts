import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { AdminIntegracionService, type ClaveFirma } from '../servicios/admin-integracion.service';
import { AdminClavesComponent } from './admin-claves.component';
import { aBase64, huellaSha256 } from './claves-firma.logica';
import { dialogoFalso, montarComponente } from './pruebas-admin.fixtures';

const bytes = (n: number, semilla = 7) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + semilla) % 256);
const PUBLICA = aBase64(bytes(32));
const SPKI = aBase64(Uint8Array.from([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00, ...bytes(32)]));
const PRIVADA_PEM = '-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIA==\n-----END PRIVATE KEY-----';

const CLAVES: ClaveFirma[] = [
  { id: 'k1', nombre: 'firma-2026', algoritmo: 'ed25519', huella: 'ab'.repeat(32), vigenteDesde: '2026-09-01T00:00:00Z', vigenteHasta: null, creadoEn: '2026-09-01T00:00:00Z' },
  { id: 'k0', nombre: 'firma-2025', algoritmo: 'ed25519', huella: 'cd'.repeat(32), vigenteDesde: '2025-09-01T00:00:00Z', vigenteHasta: '2026-09-01T00:00:00Z', creadoEn: '2025-09-01T00:00:00Z' },
];

function servicioFalso(claves = CLAVES) {
  return { claves: vi.fn(async () => claves), registrarClave: vi.fn(async () => 'k2') };
}

/**
 * La huella sale de `crypto.subtle` (asíncrona de verdad) y registrar la recalcula antes de confirmar: toda afirmación
 * espera a su condición (huella pintada, confirmación abierta, RPC llamada, aviso, recarga), nunca al reloj.
 */
async function montar(confirma = true, servicio = servicioFalso()) {
  const dialogo = dialogoFalso(confirma);
  const montaje = await montarComponente(AdminClavesComponent, [dialogo.proveedor, { provide: AdminIntegracionService, useValue: servicio }]);
  const esperarHuella = () => montaje.esperarA(() => montaje.porTestid('huella-clave') !== null, 'la huella SHA-256');
  const esperarConfirmacion = async () => {
    await montaje.esperarA(() => dialogo.aperturas() > 0, 'la confirmación');
    await montaje.refrescar();
  };
  const esperarAviso = () => montaje.esperarA(() => montaje.porTestid('admin-aviso') !== null, 'el aviso');
  return { ...montaje, servicio, dialogo, esperarHuella, esperarConfirmacion, esperarAviso };
}

describe('AdminClavesComponent', () => {
  it('lista las claves con huella y vigencia; solo las vigentes se pueden reemplazar', async () => {
    const { porTestid } = await montar();
    const filas = porTestid('tabla-claves')?.querySelectorAll('tbody tr');
    expect(filas).toHaveLength(2);
    expect(filas?.[0]?.classList.contains('vigente')).toBe(true);
    expect(filas?.[1]?.textContent).not.toContain('vigente');
    expect(porTestid<HTMLSelectElement>('select-reemplaza-clave')?.options).toHaveLength(2);
    expect(porTestid('aviso-solo-publica')).not.toBeNull();
  });

  it('una clave privada se rechaza al instante con ADM-CLAVE-PRIVADA y nunca viaja a la base', async () => {
    const { escribir, pulsar, porTestid, servicio } = await montar();
    await escribir('input-nombre-clave', 'firma-2027');
    await escribir('input-clave-publica', PRIVADA_PEM);
    expect(porTestid('errores-clave')?.textContent).toContain('ADM-CLAVE-PRIVADA');
    expect(porTestid('huella-clave')).toBeNull();
    await pulsar('btn-registrar-clave');
    expect(servicio.registrarClave).not.toHaveBeenCalled();

    await escribir('input-clave-publica', aBase64(bytes(16)));
    expect(porTestid('errores-clave')?.textContent).toContain('ADM-CLAVE-INVALIDA');
    await pulsar('btn-registrar-clave');
    expect(servicio.registrarClave).not.toHaveBeenCalled();
  });

  it('una pública válida muestra su huella y se registra por RPC con los 32 bytes crudos y la clave que reemplaza', async () => {
    const { escribir, pulsar, porTestid, esperarA, esperarHuella, esperarAviso, servicio } = await montar();
    await escribir('input-nombre-clave', 'firma-2027');
    await escribir('input-clave-publica', `-----BEGIN PUBLIC KEY-----\n${SPKI}\n-----END PUBLIC KEY-----`);
    const huella = await huellaSha256(bytes(32));
    await esperarHuella();
    expect(porTestid('errores-clave')).toBeNull();
    expect(porTestid('huella-clave')?.querySelector('[data-testid="hash-valor"]')?.getAttribute('title')).toBe(huella);
    await escribir('select-reemplaza-clave', 'k1', 'change');
    await pulsar('btn-registrar-clave');
    await esperarA(() => servicio.registrarClave.mock.calls.length > 0, 'la RPC registrar_clave_firma');
    expect(servicio.registrarClave).toHaveBeenCalledWith('firma-2027', PUBLICA, 'k1');
    // Tras registrar: aviso de éxito, formulario vacío y la lista recargada (segunda llamada, esqueleto retirado).
    await esperarAviso();
    await esperarA(() => servicio.claves.mock.calls.length === 2 && porTestid('form-clave-firma') !== null, 'la recarga de las claves');
    expect(servicio.registrarClave).toHaveBeenCalledTimes(1);
    expect(porTestid('admin-aviso')?.textContent).toContain(`huella ${huella.slice(0, 12)}`);
    expect(porTestid<HTMLTextAreaElement>('input-clave-publica')?.value).toBe('');
    expect(porTestid('huella-clave')).toBeNull();
    expect(servicio.claves).toHaveBeenCalledTimes(2);
  });

  it('el nombre corto solo se reprocha al intentar; cancelar no registra; el rechazo de la base se traduce', async () => {
    const { escribir, pulsar, porTestid, servicio, dialogo, esperarHuella, esperarConfirmacion } = await montar(false);
    await escribir('input-clave-publica', PUBLICA);
    await esperarHuella();
    expect(porTestid('errores-clave')).toBeNull();
    await pulsar('btn-registrar-clave');
    expect(porTestid('errores-clave')?.textContent).toMatch(/entre 3 y 80/);
    expect(dialogo.aperturas()).toBe(0);
    await escribir('input-nombre-clave', 'firma-2027');
    await pulsar('btn-registrar-clave');
    // «Cancelar no registra» solo prueba algo si la confirmación llegó a abrirse (tras la huella) y se canceló.
    await esperarConfirmacion();
    expect(servicio.registrarClave).not.toHaveBeenCalled();
    expect(porTestid('admin-aviso')).toBeNull();

    const roto = servicioFalso();
    roto.registrarClave.mockRejectedValue({ code: '22023', message: 'clave_ya_cerrada: la clave a reemplazar ya no esta vigente' });
    const conError = await montar(true, roto);
    await conError.escribir('input-nombre-clave', 'firma-2027');
    await conError.escribir('input-clave-publica', PUBLICA);
    await conError.pulsar('btn-registrar-clave');
    await conError.esperarAviso();
    expect(roto.registrarClave).toHaveBeenCalledTimes(1);
    expect(conError.porTestid('admin-aviso')?.getAttribute('data-tono')).toBe('danger');
    expect(conError.porTestid('admin-aviso')?.textContent).toContain('ADM-CLAVE-CERRADA');
  });

  it('cerrar la pantalla mientras se calcula la huella no abre la confirmación, no llama a la RPC ni anuncia nada', async () => {
    // Retiene `crypto.subtle.digest` para cerrar la pantalla (y el inyector raíz, con su LiveAnnouncer) justo en medio:
    // es lo que pasa cuando otro `it` monta su componente mientras la huella del anterior sigue en vuelo.
    const digestReal = crypto.subtle.digest.bind(crypto.subtle);
    let soltar!: () => void;
    const retenida = new Promise<void>((resolver) => (soltar = resolver));
    const digest = vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (algoritmo, datos) => {
      await retenida;
      return digestReal(algoritmo, datos);
    });
    try {
      const { escribir, pulsar, porTestid, servicio, dialogo } = await montar();
      await escribir('input-nombre-clave', 'firma-2027');
      await escribir('input-clave-publica', PUBLICA);
      await pulsar('btn-registrar-clave');
      expect(digest).toHaveBeenCalledTimes(2); // la vista previa de la huella y la de registrar
      expect(porTestid('huella-clave')).toBeNull();

      TestBed.resetTestingModule();
      soltar();
      await Promise.allSettled(digest.mock.results.map((r) => r.value as Promise<ArrayBuffer>));
      // Lo que queda tras la huella son microtareas: un turno de temporizador las vacía todas.
      await new Promise((resolver) => setTimeout(resolver, 0));
      expect(dialogo.aperturas()).toBe(0);
      expect(servicio.registrarClave).not.toHaveBeenCalled();
      expect(servicio.claves).toHaveBeenCalledTimes(1);
    } finally {
      digest.mockRestore();
    }
  });

  it('sin claves muestra el estado vacío y conserva el formulario', async () => {
    const { porTestid } = await montar(true, servicioFalso([]));
    expect(porTestid('estado-vacio')?.textContent).toContain('Sin datos');
    expect(porTestid('form-clave-firma')).not.toBeNull();
  });
});
