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
import { InicioComponent } from './inicio.component';

/** R1 / S1–S4 / S9 — la portada es el hub: CTA dominante, accesos, panel de acceso y recordatorio diferidos. */

function montar(
  op: { usuario?: { id: string; is_anonymous: boolean; email?: string } | null; rol?: RolUsuario | null; recordatorio?: RecordatorioDigito | null; galeria?: '' | 'demo' } = {},
) {
  const usuario = signal(op.usuario ?? null);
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
    entrarOCrearConCorreo: vi.fn(async () => undefined),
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
  const completarDiferidos = async () => {
    for (const bloque of await fixture.getDeferBlocks()) await bloque.render(DeferBlockState.Complete);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  return { fixture, raiz, porTestid, sesion, reportes, catalogo, navegar, completarDiferidos };
}

describe('InicioComponent (hub del ciudadano)', () => {
  it('A-10: «Foto en vivo» sin galería; en el modo demo declarado dice que también se puede subir una foto marcada', () => {
    const sinGaleria = montar().porTestid('garantias')?.querySelector('li');
    expect(sinGaleria?.textContent).toContain('La evidencia nace en la cámara del teléfono');
    expect(sinGaleria?.textContent).not.toContain('galería');
    TestBed.resetTestingModule();
    const demo = montar({ galeria: 'demo' }).porTestid('garantias');
    expect(demo?.querySelectorAll('li')).toHaveLength(4);
    expect(demo?.querySelector('li')?.textContent).toContain('en esta demostración también puedes subir una foto de galería, que queda marcada');
  });

  it('un único CTA «Reportar» que lleva a /reportar y los cuatro accesos del hub', () => {
    const { raiz, porTestid, navegar } = montar();
    expect(raiz.querySelectorAll('[data-testid="btn-reportar"]')).toHaveLength(1);
    porTestid('btn-reportar')?.click();
    expect(navegar).toHaveBeenCalledWith(['/reportar']);
    const accesos = [...raiz.querySelectorAll<HTMLAnchorElement>('nav.accesos a')].map((a) => [a.dataset['testid'], a.getAttribute('href')]);
    expect(accesos).toEqual([
      ['lnk-mis-reportes', '/mis-reportes'],
      ['lnk-pico-y-placa-hoy', '/infracciones/pico-y-placa'],
      ['lnk-verificar', '/verificar'],
      ['lnk-infracciones', '/infracciones'],
    ]);
    expect(porTestid('nav-mi-cuenta')?.getAttribute('href')).toBe('/mi-cuenta');
    expect(porTestid('lnk-pico-y-placa-inicio')?.getAttribute('href')).toBe('/infracciones/pico-y-placa');
    expect(raiz.querySelectorAll('[data-testid="como-funciona"] li.paso')).toHaveLength(4);
  });

  it('el panel de acceso y el recordatorio llegan diferidos; sin sesión ni recordatorio no se llama a Auth, a la base ni al catálogo (S1, S9)', async () => {
    const { porTestid, sesion, reportes, catalogo, completarDiferidos } = montar();
    expect(porTestid('panel-acceso')).toBeNull();
    await completarDiferidos();
    expect(porTestid('panel-acceso')?.getAttribute('data-estado')).toBe('sin_sesion');
    expect(porTestid('input-correo-portada')).not.toBeNull();
    expect(porTestid('recordatorio-pico-placa')).toBeNull();
    expect(sesion.entrarOCrearConCorreo).not.toHaveBeenCalled();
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
    expect(porTestid('saludo-portada')?.textContent).toContain('v***r@example.com');
    expect(porTestid('btn-ir-backoffice')).not.toBeNull();
    expect(porTestid('recordatorio-pico-placa')).not.toBeNull();
    expect(catalogo.cargarPicoPlaca).toHaveBeenCalled();
    expect(raiz.textContent).not.toMatch(/score|señal|confianza/i);
  });
});
