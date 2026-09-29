import { computed, signal } from '@angular/core';
import { DeferBlockState, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { SesionService, type RolUsuario } from '../compartido/clientes/sesion.service';
import { SupabaseService } from '../compartido/clientes/supabase.service';
import { MODO_GALERIA } from '../funcionalidades/captura/galeria/modo-galeria';
import { CatalogoService } from '../funcionalidades/infracciones/catalogo.service';
import { RecordatorioPicoPlacaService } from '../funcionalidades/infracciones/recordatorio-pico-placa.service';
import type { RecordatorioDigito } from '../funcionalidades/infracciones/recordatorio.logica';
import { ReportesService } from '../funcionalidades/seguimiento/reportes.service';
import { VOCABULARIO_MOTOR, problemasDeVocabulario, volcarTextoYAtributos } from '../compartido/institucional/vocabulario.fixtures';
import { accesoCuenta } from './heroe.component';
import { InicioComponent } from './inicio.component';
import { PAUTAS_SEGURIDAD } from './seguridad-primero.component';

/** R1 / S1–S4 / S9 — la portada es el hub: héroe con el CTA dominante, accesos, panel de acceso y recordatorio diferidos. */

type Usuario = { id: string; is_anonymous: boolean; email?: string } | null;

function montar(op: { usuario?: Usuario; rol?: RolUsuario | null; recordatorio?: RecordatorioDigito | null; galeria?: '' | 'demo' } = {}) {
  const usuario = signal<Usuario>(op.usuario ?? null);
  const rol = signal<RolUsuario | null>(op.rol ?? null);
  const sesion = {
    usuario,
    rol,
    cargando: signal(false),
    uid: computed(() => usuario()?.id ?? null),
    tieneSesion: computed(() => usuario() !== null),
    esAnonimo: computed(() => usuario()?.is_anonymous ?? true),
    esBackoffice: computed(() => rol() === 'validador' || rol() === 'administrador'),
    listo: vi.fn(async () => undefined),
    asegurarSesion: vi.fn(async () => 'no'),
  };
  const reportes = { contar: vi.fn(async () => 3), estados: vi.fn(async () => [{ estado: 'en_revision' }]) };
  const catalogo = {
    estadoPicoPlaca: signal('inicial'),
    ciudades: signal([]),
    reglas: signal([]),
    diasNoHabiles: signal([]),
    cargarPicoPlaca: vi.fn(async () => undefined),
  };
  const recordatorio = { recordatorio: signal(op.recordatorio ?? null).asReadonly(), guardar: vi.fn(), olvidar: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: SesionService, useValue: sesion },
      { provide: SupabaseService, useValue: { configurado: true } },
      { provide: ReportesService, useValue: reportes },
      { provide: CatalogoService, useValue: catalogo },
      { provide: RecordatorioPicoPlacaService, useValue: recordatorio },
      { provide: MODO_GALERIA, useValue: op.galeria ?? '' },
    ],
  });
  const navegar = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(InicioComponent);
  fixture.detectChanges();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  /** Resuelve el único diferido de la portada: el panel de acceso y el recordatorio. */
  const completarDiferidos = async () => {
    const [panel] = await fixture.getDeferBlocks();
    await panel?.render(DeferBlockState.Complete);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  return { fixture, raiz, porTestid, sesion, reportes, catalogo, navegar, completarDiferidos, usuario };
}

describe('InicioComponent (hub del ciudadano)', () => {
  it('héroe: símbolo animado decorativo, letras de QTPillo con nombre accesible, un título y un único CTA «Reportar» a /reportar', () => {
    const { raiz, porTestid, navegar } = montar();
    const heroe = porTestid('heroe')!;
    expect(heroe.querySelector('qx-simbolo-vivo')?.getAttribute('aria-hidden')).toBe('true');
    expect(heroe.querySelector('qx-logo svg')?.getAttribute('aria-label')).toBe('QTPillo');
    expect(heroe.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('¿Viste una infracción? Repórtala.');
    expect(raiz.querySelectorAll('[data-testid="btn-reportar"]')).toHaveLength(1);
    expect(porTestid('btn-reportar')?.textContent).toContain('Reportar');
    porTestid('btn-reportar')?.click();
    expect(navegar).toHaveBeenCalledWith(['/reportar']);
  });

  it('héroe: accesos directos a «Consultar infracciones» y a la cuenta, justo después del CTA', () => {
    const { porTestid } = montar();
    const infracciones = porTestid('lnk-infracciones')!;
    expect(infracciones.getAttribute('href')).toBe('/infracciones');
    expect(infracciones.textContent?.trim()).toBe('Consultar infracciones');
    const cuenta = porTestid('nav-mi-cuenta')!;
    expect(cuenta.getAttribute('href')).toBe('/ingresar');
    expect(cuenta.getAttribute('data-estado')).toBe('ingresar');
    expect(cuenta.textContent?.trim()).toBe('Iniciar sesión');
    expect(porTestid('btn-reportar')!.compareDocumentPosition(infracciones) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(infracciones.closest('[data-testid="heroe"]')).not.toBeNull();
  });

  it('el acceso a la cuenta sigue a qx-boton-cuenta: sin cuenta «Iniciar sesión» a /ingresar; con una cuenta «Mi cuenta» a /mi-cuenta', () => {
    const ingresar = { estado: 'ingresar', etiqueta: 'Iniciar sesión', ruta: '/ingresar' };
    const cuenta = { estado: 'cuenta', etiqueta: 'Mi cuenta', ruta: '/mi-cuenta' };
    expect(accesoCuenta(false, false, true)).toEqual(ingresar);
    expect(accesoCuenta(false, true, true), 'la sesión anónima de reporte no es una cuenta').toEqual(ingresar);
    expect(accesoCuenta(false, true, false)).toEqual(cuenta);
    const { porTestid, usuario, fixture } = montar({ usuario: { id: 'u-1', is_anonymous: true } });
    expect(porTestid('nav-mi-cuenta')?.textContent?.trim()).toBe('Iniciar sesión');
    expect(porTestid('nav-mi-cuenta')?.getAttribute('href')).toBe('/ingresar');
    usuario.set({ id: 'u-1', is_anonymous: false, email: 'c@example.com' });
    fixture.detectChanges();
    expect(porTestid('nav-mi-cuenta')?.textContent?.trim()).toBe('Mi cuenta');
    expect(porTestid('nav-mi-cuenta')?.getAttribute('href')).toBe('/mi-cuenta');
    expect(porTestid('nav-mi-cuenta')?.getAttribute('data-estado')).toBe('cuenta');
  });

  it('mientras se lee la sesión no pinta ningún nombre (no parpadea): reserva su hueco, oculto al lector', () => {
    expect(accesoCuenta(true, false, true)).toBeNull();
    expect(accesoCuenta(true, true, false)).toBeNull();
    const { porTestid, sesion, fixture } = montar();
    sesion.cargando.set(true);
    fixture.detectChanges();
    expect(porTestid('nav-mi-cuenta')).toBeNull();
    expect(porTestid('reserva-acceso-cuenta')?.getAttribute('aria-hidden')).toBe('true');
    sesion.cargando.set(false);
    fixture.detectChanges();
    expect(porTestid('nav-mi-cuenta')?.getAttribute('href')).toBe('/ingresar');
    expect(porTestid('reserva-acceso-cuenta')).toBeNull();
  });

  it('con hover o foco en «Reportar» el símbolo del héroe se pone atento', () => {
    const { porTestid, fixture } = montar();
    const simbolo = porTestid('simbolo-vivo')!;
    expect(simbolo.classList.contains('atento')).toBe(false);
    porTestid('btn-reportar')!.dispatchEvent(new Event('focus'));
    fixture.detectChanges();
    expect(simbolo.classList.contains('atento')).toBe(true);
    porTestid('btn-reportar')!.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(simbolo.classList.contains('atento')).toBe(false);
  });

  it('tres accesos rápidos bajo el héroe: Mis reportes, Pico y placa hoy y Verificar', () => {
    const { raiz } = montar();
    const accesos = [...raiz.querySelectorAll<HTMLAnchorElement>('nav.accesos a')].map((a) => [a.dataset['testid'], a.getAttribute('href')]);
    expect(accesos).toEqual([
      ['lnk-mis-reportes', '/mis-reportes'],
      ['lnk-pico-y-placa-hoy', '/infracciones/pico-y-placa'],
      ['lnk-verificar', '/verificar'],
    ]);
  });

  it('las secciones se reparten en orden bajo el héroe y la portada ya no trae las cifras del piloto', async () => {
    const { porTestid, raiz, fixture } = montar();
    const orden = ['heroe', 'seccion-cuenta', 'como-funciona', 'garantias', 'seguridad-primero', 'consulta-rapida'].map((id) => porTestid(id)!);
    for (let i = 1; i < orden.length; i++) {
      expect(orden[i - 1]!.compareDocumentPosition(orden[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(raiz.querySelectorAll('[data-testid="como-funciona"] li.paso')).toHaveLength(4);
    expect(porTestid('lnk-transparencia-inicio')?.getAttribute('href')).toBe('/infracciones/transparencia');
    expect(porTestid('lnk-pico-y-placa-inicio')?.getAttribute('href')).toBe('/infracciones/pico-y-placa');
    expect(await fixture.getDeferBlocks()).toHaveLength(1);
    expect(raiz.querySelector('qx-cifras-portada, [data-testid="reserva-cifras"], [data-testid="cifras-portada"]')).toBeNull();
    expect(raiz.textContent).not.toMatch(/en cifras/i);
  });

  it('el panel de acceso y el recordatorio llegan diferidos; sin sesión ni recordatorio no se llama a Auth, a la base ni al catálogo (S1, S9)', async () => {
    const { porTestid, sesion, reportes, catalogo, completarDiferidos } = montar();
    expect(porTestid('panel-acceso')).toBeNull();
    await completarDiferidos();
    expect(porTestid('panel-acceso')?.getAttribute('data-estado')).toBe('sin_sesion');
    // Sin sesión, el panel lleva a las páginas de la cuenta (DA-76): ni correo ni botón de envío en la portada.
    expect(porTestid('lnk-ingresar-portada')?.getAttribute('href')).toBe('/ingresar');
    expect(porTestid('lnk-crear-cuenta-portada')?.getAttribute('href')).toBe('/crear-cuenta');
    expect(porTestid('input-correo-portada')).toBeNull();
    expect(porTestid('btn-enviar-acceso')).toBeNull();
    expect(porTestid('recordatorio-pico-placa')).toBeNull();
    expect(sesion.asegurarSesion).not.toHaveBeenCalled();
    expect(reportes.contar).not.toHaveBeenCalled();
    expect(reportes.estados).not.toHaveBeenCalled();
    expect(catalogo.cargarPicoPlaca).not.toHaveBeenCalled();
  });

  it('con cuenta de validador saluda, resume y ofrece «Ir al backoffice»; con recordatorio pide el catálogo (S4, S9, S10)', async () => {
    const { porTestid, catalogo, raiz, completarDiferidos } = montar({
      usuario: { id: 'u-val', is_anonymous: false, email: 'validador@example.com' },
      rol: 'validador',
      recordatorio: { digito: 7, posicion: 'ultimo', tipo_vehiculo: 'carro', ciudad: '05001' },
    });
    await completarDiferidos();
    expect(porTestid('panel-acceso')?.getAttribute('data-estado')).toBe('personal');
    expect(porTestid('btn-ir-backoffice')).not.toBeNull();
    expect(porTestid('recordatorio-pico-placa')).not.toBeNull();
    expect(catalogo.cargarPicoPlaca).toHaveBeenCalled();
    expect(porTestid('nav-mi-cuenta')?.textContent?.trim()).toBe('Mi cuenta');
    expect(porTestid('nav-mi-cuenta')?.getAttribute('href')).toBe('/mi-cuenta');
    expect(raiz.textContent).not.toMatch(/score|señal|confianza/i);
  });

  it('R1.12: «Tu seguridad primero» sin botones; la Línea 123 es un enlace tel: y el único botón propio de la portada es «Reportar»', async () => {
    const { porTestid, completarDiferidos } = montar();
    const seguridad = porTestid('seguridad-primero')!;
    expect(seguridad.querySelector('h2')?.textContent?.trim()).toBe('Tu seguridad primero');
    expect([...seguridad.querySelectorAll('li')].map((li) => li.textContent?.trim())).toEqual(PAUTAS_SEGURIDAD);
    expect(porTestid('lnk-llamar-123-inicio')?.getAttribute('href')).toBe('tel:123');
    expect(seguridad.querySelector('button')).toBeNull();
    await completarDiferidos();
    // Los botones del panel de acceso son del panel (su spec los cubre); fuera de él, solo «Reportar».
    const botones = [...(porTestid('pantalla-inicio')?.querySelectorAll('button') ?? [])]
      .filter((b) => !b.closest('qx-panel-acceso'))
      .map((b) => b.getAttribute('data-testid'));
    expect(botones).toEqual(['btn-reportar']);
  });

  it('A-10: «Foto en vivo» sin galería; con la galería habilitada dice que la foto de galería queda marcada, sin hablar de demostraciones', () => {
    const sinGaleria = montar().porTestid('garantias')?.querySelector('li');
    expect(sinGaleria?.textContent).toContain('La evidencia nace en la cámara del teléfono');
    expect(sinGaleria?.textContent).not.toContain('galería');
    TestBed.resetTestingModule();
    const conGaleria = montar({ galeria: 'demo' }).porTestid('garantias');
    expect(conGaleria?.querySelectorAll('li')).toHaveLength(4);
    expect(conGaleria?.querySelector('li')?.textContent).toContain('Si eliges una de la galería, queda marcada como tal.');
    expect(conGaleria?.textContent).not.toMatch(/demostraci|demo\b/i);
  });

  it('veracidad: ninguna infracción se aprueba sin revisión humana, sin prometer que una persona toma cada decisión', () => {
    const { raiz, porTestid } = montar();
    const texto = (raiz.textContent ?? '').replace(/\s+/g, ' ');
    expect(texto).not.toMatch(/cada decisión la toma una persona|siempre toma una persona|toma la decisión|una persona la revisa y/i);
    expect(porTestid('heroe')?.textContent).toContain('una persona revisa antes de aprobar');
    expect(porTestid('paso-4')?.textContent).toContain('Ninguna infracción se aprueba sin revisión humana.');
    expect(porTestid('garantias')?.textContent).toContain('ninguna infracción se aprueba sin una persona');
    expect(porTestid('garantias')?.querySelectorAll('li')).toHaveLength(4);
  });

  it('sin vocabulario del motor en texto ni atributos, sin jerga técnica ni porcentajes, y sin mencionar demostraciones', async () => {
    const { raiz, completarDiferidos } = montar();
    await completarDiferidos();
    expect(VOCABULARIO_MOTOR.test(volcarTextoYAtributos(raiz))).toBe(false);
    expect(problemasDeVocabulario(raiz.textContent ?? '')).toEqual([]);
    expect(raiz.textContent).not.toMatch(/demostraci/i);
  });
});
